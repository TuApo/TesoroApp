import Swal from 'sweetalert2';

/**
 * Campos que faltan en un documento a firmar (ms-templates `POST /plantillas/firma/faltantes`, o el
 * 409 `FALTAN_CAMPOS` de solicitar/presencial). Pedido 2026-11-25.
 */
export interface DocumentoFaltante { clave: string; nombre: string; faltan: string[]; }

/** Campos que se listan por documento; el resto va como «y N más». */
export const MAX_CAMPOS_POR_DOCUMENTO = 25;

/** Los documentos del 409 `FALTAN_CAMPOS` de ms-templates; `null` si el error es otro. */
export function faltantesDelError(e: any): DocumentoFaltante[] | null {
  const cuerpo = e?.error;
  if (e?.status !== 409 || cuerpo?.codigo !== 'FALTAN_CAMPOS' || !Array.isArray(cuerpo?.documentos)) return null;
  return normalizar(cuerpo.documentos);
}

/** Solo los documentos con algo que falta, con nombre y lista de texto. */
export function normalizar(docs: any[] | null | undefined): DocumentoFaltante[] {
  return (docs ?? [])
    .map((d) => ({
      clave: String(d?.clave ?? ''),
      nombre: String(d?.nombre || d?.clave || 'Documento'),
      faltan: Array.isArray(d?.faltan) ? d.faltan.map((f: unknown) => String(f)).filter((f: string) => f.trim()) : [],
    }))
    .filter((d) => d.faltan.length > 0);
}

export function totalCampos(docs: DocumentoFaltante[]): number {
  return docs.reduce((n, d) => n + d.faltan.length, 0);
}

/** El cuerpo del aviso: por documento, sus campos; y qué queda registrado si se sigue. */
export function htmlAvisoFaltantes(docs: DocumentoFaltante[], quien: string): string {
  const total = totalCampos(docs);
  const bloques = docs.map((d) => {
    const vistos = d.faltan.slice(0, MAX_CAMPOS_POR_DOCUMENTO);
    const resto = d.faltan.length - vistos.length;
    return `<div class="dff-doc">
      <div class="dff-doc-titulo"><b>${escapar(d.nombre)}</b><span class="dff-cuenta">${d.faltan.length} campo${d.faltan.length === 1 ? '' : 's'}</span></div>
      <ul>${vistos.map((f) => `<li>${escapar(f)}</li>`).join('')}${resto > 0 ? `<li class="dff-mas">y ${resto} más</li>` : ''}</ul>
    </div>`;
  }).join('');
  return `<style>
    .dff { text-align:left; font-size:.88rem; color:#1f2937; }
    .dff-lista { max-height:46vh; overflow:auto; display:flex; flex-direction:column; gap:.5rem; margin:.6rem 0; }
    .dff-doc { border:1px solid #fde68a; background:#fffbeb; border-radius:10px; padding:.5rem .7rem; }
    .dff-doc-titulo { display:flex; justify-content:space-between; gap:.5rem; align-items:baseline; }
    .dff-cuenta { flex:none; font-size:.72rem; font-weight:600; color:#b45309; }
    .dff-doc ul { margin:.35rem 0 0; padding-left:1.1rem; columns:2 14rem; column-gap:1.2rem; }
    .dff-doc li { break-inside:avoid; line-height:1.35; }
    .dff-mas { list-style:none; color:#6b7280; font-style:italic; }
    .dff-registro { font-size:.8rem; color:#6b7280; background:#f8fafc; border-radius:8px; padding:.5rem .65rem; }
  </style>
  <div class="dff">
    <p>Faltan <b>${total} campo${total === 1 ? '' : 's'}</b> en <b>${docs.length} documento${docs.length === 1 ? '' : 's'}</b>.
      Saldrán en blanco en lo que firma el trabajador.</p>
    <div class="dff-lista">${bloques}</div>
    <p><b>¿Va a solicitar la firma a pesar de que faltan estos campos?</b></p>
    <p class="dff-registro">Si sigue, queda registrado que <b>${escapar(quien || 'usted')}</b> solicitó la firma sabiendo que
      faltaban estos campos en cada documento (fecha, hora y equipo).</p>
  </div>`;
}

/**
 * Pregunta si se pide la firma aunque falten campos. `true` = seguir (se envía con
 * `confirmar_faltantes`); `false` = volver a completar.
 */
export async function confirmarFaltantesFirma(docs: DocumentoFaltante[], quien: string): Promise<boolean> {
  const r = await Swal.fire({
    title: 'Faltan campos en los documentos',
    icon: 'warning',
    width: 720,
    html: htmlAvisoFaltantes(docs, quien),
    showCancelButton: true,
    confirmButtonText: 'Sí, solicitar la firma de todas formas',
    cancelButtonText: 'No, voy a completarlos',
    confirmButtonColor: '#b45309',
    focusCancel: true,
    reverseButtons: true,
  });
  return !!r.isConfirmed;
}

function escapar(s: string): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
