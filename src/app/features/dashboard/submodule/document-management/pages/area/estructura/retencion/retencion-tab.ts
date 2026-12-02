import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import Swal from 'sweetalert2';

import { TablaEstandarComponent } from '@/app/shared/components/tabla-estandar/tabla-estandar.component';
import { TablaAccionesDirective } from '@/app/shared/components/tabla-estandar/tabla-plantillas.directive';
import { AccionMasiva, ColumnaTabla } from '@/app/shared/components/tabla-estandar/tabla.tipos';
import { mensajeDeError } from '@/app/shared/utils/mensaje-error';
import { AnaliticaService, PreviewRetencion } from '../../analitica/analitica.service';
import { TipoPlano, aplanarRetencion, cifrasRetencion, miles, textoPlazo } from '../estructura.mapeo';
import { DocumentTypeNode, EstructuraService, PermisosEstructura } from '../estructura.service';
import { tamanoLegible } from '../referencias/formatos-archivo';
import { PlazoDialog, PlazoData } from './plazo-dialog';

type Filtro = 'todos' | 'con' | 'sin';

/** Abre el diálogo y, si elige, confirma y guarda un tipo. También lo usa el panel de detalle. */
export async function editarPlazo(dialog: MatDialog, api: EstructuraService, t: { id: number; nombre: string; dias: number }, simular: boolean): Promise<boolean> {
  const data: PlazoData = { titulo: t.nombre, cuantos: 1, actual: t.dias, simularTipoId: simular ? t.id : null };
  const dias = await firstValueFrom(dialog.open(PlazoDialog, { data, width: '520px', maxWidth: '96vw' }).afterClosed());
  if (dias === undefined || dias === null || dias === t.dias) return false;
  const quitar = dias === 0;
  const r = await Swal.fire({
    title: quitar ? '¿Quitar el plazo?' : '¿Cambiar el plazo?',
    text: quitar
      ? `«${t.nombre}» queda sin plazo definido. No se borra el tipo ni sus documentos.`
      : `«${t.nombre}» pasa de ${textoPlazo(t.dias)} a ${textoPlazo(dias)}. No se borra ningún documento.`,
    icon: 'question', showCancelButton: true, confirmButtonText: 'Sí, guardar', cancelButtonText: 'Cancelar',
  });
  if (!r.isConfirmed) return false;
  try {
    await firstValueFrom(api.cambiarRetencion([t.id], dias));
    return true;
  } catch (e) {
    void Swal.fire('No se pudo guardar', mensajeDeError(e, 'Intenta de nuevo.'), 'error');
    return false;
  }
}

/** Retención por tipo: cifras, lista filtrable, edición uno a uno o masiva y vista previa. Nada aquí borra documentos. */
@Component({
  selector: 'app-retencion-tab',
  standalone: true,
  imports: [MatButtonModule, MatIconModule, MatProgressSpinnerModule, MatTooltipModule, TablaEstandarComponent, TablaAccionesDirective],
  templateUrl: './retencion-tab.html',
  styleUrl: './retencion-tab.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RetencionTab {
  private readonly api = inject(EstructuraService);
  private readonly analitica = inject(AnaliticaService);
  private readonly dialog = inject(MatDialog);

  readonly arbol = input.required<DocumentTypeNode[]>();
  readonly permisos = input.required<PermisosEstructura>();
  readonly cargando = input(false);
  readonly recargar = output<void>();

  readonly filtro = signal<Filtro>('todos');
  readonly raiz = signal<number | null>(null);
  readonly preview = signal<PreviewRetencion | null>(null);
  readonly previewCargando = signal(false);
  readonly previewError = signal<string | null>(null);
  readonly texto = textoPlazo;
  readonly miles = miles;
  readonly tamano = tamanoLegible;

  readonly tipos = computed(() => aplanarRetencion(this.arbol()));
  readonly cifras = computed(() => cifrasRetencion(this.tipos()));
  readonly raices = computed(() => {
    const m = new Map<number, string>();
    for (const t of this.tipos()) m.set(t.raizId, t.raiz);
    return [...m].map(([id, nombre]) => ({ id, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  });
  readonly filas = computed(() => {
    const f = this.filtro(), r = this.raiz();
    return this.tipos().filter(t => (f === 'todos' || (f === 'con') === (t.dias > 0)) && (r === null || t.raizId === r));
  });

  readonly idFila = (t: TipoPlano) => t.id;
  readonly columnas: ColumnaTabla<TipoPlano>[] = [
    { id: 'nombre', header: 'Tipo', valor: t => t.nombre, tarjeta: 'titulo', minAncho: '220px' },
    { id: 'ubicacion', header: 'Ubicación', valor: t => t.ubicacion || 'Raíz', tarjeta: 'subtitulo', prioridad: 2, minAncho: '180px' },
    { id: 'plazo', header: 'Plazo', valor: t => textoPlazo(t.dias), tarjeta: 'badge', copiaTexto: t => String(t.dias),
      badge: t => ({ texto: textoPlazo(t.dias), tono: t.dias > 0 ? 'ok' : 'neutro' }) },
    { id: 'documentos', header: 'Documentos', align: 'right', valor: t => t.documentos, formato: t => t.documentos.toLocaleString('es-CO') },
    { id: 'estado', header: 'Estado', prioridad: 3, valor: t => t.activo ? 'Activo' : 'Inactivo', badge: t => ({ texto: t.activo ? 'Activo' : 'Inactivo', tono: t.activo ? 'ok' : 'danger' }) },
  ];

  private diasMasivo = 0;
  readonly acciones = computed<AccionMasiva<TipoPlano>[] | null>(() => this.permisos().estructura ? [
    {
      id: 'plazo', etiqueta: 'Cambiar plazo', icono: 'event_repeat', tono: 'primario', verbo: 'actualizado(s)',
      etiquetaFila: t => t.nombre,
      preparar: async filas => {
        const data: PlazoData = { titulo: `${filas.length} ${filas.length === 1 ? 'tipo' : 'tipos'}`, cuantos: filas.length, actual: null, simularTipoId: null };
        const d = await firstValueFrom(this.dialog.open(PlazoDialog, { data, width: '520px', maxWidth: '96vw' }).afterClosed());
        if (d === undefined || d === null) return undefined;
        this.diasMasivo = d;
        return d;
      },
      confirmar: {
        titulo: f => `Cambiar el plazo de ${f.length} ${f.length === 1 ? 'tipo' : 'tipos'}`,
        texto: f => `${f.length} ${f.length === 1 ? 'tipo queda' : 'tipos quedan'} en «${textoPlazo(this.diasMasivo)}». No se borra ningún tipo ni documento.`,
        icono: 'question',
      },
      ejecutar: (t, ctx) => this.api.cambiarRetencion([t.id], ctx.datos as number),
      alTerminar: () => this.alCambiar(),
    },
    {
      id: 'quitar', etiqueta: 'Quitar plazo', icono: 'event_busy', tono: 'aviso', verbo: 'sin plazo',
      etiquetaFila: t => t.nombre,
      aplicaA: t => t.dias > 0,
      confirmar: {
        titulo: f => `Quitar el plazo de ${f.length} ${f.length === 1 ? 'tipo' : 'tipos'}`,
        texto: 'Vuelven a «Sin plazo definido» (0). No se borra ningún tipo ni documento.',
        icono: 'warning',
      },
      ejecutar: t => this.api.cambiarRetencion([t.id], 0),
      alTerminar: () => this.alCambiar(),
    },
  ] : null);

  async editar(t: TipoPlano): Promise<void> {
    if (await editarPlazo(this.dialog, this.api, t, this.permisos().retencionPreview)) this.alCambiar();
  }

  private alCambiar(): void {
    this.preview.set(null);
    this.recargar.emit();
  }

  cambiarRaiz(v: string): void { this.raiz.set(v ? Number(v) : null); }

  verPreview(): void {
    this.previewCargando.set(true);
    this.previewError.set(null);
    this.analitica.retencion().subscribe({
      next: p => { this.preview.set(p); this.previewCargando.set(false); },
      error: e => { this.previewError.set(mensajeDeError(e, 'No se pudo calcular la vista previa.')); this.previewCargando.set(false); },
    });
  }
}
