import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, forkJoin } from 'rxjs';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { mensajeError } from '../comprobantes/comprobante-util';
import { FeNavegacion } from './fe-navegacion';
import { fechaHora } from './fe-dian-comun';

// Filas de la API sin tipar: la plantilla las lee por nombre de columna.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fila = any;

/**
 * Buzón de recepción de facturas de proveedores [FE-25]: configuración (carpeta o IMAP, clave como referencia a
 * secreto), lectura bajo demanda, carga manual de un .eml/.zip/.xml y la bitácora de cada mensaje con el resultado
 * de la verificación (firma, CUFE contra el canal) y la cuenta por pagar creada.
 */
@Component({
  selector: 'app-fe-buzon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, FeNavegacion],
  templateUrl: './fe-buzon.html',
  styleUrls: ['../../styles/fin-comun.css', './fe-dian.css'],
})
export class FeBuzon {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  readonly fechaHora = fechaHora;
  readonly config = signal<Fila>({});
  readonly form = signal<Fila>({});
  readonly mensajes = signal<Fila[]>([]);
  readonly abierto = signal<string | null>(null);
  readonly cargando = signal(true);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  private peticion?: Subscription;

  constructor() {
    effect(() => {
      this.ctx.empresaId();
      untracked(() => this.cargar());
    });
    this.destroyRef.onDestroy(() => this.peticion?.unsubscribe());
  }

  cargar(): void {
    this.peticion?.unsubscribe();
    this.cargando.set(true);
    this.error.set(null);
    this.peticion = forkJoin({
      c: this.api.get<Fila>('/facturacion/buzon/config'),
      m: this.api.get<Fila[]>('/facturacion/buzon/mensajes', { limite: 200 }),
    }).subscribe({
      next: r => { this.config.set(r.c); this.form.set({ ...r.c, clave_ref: '' }); this.mensajes.set(r.m); this.cargando.set(false); },
      error: e => { this.error.set(mensajeError(e, 'No se pudo cargar el buzón')); this.cargando.set(false); },
    });
  }

  poner(campo: string, valor: unknown): void {
    this.form.update(f => ({ ...f, [campo]: valor }));
  }

  guardar(): void {
    const f = this.form();
    this.ocupado.set(true);
    this.api.put<Fila>('/facturacion/buzon/config', {
      tipo: f['tipo'] ?? 'DIRECTORIO', direccion: f['direccion'] || null, host: f['host'] || null, puerto: f['puerto'] ? Number(f['puerto']) : null,
      usuario: f['usuario'] || null, claveRef: f['clave_ref'] || null, carpeta: f['carpeta'] || null, activo: !!f['activo'],
      maxMensajes: f['max_mensajes'] ? Number(f['max_mensajes']) : 50,
    }).subscribe({
      next: c => { this.ocupado.set(false); this.config.set(c); this.form.set({ ...c, clave_ref: '' }); this.aviso.set('Configuración del buzón guardada'); },
      error: e => { this.ocupado.set(false); this.error.set(mensajeError(e, 'No se pudo guardar el buzón')); },
    });
  }

  leer(): void {
    this.ocupado.set(true);
    this.api.post<Fila>('/facturacion/buzon/leer', null).subscribe({
      next: r => { this.ocupado.set(false); this.aviso.set(`${r['leidos']} mensaje(s) leído(s)`); this.cargar(); },
      error: e => { this.ocupado.set(false); this.error.set(mensajeError(e, 'No se pudo leer el buzón')); },
    });
  }

  cargarArchivo(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const archivo = input.files?.[0];
    if (!archivo) return;
    const fd = new FormData();
    fd.append('archivo', archivo, archivo.name);
    this.ocupado.set(true);
    this.api.post<Fila>('/facturacion/buzon/cargar', fd).subscribe({
      next: r => {
        this.ocupado.set(false);
        input.value = '';
        this.cargar(); // limpia el error: el aviso va después
        // Una carga manual no se relee sola: si el canal no respondió, hay que volver a cargarla.
        if (r['estado'] === 'REINTENTAR') this.error.set(`${archivo.name}: el canal no respondió y el documento no se verificó. Vuelva a cargarlo más tarde.`);
        else this.aviso.set(`${archivo.name}: ${r['estado']}`);
      },
      error: e => { this.ocupado.set(false); input.value = ''; this.error.set(mensajeError(e, 'No se pudo procesar el archivo')); },
    });
  }

  tono(estado: string): string {
    return estado === 'PROCESADO' ? 'ok' : estado === 'CUARENTENA' || estado === 'REINTENTAR' ? 'warn' : estado === 'ERROR' ? 'danger' : 'info';
  }

  detalle(m: Fila): Fila[] {
    const d = m['detalle_json'];
    try { return Array.isArray(d) ? d : JSON.parse(d ?? '[]'); } catch { return []; }
  }

  abrirCompra(id: string): void {
    void this.router.navigate(['/dashboard/contabilidad', 'compras'], { queryParams: { id } });
  }
}
