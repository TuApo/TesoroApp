import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';

import { ColumnaTabla, TABLA_ESTANDAR } from '@/app/shared/components/tabla-estandar';
import { AvisosCorreoComer } from '../compartido/avisos-correo';
import { NavegacionComer } from '../compartido/navegacion-comer';
import { ComercializadoraApi, DatosOficina, Oficina } from '../servicios/comercializadora-api';
import { ErrorApi, esResultadoIncierto, leerErrorApi, leerErrorDeEscritura } from '../utiles/errores';
import { fechaHora } from '../utiles/formato';

const CORREO = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

/**
 * Oficinas que reciben mercancía: quién es el encargado y a qué correo se le avisa cada envío.
 *
 * El nombre, el encargado, el correo y si está activa se editan aquí. La «sede en inventario» no:
 * es el texto con el que están guardados los lotes de esa oficina, y cambiarlo la dejaría sin su
 * mercancía. No hay borrar: una oficina que ya no recibe se desactiva.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-com-oficinas',
  standalone: true,
  imports: [MatIconModule, NavegacionComer, AvisosCorreoComer, ...TABLA_ESTANDAR],
  templateUrl: './oficinas.html',
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', '../estilos/comercializadora.css'],
})
export class OficinasComercializadora {

  private readonly api = inject(ComercializadoraApi);
  private readonly formulario = viewChild<ElementRef<HTMLElement>>('formulario');
  private readonly campoNombre = viewChild<ElementRef<HTMLInputElement>>('campoNombre');

  readonly fechaHora = fechaHora;
  readonly esResultadoIncierto = esResultadoIncierto;

  // ── Lista ──
  readonly oficinas = signal<Oficina[]>([]);
  readonly cargando = signal(false);
  readonly error = signal<ErrorApi | null>(null);
  readonly sinPermiso = computed(() => this.error()?.sinPermiso === true);
  readonly sinCorreo = computed(() => this.oficinas().filter(o => o.activa && !o.tiene_correo).length);

  // ── Formulario (crear o editar) ──
  /** `null` = cerrado · `'nueva'` = creando · una oficina = editándola. */
  readonly editando = signal<Oficina | 'nueva' | null>(null);
  readonly nombre = signal('');
  readonly destino = signal('');
  readonly encargado = signal('');
  readonly correo = signal('');
  readonly activa = signal(true);
  readonly intentado = signal(false);
  readonly guardando = signal(false);
  readonly rechazo = signal<ErrorApi | null>(null);
  readonly guardada = signal<string | null>(null);
  private ocupado = false;
  private enfocarPendiente = false;

  readonly esNueva = computed(() => this.editando() === 'nueva');

  readonly errorNombre = computed<string | null>(() => {
    const n = this.nombre().trim();
    if (n.length < 2) return 'Escribe el nombre de la oficina.';
    if (n.length > 60) return 'El nombre admite hasta 60 letras.';
    return null;
  });

  /** La sede con que quedarán sus lotes: lo escrito o, si no, el nombre en mayúsculas. */
  readonly destinoResultante = computed(() => (this.destino().trim() || this.nombre().trim()).toUpperCase());

  readonly errorDestino = computed<string | null>(() => {
    if (!this.esNueva()) return null;
    return this.destinoResultante().length > 20
      ? 'La sede se guarda en el inventario con máximo 20 letras: escribe aquí un nombre de sede más corto.'
      : null;
  });

  readonly errorCorreo = computed<string | null>(() => {
    const c = this.correo().trim();
    if (!c) return null;
    if (c.length > 160) return 'El correo admite hasta 160 caracteres.';
    return CORREO.test(c) ? null : 'Eso no parece un correo: debe tener la forma nombre@dominio.com.';
  });

  readonly errorEncargado = computed<string | null>(() =>
    this.encargado().trim().length > 160 ? 'El nombre del encargado admite hasta 160 letras.' : null);

  readonly valido = computed(() =>
    !this.errorNombre() && !this.errorDestino() && !this.errorCorreo() && !this.errorEncargado());

  readonly columnas: ColumnaTabla<Oficina>[] = [
    { id: 'nombre', header: 'Oficina', tarjeta: 'titulo', minAncho: '140px', valor: o => o.nombre },
    { id: 'destino', header: 'Sede en inventario', tarjeta: 'subtitulo', prioridad: 2, valor: o => o.destino },
    { id: 'encargado', header: 'Encargado', tarjeta: 'meta', minAncho: '150px',
      valor: o => o.encargado_nombre ?? '', formato: o => o.encargado_nombre || '—' },
    { id: 'correo', header: 'Correo del encargado', tarjeta: 'cuerpo', minAncho: '190px',
      valor: o => o.encargado_correo ?? '', formato: o => o.encargado_correo || 'Sin correo' },
    { id: 'estado', header: 'Estado', align: 'center', tarjeta: 'badge',
      valor: o => (o.activa ? 'Activa' : 'Desactivada'),
      badge: o => (o.activa
        ? (o.tiene_correo ? { texto: 'Activa', tono: 'ok' } : { texto: 'Activa · sin correo', tono: 'warn' })
        : { texto: 'Desactivada', tono: 'neutro' }) },
    { id: 'actualizado', header: 'Última edición', prioridad: 3, tarjeta: 'meta',
      valor: o => o.actualizado_en ?? '', formato: o => fechaHora(o.actualizado_en) || '—' },
  ];

  readonly idFila = (o: Oficina) => o.id;

  constructor() {
    this.cargar();
    effect(() => {
      const formulario = this.formulario();
      const campo = this.campoNombre();
      if (formulario && campo && this.enfocarPendiente) {
        this.enfocarPendiente = false;
        formulario.nativeElement.scrollIntoView?.({ block: 'nearest' });
        campo.nativeElement.focus();
      }
    });
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      this.oficinas.set((await firstValueFrom(this.api.oficinas())) ?? []);
    } catch (e) {
      this.oficinas.set([]);
      this.error.set(leerErrorApi(e, 'No se pudieron cargar las oficinas.'));
    } finally {
      this.cargando.set(false);
    }
  }

  nueva(): void {
    this.abrir('nueva', { nombre: '', destino: '', encargado: '', correo: '', activa: true });
  }

  editar(oficina: Oficina): void {
    this.abrir(oficina, {
      nombre: oficina.nombre, destino: oficina.destino, encargado: oficina.encargado_nombre ?? '',
      correo: oficina.encargado_correo ?? '', activa: oficina.activa,
    });
  }

  private abrir(cual: Oficina | 'nueva', v: { nombre: string; destino: string; encargado: string; correo: string; activa: boolean }): void {
    this.nombre.set(v.nombre);
    this.destino.set(cual === 'nueva' ? '' : v.destino);
    this.encargado.set(v.encargado);
    this.correo.set(v.correo);
    this.activa.set(v.activa);
    this.intentado.set(false);
    this.rechazo.set(null);
    this.guardada.set(null);
    this.enfocarPendiente = true;
    this.editando.set(cual);
  }

  cerrar(): void {
    this.editando.set(null);
    this.rechazo.set(null);
    this.intentado.set(false);
  }

  async guardar(evento?: Event): Promise<void> {
    evento?.preventDefault();
    if (this.ocupado) return;
    this.intentado.set(true);
    const cual = this.editando();
    if (!cual || !this.valido()) return;

    const datos: DatosOficina = {
      nombre: this.nombre().trim(),
      encargado_nombre: this.encargado().trim() || null,
      encargado_correo: this.correo().trim() || null,
      activa: this.activa(),
    };
    if (cual === 'nueva' && this.destino().trim()) datos.destino = this.destino().trim();

    this.ocupado = true;
    this.guardando.set(true);
    this.rechazo.set(null);
    try {
      const respuesta = cual === 'nueva'
        ? await firstValueFrom(this.api.crearOficina(datos))
        : await firstValueFrom(this.api.actualizarOficina(cual.id, datos));
      this.guardada.set(cual === 'nueva'
        ? `Se creó la oficina «${respuesta?.nombre ?? datos.nombre}».`
        : `Se guardaron los cambios de «${respuesta?.nombre ?? datos.nombre}».`);
      this.editando.set(null);
      this.intentado.set(false);
      await this.cargar();
    } catch (e) {
      this.rechazo.set(leerErrorDeEscritura(e, 'No se pudo guardar la oficina. Inténtalo de nuevo.'));
    } finally {
      this.ocupado = false;
      this.guardando.set(false);
    }
  }
}
