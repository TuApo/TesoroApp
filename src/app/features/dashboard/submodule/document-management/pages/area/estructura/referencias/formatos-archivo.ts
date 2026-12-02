/** Lo que aceptan las muestras de un tipo: lo mismo que valida ms-documents por contenido. */
export const ACCEPT_ARCHIVOS = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
export const TEXTO_FORMATOS = 'PDF, JPG o PNG. Una foto se guarda como un PDF de una hoja.';

export function problemaDeArchivo(f: File): string | null {
  if (!/\.(pdf|jpe?g|png)$/i.test(f.name)) return 'formato no admitido; usa PDF, JPG o PNG';
  if (f.size === 0) return 'está vacío';
  return null;
}

export function iconoArchivo(nombre: string): string {
  return /\.pdf$/i.test(nombre) ? 'picture_as_pdf' : /\.(jpe?g|png)$/i.test(nombre) ? 'image' : 'description';
}

export function tamanoLegible(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} GB`;
}

export function guardarComo(blob: Blob, nombre: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
