import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';

import { AvisosCorreo, MercadosApi } from '../servicios/mercados-api';
import { leerErrorApi, leerErrorDeEscritura } from '../utiles/errores';
import { ModoPruebaComer } from './modo-prueba';

/** «a@b.co, c@d.co» → ['a@b.co', 'c@d.co'] (comas, punto y coma, espacios o saltos de línea). */
export function correosDe(texto: string): string[] {
  return String(texto ?? '').split(/[,;\s]+/).map(s => s.trim()).filter(Boolean);
}

const CORREO = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

/** La primera dirección mal escrita, o null si todas sirven. */
export function correoInvalido(lista: string[]): string | null {
  return lista.find(c => !CORREO.test(c)) ?? null;
}

/**
 * C-A2 (reunión del 24-nov): a quién le llega el CORREO cuando una oficina llega al mínimo o se queda sin un artículo
 * (además del aviso en la campana). Una lista general (Camilo Salazar y quien diga la comercializadora) y, si se
 * quiere, una por oficina. Con «Probar» llega un correo de prueba a las direcciones de esa oficina.
 */
@Component({
  selector: 'app-comer-avisos-correo',
  standalone: true,
  imports: [FormsModule, MatIconModule, ModoPruebaComer],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['../../treasury/styles/tesoreria-comun.css', '../estilos/mercados.css'],
  template: `
    <section class="tsr-tarjeta ac" aria-labelledby="ac-titulo">
      <h2 id="ac-titulo"><mat-icon aria-hidden="true">forward_to_inbox</mat-icon> Correo cuando una oficina baja del mínimo</h2>
      <app-comer-modo-prueba texto="Además del aviso en la campana, llega un correo con lo esperado (el mínimo) y lo que queda. Falta confirmar el correo de Camilo Salazar." />
      @if (cargando()) {
        <p class="tsr-cargando">Cargando…</p>
      } @else if (errorCarga()) {
        <p class="mc-error" role="alert">{{ errorCarga() }}</p>
      } @else if (datos(); as d) {
        @if (!d.correos_servidor) {
          <div class="tsr-alerta aviso" role="status"><mat-icon aria-hidden="true">mail_lock</mat-icon>
            <div><div class="titulo">Los correos de la comercializadora están apagados en el servidor.</div>
              <div class="detalle">Lo que configures aquí queda guardado y empieza a salir cuando se enciendan.</div></div></div>
        }
        @if (sinDestinatarios()) {
          <div class="tsr-alerta aviso" role="status"><mat-icon aria-hidden="true">person_search</mat-icon>
            <div><div class="titulo">Todavía nadie recibe este correo</div>
              <div class="detalle">Falta el correo de Camilo Salazar (o de quien deba recibirlo): escríbelo en «Para todas las oficinas»
                y toca «Guardar correos». Mientras tanto, el aviso solo llega a la campana.</div></div></div>
        }
        <label class="ac-interruptor">
          <input type="checkbox" [ngModel]="activo()" (ngModelChange)="activo.set(!!$event)">
          <span>Mandar el correo (si lo apagas, solo queda el aviso en la campana)</span>
        </label>
        <label class="tsr-campo">
          <span>Para todas las oficinas</span>
          <textarea rows="2" [ngModel]="generales()" (ngModelChange)="generales.set($event)"
                    placeholder="camilo.salazar@…, otra@…"></textarea>
          <span class="ayuda">Separa las direcciones con comas. Hasta {{ d.maximo_por_lista }}.</span>
        </label>
        <details class="ac-oficinas">
          <summary>Además, por oficina ({{ conLista() }} con lista propia)</summary>
          <div class="ac-tabla">
            @for (o of d.oficinas; track o.id) {
              <div class="ac-fila">
                <span class="ac-nombre">{{ o.nombre }}</span>
                <input type="text" [ngModel]="porOficina()[o.id] || ''" (ngModelChange)="ponerOficina(o.id, $event)"
                       [attr.aria-label]="'Correos de ' + o.nombre" placeholder="Solo los de esta oficina">
                <button type="button" class="tsr-boton pequeno" (click)="probar(o.id, o.nombre)" [disabled]="probando() !== null"
                        [title]="'Manda un correo de prueba a las direcciones de ' + o.nombre">
                  {{ probando() === o.id ? 'Enviando…' : 'Probar' }}</button>
              </div>
            }
          </div>
        </details>
        @if (resultadoPrueba()) { <p class="tsr-alerta info ac-msg" role="status">{{ resultadoPrueba() }}</p> }
        @if (error()) { <p class="mc-error" role="alert">{{ error() }}</p> }
        @if (ok()) { <p class="tsr-alerta ok ac-msg" role="status">{{ ok() }}</p> }
        <div class="mc-pie">
          <button type="button" class="tsr-boton principal" (click)="guardar()" [disabled]="guardando()">
            <mat-icon aria-hidden="true">save</mat-icon> {{ guardando() ? 'Guardando…' : 'Guardar correos' }}</button>
        </div>
      }
    </section>
  `,
  styles: [`
    :host { display: block; margin-top: 16px; }
    /* Los avisos de esta tarjeta (sin destinatarios, correos apagados): ícono fijo y con su color, como en las páginas. */
    .tsr-alerta mat-icon { flex: none; font-size: 20px; width: 20px; height: 20px; margin-top: 1px; }
    .tsr-alerta > div { min-width: 0; }
    .tsr-alerta.aviso mat-icon { color: var(--warn-fg); }
    .ac h2 { display: flex; align-items: center; gap: 8px; }
    .ac-interruptor { display: flex; gap: 8px; align-items: center; margin: 4px 0 10px; font-size: .92rem; }
    .ac-interruptor input { width: 18px; height: 18px; }
    .ac-oficinas { margin: 6px 0 8px; }
    .ac-oficinas summary { cursor: pointer; font-weight: 700; font-size: .92rem; padding: 6px 0; }
    .ac-tabla { display: grid; gap: 6px; margin-top: 6px; }
    .ac-fila { display: grid; grid-template-columns: 120px minmax(0, 1fr) auto; gap: 8px; align-items: center; }
    .ac-fila input { min-height: 36px; border: 1px solid var(--border); border-radius: 8px; padding: 0 8px; background: var(--surface); color: var(--text); min-width: 0; }
    .ac-nombre { font-weight: 600; font-size: .9rem; }
    .ac-msg { margin: 8px 0 0; }
    @media (max-width: 520px) { .ac-fila { grid-template-columns: 1fr auto; } .ac-nombre { grid-column: 1 / -1; } }
  `],
})
export class AvisosCorreoComer {
  private readonly api = inject(MercadosApi);

  readonly cargando = signal(true);
  readonly errorCarga = signal<string | null>(null);
  readonly datos = signal<AvisosCorreo | null>(null);
  readonly activo = signal(true);
  readonly generales = signal('');
  readonly porOficina = signal<Record<number, string>>({});
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);
  readonly ok = signal<string | null>(null);
  readonly probando = signal<number | null>(null);
  readonly resultadoPrueba = signal<string | null>(null);

  constructor() {
    void this.cargar();
  }

  /** R4-C5 (pendiente C-A2 de la ronda 3): sin lista general ni de oficina, el correo no le llega a nadie. */
  sinDestinatarios(): boolean {
    return !correosDe(this.generales()).length && !this.conLista();
  }

  conLista(): number {
    return Object.values(this.porOficina()).filter(v => correosDe(v).length).length;
  }

  private poner(d: AvisosCorreo): void {
    this.datos.set(d);
    this.activo.set(d.activo);
    this.generales.set(d.correos_generales.join(', '));
    const m: Record<number, string> = {};
    for (const o of d.oficinas) m[o.id] = o.correos.join(', ');
    this.porOficina.set(m);
  }

  async cargar(): Promise<void> {
    try {
      this.poner(await firstValueFrom(this.api.avisosCorreo()));
    } catch (e) {
      const err = leerErrorApi(e, 'No se pudieron cargar los correos de aviso.');
      this.errorCarga.set(err.estado === 404
        ? 'Esta configuración se activa cuando se actualice el servidor de la comercializadora. Mientras tanto, los avisos siguen llegando a la campana.'
        : err.mensaje);
    } finally {
      this.cargando.set(false);
    }
  }

  ponerOficina(id: number, v: string): void {
    this.porOficina.update(m => ({ ...m, [id]: v }));
  }

  async guardar(): Promise<void> {
    const d = this.datos();
    if (!d || this.guardando()) return;
    this.error.set(null);
    this.ok.set(null);
    const generales = correosDe(this.generales());
    const oficinas = d.oficinas.map(o => ({ id: o.id, correos: correosDe(this.porOficina()[o.id] || '') }));
    const malo = correoInvalido([...generales, ...oficinas.flatMap(o => o.correos)]);
    if (malo) { this.error.set(`«${malo}» no es un correo válido.`); return; }
    this.guardando.set(true);
    try {
      this.poner(await firstValueFrom(this.api.guardarAvisosCorreo({ activo: this.activo(), correos_generales: generales, oficinas })));
      this.ok.set('Correos guardados.');
    } catch (e) {
      this.error.set(leerErrorDeEscritura(e, 'No se pudieron guardar los correos.').mensaje);
    } finally {
      this.guardando.set(false);
    }
  }

  async probar(id: number, nombre: string): Promise<void> {
    this.probando.set(id);
    this.resultadoPrueba.set(null);
    try {
      const r = await firstValueFrom(this.api.probarAvisoCorreo(id));
      this.resultadoPrueba.set(r.mensaje || (r.resultados.length
        ? `${nombre}: ${r.enviados} de ${r.resultados.length} correos de prueba enviados.`
          + r.resultados.filter(x => !x.enviado).map(x => ` ${x.correo}: ${x.motivo}`).join('')
        : `${nombre}: no hay correos configurados (guarda primero).`));
    } catch (e) {
      this.resultadoPrueba.set(leerErrorApi(e, 'No se pudo mandar el correo de prueba.').mensaje);
    } finally {
      this.probando.set(null);
    }
  }
}
