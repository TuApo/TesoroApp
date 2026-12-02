/**
 * «Dar de baja» un contrato que el trabajador YA FIRMÓ en la plataforma (19-nov-2026).
 *
 * Caso CC 1002326981: el contrato 727536 se firmó por correo a las 11:41 y a las 12:21 se le dio
 * de baja desde el pipeline. La baja abre entrevista + proceso NUEVOS y vacíos en ms-hr: el pipeline
 * dejó de mostrar el contrato consolidado y la remisión, y hubo que contratarlo otra vez con otro
 * código y sin firma. El diálogo solo pedía fecha y motivo; no decía que el contrato estaba firmado.
 *
 * Ahora, si está firmado, el diálogo lo dice, ofrece «Modificar de todas formas» para corregir y
 * pide ESCRIBIR el código del contrato. ms-hr exige lo mismo (409 `CONTRATO_FIRMADO` sin
 * `confirmar_baja_firmado: true`): si la pantalla no supo que estaba firmado (la firma presencial
 * no sale en `firma/estado`), el 409 abre la misma confirmación y se reintenta.
 *
 * Lógica pura, sin Angular, para probarla aparte.
 */
import { PRIMER_PROCESO_FECHA_FIABLE, contratoFirmado } from './contrato.rules';
import { normalizarRol } from '../../../aspirante/aspirante-acceso';

/** `codigo` del 409 de ms-hr (BajaContratoFirmado.CODIGO). */
export const CODIGO_RECHAZO_FIRMADO = 'CONTRATO_FIRMADO';

/** Campo del cuerpo de update-by-document que confirma la baja de un contrato firmado. */
export const CAMPO_CONFIRMACION_BAJA = 'confirmar_baja_firmado';

/** Lo que se escribe para confirmar si el contrato no trae código (no debería pasar si está firmado). */
export const PALABRA_SIN_CODIGO = 'DAR DE BAJA';

/**
 * ¿El trabajador firmó este contrato EN LA PLATAFORMA? Misma regla que ms-hr
 * (RemisionContrato.firmadoEnLaPlataforma): contrato no retirado, proceso con firma electrónica
 * (id >= PRIMER_PROCESO_FECHA_FIABLE) y una firma FIRMADA desde que nació el proceso.
 *
 * Los procesos de antes de la firma electrónica NO cuentan aunque `contratoFirmado` los dé por
 * firmados (papel): darlos de baja cuando la persona vuelve es el paso normal.
 */
export function contratoFirmadoEnPlataforma(
  proceso: any,
  firma: { estado?: string | null; firmada_en?: string | null } | null | undefined,
): boolean {
  if (!proceso || !(Number(proceso?.id) >= PRIMER_PROCESO_FECHA_FIABLE)) return false;
  if (proceso?.contrato?.contrato_activo === false) return false;
  return contratoFirmado(proceso, firma);
}

/** Lo que hay que escribir para confirmar: el código del contrato o, sin código, DAR DE BAJA. */
export function palabraConfirmacionBaja(codigo: unknown): string {
  const c = String(codigo ?? '').trim();
  return c || PALABRA_SIN_CODIGO;
}

/** Lo escrito coincide con lo pedido (sin espacios ni distinguir mayúsculas). */
export function confirmaBaja(escrito: unknown, codigo: unknown): boolean {
  const n = (v: unknown) => String(v ?? '').replace(/\s+/g, '').toUpperCase();
  return n(escrito) !== '' && n(escrito) === n(palabraConfirmacionBaja(codigo));
}

/** Código del 403 de ms-hr (BajaContratoRolAdvice) cuando el usuario no tiene permiso de dar de baja. */
export const CODIGO_BAJA_SIN_PERMISO = 'BAJA_SIN_PERMISO';

/** Texto que ve quien intenta dar de baja (inactivar) contratos en bloque sin tener permiso. */
export const MENSAJE_BAJA_SIN_PERMISO =
  'No tiene permiso para dar de baja contratos. Solo Gestión Humana (jefe de área), Gerencia o ADMIN '
  + 'pueden inactivarlos. Pida la baja desde el candidato (Proceso de Contratación › clic en «Contratado»): '
  + 'la solicitud le llega al jefe de área de su oficina.';

/**
 * Roles que dan de baja directamente (= BajaContratoRolAdvice.ROLES_BAJA de ms-hr). Los demás,
 * desde el 28-nov-2026, PIDEN la baja: la solicitud le llega al jefe de área de su oficina.
 */
export const ROLES_BAJA_DIRECTA: readonly string[] = ['JEFE-DE-AREA', 'GERENCIA', 'ADMIN'];

/** ¿Alguno de los roles efectivos da de baja sin pedirla? (acepta 'ROLE_ADMIN', 'Jefe de area'…). */
export function puedeDarDeBajaDirecto(roles: readonly unknown[] | null | undefined): boolean {
  return (roles ?? []).some((r) => ROLES_BAJA_DIRECTA.includes(normalizarRol(r).replace(/^ROLE-/, '')));
}

/** Aviso del diálogo cuando la baja se PIDE (quien la abre no es de Gestión Humana). */
export const AVISO_SOLICITUD_BAJA_HTML = `
    <div class="baja-solicitud" role="note">
      <strong>La baja la aprueba Gestión Humana</strong>
      <div>Al enviar, la solicitud le llega al <b>jefe de área de su oficina</b> (campana y correo). Él la
        aprueba o la rechaza; mientras responde, el candidato queda bloqueado.</div>
    </div>`;

/** ¿Es el 403 de ms-hr porque el usuario no tiene permiso de dar de baja? */
export function esBajaSinPermiso(err: any): boolean {
  return err?.status === 403 && err?.error?.codigo === CODIGO_BAJA_SIN_PERMISO;
}

/** ¿Es el 409 de ms-hr por dar de baja un contrato firmado sin confirmar? */
export function esRechazoPorFirmado(err: any): boolean {
  return err?.status === 409 && err?.error?.codigo === CODIGO_RECHAZO_FIRMADO;
}

const escapar = (v: unknown) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * Aviso del diálogo de baja cuando el contrato está firmado, con el campo para escribir la
 * confirmación (`#swal-confirma-baja`). `firmadaEn` es el texto que da ms-templates (dd/mm/aaaa hh:mm:ss).
 */
export function avisoBajaFirmadoHtml(d: { codigo?: unknown; firmadaEn?: unknown }): string {
  const codigo = String(d.codigo ?? '').trim();
  const firmada = String(d.firmadaEn ?? '').trim();
  const palabra = palabraConfirmacionBaja(codigo);
  return `
    <div class="baja-firmado" role="alert">
      <strong>Este contrato ya está FIRMADO por el trabajador</strong>
      <div>${codigo ? `Contrato <b>${escapar(codigo)}</b>` : 'Contrato'}${firmada ? ` · firmado el ${escapar(firmada)}` : ''}.</div>
      <div>Si lo da de baja queda retirado, se abre un proceso nuevo desde cero (sin remisión, exámenes
        ni documentos) y el trabajador tendrá que <b>volver a firmar</b>.</div>
      <div>¿Solo necesita corregir datos o cambiar la remisión? Cancele y use <b>«Modificar de todas formas»</b>.</div>
    </div>
    <div class="campo">
      <label for="swal-confirma-baja">Para darlo de baja escriba <b>${escapar(palabra)}</b></label>
      <input type="text" id="swal-confirma-baja" autocomplete="off" spellcheck="false">
    </div>`;
}

/** Estilos del aviso (van dentro del `<style>` del diálogo). */
export const ESTILOS_AVISO_BAJA_FIRMADO = `
  .baja-form .baja-solicitud { background:#eff6ff; border:1px solid #bfdbfe; border-radius:8px; padding:10px 12px;
    color:#1e3a8a; font-size:13px; display:flex; flex-direction:column; gap:4px; text-align:left; }
  .baja-form .baja-solicitud strong { color:#1d4ed8; font-size:14px; }
  .baja-form .baja-firmado { background:#fef2f2; border:1px solid #fca5a5; border-radius:8px; padding:10px 12px;
    color:#7f1d1d; font-size:13px; display:flex; flex-direction:column; gap:6px; }
  .baja-form .baja-firmado strong { color:#b91c1c; font-size:14px; }
  .baja-form label[for="swal-confirma-baja"] { display:block; font-size:13px; font-weight:600; color:#334155; margin-bottom:6px; }
  .baja-form #swal-confirma-baja { width:100%; box-sizing:border-box; padding:10px 12px; border:1px solid #cbd5e1;
    border-radius:8px; font-size:14px; color:#0f172a; background:#f8fafc; font-family:inherit; }
`;
