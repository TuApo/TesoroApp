import Swal from 'sweetalert2';

/**
 * Un documento del cuadro «Solicitar firma». `diligenciados` = datos escritos a mano en su vista (0 = los de la persona).
 * `firmado` = ya está firmado para este contrato («en la oficina el …», 23-nov-2026): sale SIN marcar, porque
 * enviarlo otra vez lo firma de nuevo; se puede marcar a mano.
 */
export interface DocumentoSeleccionable { clave: string; nombre: string; diligenciados: number; firmado?: string | null; }

export interface CuadroSolicitarFirma {
  correo: string;
  correoConfirmado: boolean | null;
  documentos: DocumentoSeleccionable[];
  /** Hay una solicitud por correo PENDIENTE que la nueva anula. */
  pendiente: boolean;
}

/** Estilos del cuadro, con prefijo `dpf-` para no tocar nada fuera de él. Acento = el morado del botón de Swal. */
const ESTILOS = `<style>
  .dpf { --dpf-acento:#7066e0; --dpf-acento-suave:#f3f1ff; --dpf-borde:#e5e7eb; --dpf-texto:#1f2937; --dpf-tenue:#6b7280;
    text-align:left; font-size:.9rem; color:var(--dpf-texto); }
  .dpf-destino { display:flex; align-items:center; gap:.75rem; padding:.7rem .85rem; border-radius:12px; background:#f8fafc;
    border:1px solid var(--dpf-borde); }
  .dpf-destino svg { flex:none; color:var(--dpf-acento); }
  .dpf-destino-txt { min-width:0; flex:1; }
  .dpf-etq { display:block; font-size:.75rem; color:var(--dpf-tenue); }
  .dpf-correo { display:block; font-weight:600; font-size:.98rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .dpf-pill { flex:none; font-size:.72rem; font-weight:600; padding:.2rem .55rem; border-radius:999px; white-space:nowrap; }
  .dpf-pill.ok { background:#ecfdf5; color:#047857; }
  .dpf-pill.aviso { background:#fffbeb; color:#b45309; }
  .dpf-barra { display:flex; align-items:center; justify-content:space-between; gap:.5rem; margin:1rem 0 .5rem; }
  .dpf-titulo { font-weight:600; font-size:.92rem; }
  .dpf-cuenta { font-size:.75rem; font-weight:600; color:var(--dpf-acento); background:var(--dpf-acento-suave);
    padding:.15rem .55rem; border-radius:999px; margin-left:.4rem; }
  .dpf-todos { display:inline-flex; align-items:center; gap:.45rem; cursor:pointer; font-size:.82rem; font-weight:600;
    color:var(--dpf-acento); padding:.3rem .6rem; border-radius:8px; user-select:none; }
  .dpf-todos:hover { background:var(--dpf-acento-suave); }
  .dpf input[type=checkbox] { width:18px; height:18px; margin:0; accent-color:var(--dpf-acento); cursor:pointer; flex:none; }
  .dpf-lista { list-style:none; margin:0; padding:2px; display:flex; flex-direction:column; gap:.4rem; max-height:52vh; overflow:auto; }
  .dpf-doc { display:flex; align-items:center; gap:.7rem; padding:.55rem .75rem; border:1px solid var(--dpf-borde);
    border-radius:10px; cursor:pointer; background:#fff; transition:border-color .15s, background .15s; }
  .dpf-doc:hover { border-color:#c7c2f5; }
  .dpf-doc.marcado { border-color:var(--dpf-acento); background:var(--dpf-acento-suave); }
  .dpf-doc:not(.marcado) .dpf-nombre { color:#9ca3af; }
  .dpf-doc:not(.marcado) .dpf-chip { opacity:.55; }
  .dpf-doc-txt { min-width:0; flex:1; display:flex; align-items:center; flex-wrap:wrap; gap:.25rem .6rem; }
  .dpf-nombre { flex:1 1 14rem; font-weight:500; line-height:1.3; }
  .dpf-chip { flex:none; font-size:.7rem; font-weight:600; padding:.12rem .5rem; border-radius:999px; white-space:nowrap; }
  .dpf-chip.dil { background:#ecfdf5; color:#047857; }
  .dpf-chip.base { background:#f3f4f6; color:#4b5563; }
  .dpf-chip.firmado { background:#ecfdf5; color:#047857; }
  .dpf-nota { display:flex; gap:.5rem; align-items:flex-start; margin-top:.75rem; padding:.55rem .7rem; border-radius:10px;
    font-size:.8rem; line-height:1.35; }
  .dpf-nota svg { flex:none; margin-top:1px; }
  .dpf-nota.info { background:#f8fafc; color:var(--dpf-tenue); }
  .dpf-nota.aviso { background:#fffbeb; color:#92400e; }
  @media (max-width:520px) {
    .dpf-destino { flex-wrap:wrap; }
    .dpf-destino-txt { flex-basis:calc(100% - 2.5rem); }
    .dpf-pill { margin-left:2.4rem; }
    .dpf-barra { flex-wrap:wrap; }
  }
</style>`;

const ICONO_CORREO = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>';
const ICONO_INFO = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>';
const ICONO_AVISO = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></svg>';

/**
 * Cuadro «Solicitar firma» (pedido 2026-11-17): la lista de los documentos a firmar, cada uno con
 * su casilla y todos marcados; «Seleccionar todos / Deseleccionar todos» arriba (indeterminado si
 * la selección es parcial). Sin ninguno marcado el botón queda deshabilitado y, si aun así se
 * confirma, avisa. Devuelve las claves marcadas, en el orden de la lista, o `null` si se cancela.
 */
export async function elegirDocumentosAFirmar(c: CuadroSolicitarFirma): Promise<string[] | null> {
  const total = c.documentos.length;
  const filas = c.documentos.map((d, i) => {
    const chip = d.firmado
      ? `<span class="dpf-chip firmado">Ya firmado${d.firmado === 'sí' ? '' : ' ' + escapar(d.firmado)}</span>`
      : d.diligenciados
        ? `<span class="dpf-chip dil">Diligenciado · ${d.diligenciados} dato${d.diligenciados === 1 ? '' : 's'}</span>`
        : '<span class="dpf-chip base">Datos de la persona</span>';
    return `<li><label class="dpf-doc${d.firmado ? '' : ' marcado'}">
        <input type="checkbox" class="dp-firma-doc" value="${escapar(d.clave)}"${d.firmado ? '' : ' checked'}>
        <span class="dpf-doc-txt"><span class="dpf-nombre">${i + 1}. ${escapar(d.nombre)}</span>${chip}</span>
      </label></li>`;
  }).join('');
  const yaFirmados = c.documentos.filter((d) => d.firmado).length;
  const r = await Swal.fire({
    title: 'Solicitar firma',
    width: '38rem',
    html: `${ESTILOS}<div class="dpf">
      <div class="dpf-destino">${ICONO_CORREO}
        <span class="dpf-destino-txt"><span class="dpf-etq">Se envían en PDF, como están diligenciados, a</span>
          <span class="dpf-correo" title="${escapar(c.correo)}">${escapar(c.correo)}</span></span>
        ${c.correoConfirmado ? '<span class="dpf-pill ok">Correo confirmado</span>' : '<span class="dpf-pill aviso">Correo sin confirmar</span>'}
      </div>
      <div class="dpf-barra">
        <span><span class="dpf-titulo">Documentos a firmar</span><span id="dp-firma-cuenta" class="dpf-cuenta">${total} de ${total}</span></span>
        <label class="dpf-todos"><input type="checkbox" id="dp-firma-todos" checked><span id="dp-firma-todos-txt">Deseleccionar todos</span></label>
      </div>
      <ul class="dpf-lista">${filas}</ul>
      <div id="dp-firma-parcial" class="dpf-nota aviso" style="display:none">${ICONO_AVISO}
        <span>Los no marcados no se envían. Si después los envías en otra solicitud, esa anulará el enlace de esta.</span></div>
      ${yaFirmados ? `<div class="dpf-nota info">${ICONO_INFO}<span>${yaFirmados === 1 ? 'El que ya está firmado' : `Los ${yaFirmados} que ya están firmados`}
        para este contrato salen sin marcar: enviarlo${yaFirmados === 1 ? '' : 's'} otra vez lo${yaFirmados === 1 ? '' : 's'} firma de nuevo.</span></div>` : ''}
      ${c.pendiente ? `<div class="dpf-nota aviso">${ICONO_AVISO}<span>La solicitud pendiente anterior dejará de servir.</span></div>` : ''}
      <div class="dpf-nota info">${ICONO_INFO}
        <span>La persona recibe un botón <b>Firmar</b>; al aceptar con su número de documento, los documentos quedan consolidados en el expediente.</span></div>
    </div>`,
    showCancelButton: true,
    confirmButtonText: 'Solicitar firma',
    cancelButtonText: 'Cancelar',
    didOpen: (popup) => {
      const casillas = Array.from(popup.querySelectorAll<HTMLInputElement>('input.dp-firma-doc'));
      const todos = popup.querySelector<HTMLInputElement>('#dp-firma-todos')!;
      const pintar = () => {
        const n = casillas.filter((x) => x.checked).length;
        casillas.forEach((x) => x.closest('.dpf-doc')?.classList.toggle('marcado', x.checked));
        todos.checked = n === casillas.length;
        todos.indeterminate = n > 0 && n < casillas.length;
        popup.querySelector('#dp-firma-todos-txt')!.textContent = n === casillas.length ? 'Deseleccionar todos' : 'Seleccionar todos';
        popup.querySelector('#dp-firma-cuenta')!.textContent = `${n} de ${casillas.length}`;
        popup.querySelector<HTMLElement>('#dp-firma-parcial')!.style.display = n > 0 && n < casillas.length ? '' : 'none';
        const boton = Swal.getConfirmButton();
        if (boton) {
          boton.disabled = n === 0;
          boton.textContent = n === 0 || n === casillas.length ? 'Solicitar firma' : `Solicitar firma (${n})`;
        }
        if (n > 0) Swal.resetValidationMessage();
      };
      // Parcial o ninguno → marca todos; todos → desmarca todos.
      todos.addEventListener('change', () => {
        const marcar = casillas.some((x) => !x.checked);
        casillas.forEach((x) => (x.checked = marcar));
        pintar();
      });
      casillas.forEach((x) => x.addEventListener('change', pintar));
      pintar();
    },
    preConfirm: () => {
      const marcadas = Array.from(Swal.getPopup()?.querySelectorAll<HTMLInputElement>('input.dp-firma-doc:checked') ?? [])
        .map((x) => x.value);
      if (!marcadas.length) {
        Swal.showValidationMessage('Marca al menos un documento para enviar a firmar.');
        return false;
      }
      return marcadas;
    },
  });
  return r.isConfirmed && Array.isArray(r.value) && r.value.length ? (r.value as string[]) : null;
}

function escapar(s: string | null | undefined): string {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}
