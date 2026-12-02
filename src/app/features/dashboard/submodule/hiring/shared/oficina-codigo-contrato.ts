import { SedeScopeService } from '@/app/shared/services/sede-scope/sede-scope.service';

/**
 * Oficina que se manda como `contrato.sede_abbr` al pedir el código de contrato: decide el
 * RANGO de numeración (los dos primeros dígitos) y con él en qué oficina sale la persona en
 * el cierre del día (`reporte/contratados-del-dia`).
 *
 * POR QUÉ: antes se mandaba la oficina de la ENTREVISTA. Una entrevista vieja o importada que
 * dijera ADMINISTRATIVOS hacía que Suba generara códigos 26xxxx (2026-11-05: tres contratadas
 * de The Elite Flower no salieron en el cierre de Suba). Manda la sede ACTIVA de quien
 * contrata.
 *
 * Una sede TRANSVERSAL (ADMINISTRATIVOS, VIRTUAL) no es la oficina de ningún trabajador en
 * misión: si se contrata desde ahí, se conserva la oficina de la entrevista como antes.
 */
export function oficinaParaCodigoContrato(
  sedeScope: SedeScopeService,
  oficinaEntrevista: string | null | undefined,
): string {
  const activa = String(sedeScope.activa() ?? '').trim();
  if (activa && !sedeScope.esTransversal(activa)) return activa;
  return String(oficinaEntrevista ?? '').trim();
}
