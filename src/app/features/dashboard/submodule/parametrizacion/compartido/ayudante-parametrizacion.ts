import { inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { AvisoDialogComponent, AvisoDialogData, AvisoIcono } from '@/app/shared/components/confirm-dialog/confirm-dialog.component';
import { DynamicFormDialogComponent, FieldConfig } from '@/app/shared/components/dynamic-form-dialog/dynamic-form-dialog.component';

/**
 * «Plumbing» ÚNICO de diálogos y avisos de los 17 nietos de Parametrización, extraído de la
 * pantalla vieja (`ParametrizacionVacantesComponent`: `abrirDialogo`, `ok`, `error`) para que todas
 * las pantallas muestren los mismos diálogos y mensajes. Antes estaba copiado 7 veces
 * (CORRECTOR, 27-nov-2026).
 *
 * Se crea en un contexto de inyección (inicializador de campo: `private ay = new AyudanteParametrizacion()`)
 * o se hereda en un `@Injectable()` (DocsUi).
 *
 * Diferencia única y deliberada con la vieja: su `ok()` además refrescaba la «Cadena de
 * configuración» (`cargarResumen()`); la Cadena es ahora su propio nieto (`vacantes/resumen`) y se
 * vuelve a pedir al entrar en él.
 */
export class AyudanteParametrizacion {
  readonly dialog = inject(MatDialog);
  readonly snackBar = inject(MatSnackBar);

  /** Igual que la vieja: DynamicFormDialogComponent, ancho min(640px, 95vw), botón «Guardar». */
  abrirDialogo(title: string, fields: FieldConfig[], value: any, onSubmit: (v: any) => void): void {
    const ref = this.dialog.open(DynamicFormDialogComponent, {
      width: 'min(640px, 95vw)',
      data: { title, submitText: 'Guardar', fields, value },
    });
    ref.afterClosed().subscribe(v => { if (v) onSubmit(v); });
  }

  /** Mensaje de éxito + recarga de lo que cambió. */
  ok(msg: string, recargar: () => void): void {
    this.snackBar.open(msg, 'OK', { duration: 2500 });
    recargar();
  }

  /** El backend manda {error, codigo}; mostrarlo es lo que evita el "no funciona" a ciegas. */
  error(fallback: string, e: any): void {
    this.snackBar.open(textoError(fallback, e), 'Cerrar', { duration: 6000 });
  }

  aviso(msg: string, duracion = 4000): void {
    this.snackBar.open(msg, 'Cerrar', { duration: duracion });
  }

  snack(msg: string, accion: string, duration: number): void {
    this.snackBar.open(msg, accion, { duration });
  }

  /** Confirmación con MatDialog (no Swal): se apila bien sobre otros diálogos. */
  confirmar(icono: AvisoIcono, titulo: string, html: string, textoConfirmar: string,
            alConfirmar: () => void, alCancelar?: () => void): void {
    const data: AvisoDialogData = { icono, titulo, html, textoConfirmar, textoCancelar: 'Cancelar' };
    this.dialog.open(AvisoDialogComponent, { data }).afterClosed().subscribe(ok => {
      if (ok === true) alConfirmar();
      else alCancelar?.();
    });
  }

  /** Escapa texto de datos antes de meterlo en el HTML de una confirmación. */
  html(texto: string | null | undefined): string {
    return (texto ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
}

/** Mismo criterio que `error()` de la vieja: detalle del backend + [codigo], o el texto por defecto. */
export function textoError(fallback: string, e: any): string {
  const detalle = e?.error?.error ?? e?.error?.detail ?? null;
  const codigo = e?.error?.codigo ? ` [${e.error.codigo}]` : '';
  return detalle ? `${detalle}${codigo}` : fallback;
}
