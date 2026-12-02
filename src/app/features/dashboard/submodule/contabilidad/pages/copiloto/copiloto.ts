import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

import { FincoreApi } from '../../core/fincore-api.service';
import { FincoreContexto } from '../../core/fincore-contexto.service';
import { fechaCorta, fechaHora, pesos } from '../../core/formato';
import { mensajeError } from '../comprobantes/comprobante-util';

// ── Contrato del backend (CopilotoService, frente IA) ─────────────────────────
interface Fuente { clave: string | null; documento: string | null; url: string }
interface Cita { codigo: string; seccion: string; estado_fuente: string; texto: string; literales: string[]; resaltados: string[]; naturaleza: string; fuentes: Fuente[]; documento: string; version: string; fecha_consulta: string }
interface LineaPropuesta { cuenta: string; cuenta_nombre: string; debito: number; credito: number; documento_tercero: string | null; cc: string | null }
interface Segmento { texto: string; marcado: boolean }
interface Turno {
  turno_id: string; pregunta: string; herramienta: string | null; estado: string; respuesta: string; citas: Cita[]; validacion: string[]; aviso: string;
  resultado: { titulo?: string; columnas?: string[]; filas?: Record<string, unknown>[]; resumen?: string; truncado?: boolean; consulta?: unknown; origen_cifras?: string;
    accion_id?: string; propuesta?: { fecha: string; descripcion: string; lineas: LineaPropuesta[]; aviso?: string } } | null;
  decision?: string;
}
interface Accion { id: string; turno_id: string; tipo: string; estado: string; propuesta: { fecha: string; descripcion: string; lineas: LineaPropuesta[]; aviso?: string }; pregunta: string;
  propuesto_para: string; decidido_por: string | null; resultado_ref: string | null; creado_en: string }
interface Normativa { documento: { nombre: string; version_ref: string | null; fecha_consulta: string; fragmentos: number; citables: number; estado_documento: string; cargado_en: string } | null;
  hay_fuente: boolean; nota: string }

const COLUMNAS_DINERO = /^(suma|promedio|minimo|maximo)_|^(debito|credito|neto|subtotal|iva|total)$/;
const ESTADOS: Record<string, { texto: string; clase: string } | undefined> = {
  RESPONDIDA: { texto: 'Con fuente', clase: 'fin-chip--ok' }, PROPUESTA: { texto: 'Propuesta por aprobar', clase: 'fin-chip--violeta' },
  SIN_FUENTE: { texto: 'Sin fuente', clase: 'fin-chip--warn' }, NO_VERIFICABLE: { texto: 'No verificable', clase: 'fin-chip--danger' },
  PASAJES: { texto: 'Solo pasajes', clase: 'fin-chip--info' }, NO_APLICA: { texto: 'No aplica', clase: '' }, IA_NO_DISPONIBLE: { texto: 'IA no disponible', clase: 'fin-chip--warn' },
  ERROR: { texto: 'Error', clase: 'fin-chip--danger' },
};

/**
 * Copiloto contable [IA-11, IA-12]: pregunta en lenguaje natural sobre las cifras (consulta de solo lectura en lista
 * blanca), sobre la normativa verificada (respuesta con citas literales y su fuente primaria, o «no hay fuente») o pide
 * un asiento (el agente lo propone y una persona lo aprueba: queda en borrador). Todo queda en la bitácora.
 */
@Component({
  selector: 'app-fin-copiloto',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule],
  templateUrl: './copiloto.html',
  styleUrls: ['../../styles/fin-comun.css', '../causacion-ia/causacion-ia.css', './copiloto.css'],
})
export class Copiloto {
  readonly ctx = inject(FincoreContexto);
  private api = inject(FincoreApi);
  readonly pesos = pesos;
  readonly fecha = fechaCorta;
  readonly fechaHora = fechaHora;
  readonly estados = ESTADOS;
  readonly avisoDireccion = 'El copiloto no verifica qué cuenta va al débito y cuál al crédito: revíselo antes de aprobar. Tampoco calcula retenciones ni IVA: una compra se causa en Compras.';
  readonly ejemplos = ['¿Cuál es el valor de la UVT?', '¿En qué plazo se transmite la nómina electrónica?', '¿Cuánto gastamos por centro de costo este año?',
    'Registre el 2026-10-15 un traslado de $250.000 de la caja 110505 a la caja menor 110510'];

  readonly vista = signal<'conversacion' | 'propuestas' | 'bitacora'>('conversacion');
  readonly pregunta = signal('');
  readonly conversacion = signal<Turno[]>([]);
  readonly preguntando = signal(false);
  readonly acciones = signal<Accion[]>([]);
  readonly bitacora = signal<any[]>([]);
  readonly normativa = signal<Normativa | null>(null);
  readonly error = signal<string | null>(null);
  readonly cargaAbierta = signal(false);
  readonly cargaTexto = signal('');
  readonly cargaVersion = signal('');

  private empresaAnterior: string | null = null;

  constructor() {
    effect(() => {
      const empresa = this.ctx.empresaId(), v = this.vista();
      untracked(() => {
        if (!empresa) return;
        if (empresa !== this.empresaAnterior) { this.conversacion.set([]); this.empresaAnterior = empresa; }
        this.api.get<Normativa>('/ia/copiloto/normativa').subscribe({ next: n => this.normativa.set(n), error: () => this.normativa.set(null) });
        if (v === 'propuestas') this.api.get<Accion[]>('/ia/copiloto/acciones', { estado: 'PROPUESTA' }).subscribe({ next: a => this.acciones.set(a), error: e => this.error.set(mensajeError(e)) });
        if (v === 'bitacora') this.api.get<any[]>('/ia/copiloto/turnos', { limite: 100 }).subscribe({ next: t => this.bitacora.set(t), error: e => this.error.set(mensajeError(e)) });
      });
    });
  }

  preguntar(texto?: string): void {
    const p = (texto ?? this.pregunta()).trim();
    if (!p || this.preguntando()) return;
    this.preguntando.set(true);
    this.error.set(null);
    this.api.post<Turno>('/ia/copiloto/preguntar', { pregunta: p }).subscribe({
      next: t => { this.preguntando.set(false); this.pregunta.set(''); this.conversacion.update(c => [t, ...c].slice(0, 30)); },
      error: e => { this.preguntando.set(false); this.error.set(mensajeError(e)); },
    });
  }

  decidir(accionId: string, aprobar: boolean): void {
    const motivo = aprobar ? null : prompt('¿Por qué se rechaza la propuesta? (queda en la bitácora)');
    if (!aprobar && !motivo?.trim()) return;
    if (aprobar && !confirm('¿Revisó qué cuenta va al débito y cuál al crédito? El copiloto no lo verifica. Se creará un BORRADOR: no se contabiliza y sigue el flujo normal de comprobantes. ¿Continuar?')) return;
    const ruta = `/ia/copiloto/acciones/${accionId}/${aprobar ? 'aprobar' : 'rechazar'}`;
    this.api.post<Accion>(ruta, aprobar ? {} : { motivo }).subscribe({
      next: a => {
        const texto = a.estado === 'APROBADA' ? `Aprobada: borrador creado` : 'Rechazada';
        this.conversacion.update(c => c.map(t => t.resultado?.accion_id === accionId ? { ...t, decision: texto } : t));
        this.acciones.update(xs => xs.filter(x => x.id !== accionId));
      },
      error: e => this.error.set(mensajeError(e)),
    });
  }

  cargarNormativa(): void {
    if (!this.cargaTexto().trim()) return;
    this.api.post<Normativa>('/ia/copiloto/normativa', { nombre: 'normativa-verificada', version: this.cargaVersion() || null, contenido: this.cargaTexto() }).subscribe({
      next: n => { this.normativa.set(n); this.cargaAbierta.set(false); this.cargaTexto.set(''); },
      error: e => this.error.set(mensajeError(e)),
    });
  }

  celda(columna: string, v: unknown): string {
    if (v == null) return '—';
    if (COLUMNAS_DINERO.test(columna) && !isNaN(Number(v))) return pesos(Number(v));
    return String(v);
  }

  etiqueta(t: string): string { return t.replaceAll('_', ' ').toLowerCase(); }

  textoEstado(t: Turno): string {
    if (t.estado === 'RESPONDIDA' && t.herramienta === 'DATOS') return 'Consulta de datos';
    return ESTADOS[t.estado]?.texto ?? t.estado;
  }

  /** Frases señaladas que no se pudieron ubicar tal cual (el servidor las normaliza para compararlas). */
  /**
   * Parte el pasaje para resaltar las frases que señaló el modelo. Solo se marca lo que está literal en el pasaje (frases que se
   * solapan se unen); una frase que no se ubica no se muestra suelta: el pasaje completo ya está a la vista. Siempre como texto, nunca HTML.
   */
  segmentos(c: Cita): Segmento[] {
    const marca = new Array<boolean>(c.texto.length).fill(false);
    for (const r of c.resaltados ?? []) {
      const i = r ? c.texto.indexOf(r) : -1;
      if (i >= 0) marca.fill(true, i, i + r.length);
    }
    const partes: Segmento[] = [];
    for (let i = 0; i < c.texto.length;) {
      let j = i;
      while (j < c.texto.length && marca[j] === marca[i]) j++;
      partes.push({ texto: c.texto.slice(i, j), marcado: marca[i] });
      i = j;
    }
    return partes;
  }
}
