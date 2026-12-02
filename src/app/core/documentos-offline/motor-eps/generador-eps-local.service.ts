import { Injectable, inject } from '@angular/core';
import { AlmacenAssetsService, PaqueteEps } from '../assets/almacen-assets.service';
import { CapturaBiometricaService } from '../captura/captura-biometrica.service';
import { DocumentoLocal, DocumentoOfflineService } from '../documentos/documento-offline.service';
import { pintar, planificar } from './lienzo';
import { DiagnosticoEps, FuentesCustom, PaginaEps } from './modelo';
import { SYNC_DOCUMENTOS } from '../puerto-sync';
import { aliasDeConjunto, camposARender, filaEpsADatos, resolverPlantilla } from './plantilla-logica';

export type ResultadoEpsLocal =
  | { ok: true; documento: DocumentoLocal; pdf: Uint8Array; diagnostico: DiagnosticoEps; nuevo: boolean }
  | { ok: false; diagnostico: DiagnosticoEps };

/** Generación EPS sin red: plantilla del paquete, datos del caso, biometría capturada. */
@Injectable({ providedIn: 'root' })
export class GeneradorEpsLocalService {
  private readonly assets = inject(AlmacenAssetsService);
  private readonly sync = inject(SYNC_DOCUMENTOS);
  private readonly capturas = inject(CapturaBiometricaService);
  private readonly documentos = inject(DocumentoOfflineService);

  async generar(procesoId: number): Promise<ResultadoEpsLocal> {
    const paquete: PaqueteEps = (await this.assets.paqueteEps()) ?? { version: '', plantillas: [], temporales: [], fuentes: {} };
    const consultar = (conjunto: string, entidad: string) => this.sync.consultar({ conjunto, entidad }).catch(() => []);
    const filas = await consultar('casos-eps', 'proceso');
    const datos = filaEpsADatos(filas.find((f) => String(f['id']) === String(procesoId)));
    const alias = aliasDeConjunto((await consultar('eps-alias', 'eps_alias'))[0] as any);
    const cedula = datos?.['cedula'] ?? '';
    const firma = cedula ? await this.capturas.vigente(cedula, 'firma') : null;
    const huella = cedula ? await this.capturas.vigente(cedula, 'huella') : null;

    const r = resolverPlantilla({
      procesoId, datos, plantillas: paquete.plantillas, alias,
      conPaginas: (id) => !!paquete.plantillas.find((p) => p.id === id)?.paginas.length,
      tieneFirma: !!firma, tieneHuella: !!huella,
    });
    if (!r.diag.puedeGenerar || !r.plantilla || !datos) return { ok: false, diagnostico: r.diag };

    const plantilla = paquete.plantillas.find((p) => p.id === r.plantilla!.id)!;
    const casoId = `proceso:${procesoId}`;
    const titulo = `EPS:${plantilla.epsKey}`;
    const previo = await this.documentos.buscar(casoId, titulo);
    if (previo) {
      return { ok: true, documento: previo, pdf: await this.documentos.leerBytes(previo), diagnostico: r.diag, nuevo: false };
    }

    const paginas: PaginaEps[] = await Promise.all(plantilla.paginas.map(async (p) => ({
      numero: p.numero, tamano: p.tamano, fondo: p.ruta ? await this.assets.leerSha(p.ruta) : null,
    })));
    const fuentes: FuentesCustom = {};
    for (const [id, sha] of Object.entries(paquete.fuentes)) {
      const b = await this.assets.leerSha(sha);
      if (b) fuentes[+id] = b;
    }
    const temporal = paquete.temporales.find((t) => t.temporalKey === datos['empresa']) ?? null;
    const campos = camposARender(plantilla, datos, temporal, {
      firma: firma ? await this.capturas.leerBytes(firma) : null,
      huella: huella ? await this.capturas.leerBytes(huella) : null,
    });
    const bytes = await pintar(planificar(paginas, campos, fuentes), { fuentes });
    const { documento, nuevo } = await this.documentos.persistirUnaVez({
      casoId, cedula, titulo, fileName: `afiliacion_${procesoId}.pdf`, motor: 'canvas-eps', bytes,
      plantillaVersion: `${plantilla.id}.${plantilla.version}@${paquete.version}`,
      meta: { proceso_id: procesoId, plantilla_id: plantilla.id, plantilla_version_eps: plantilla.version },
    });
    return { ok: true, documento, pdf: await this.documentos.leerBytes(documento), diagnostico: r.diag, nuevo };
  }
}
