import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import JSZip from 'jszip';
import { saveAs } from 'file-saver';

import { ArchivosBackendService } from '../archivos/archivos-backend.service';
import { DocumentosParametrizadosService, type DocumentosResueltos } from '../documentos-parametrizados/documentos-parametrizados.service';
import { EstadoCandidatosService } from '../estado-candidatos/estado-candidatos.service';
import { GestionDocumentalService } from '../gestion-documental/gestion-documental.service';
import { RegistroProcesoContratacion } from '../registro-proceso-contratacion/registro-proceso-contratacion';
import { VacantesService } from '../vacantes/vacantes.service';
import {
  contratoEnCurso, filtroOtroContrato, procesoDelContrato, procesoVigente,
} from '../../pages/recruitment-pipeline/contrato.rules';
import type { PersonaCierre } from './cierre-contratacion.service';
import {
  TIPOS_TODOS_LOS_ARCHIVOS, csvResumen, extension, itemsParaFinca, nombreArchivo, nombrePaquete,
  nombrePdfSevenet, nombreZipPersona, sinTildes, type FilaResumen, type ItemFinca,
} from './cierre-paquete.util';
import { unirSevenet, type ParteSevenet } from './cierre-paquete.pdf';

interface ArchivoExpediente {
  url: string;
  archivo: string;
}

/**
 * Paquete del cierre de contratación (pedido 2026-11-23). Al cerrar el día de una oficina:
 *
 *  - el REPORTE DE CONTRATACIÓN: el mismo Excel de «Estado de candidatos › Contratados» (ms-hr, misma
 *    plantilla y columnas) para ese día y esa oficina;
 *  - un ZIP por persona, «CC1234567.zip», con sus documentos de «Documentos para la finca» como
 *    archivos sueltos numerados en el orden del parametrizador de SU finca (01_…, 02_…) y, además
 *    (24-nov-2026), todos unidos en ese orden en un solo PDF «CC1234567SEVENET.pdf»;
 *  - RESUMEN.csv con lo que entró y lo que no está en el expediente.
 *
 * Qué documento entra de cada tipo es la misma regla de la Organización de empalme: el vigente del
 * contrato en curso (fuera lo del contrato anterior) y, en exámenes, todos los soportes del contrato.
 * Se arma en el navegador (JSZip), como el empalme: no carga a ms-documents con el paquete del día.
 */
@Injectable({ providedIn: 'root' })
export class CierrePaqueteService {
  private readonly registro = inject(RegistroProcesoContratacion);
  private readonly docsSrv = inject(GestionDocumentalService);
  private readonly docsParametrizados = inject(DocumentosParametrizadosService);
  private readonly vacantesSrv = inject(VacantesService);
  private readonly archivos = inject(ArchivosBackendService);
  private readonly estadoCandidatos = inject(EstadoCandidatosService);

  /**
   * Arma y descarga el paquete. Una persona que falla no tumba el paquete: su ZIP sale con lo que
   * se pudo y el motivo queda en RESUMEN.csv.
   *
   * @param progreso aviso para la pantalla («Persona 3 de 12…»)
   * @returns las filas del resumen, para mostrar lo que faltó
   */
  async descargar(fecha: string, oficina: string, personas: readonly PersonaCierre[],
                  progreso?: (texto: string) => void): Promise<FilaResumen[]> {
    // Todo va dentro de una carpeta con el nombre del paquete (24-nov-2026): al extraer no quedan
    // archivos sueltos mezclados con lo que ya hubiera en la carpeta de descargas.
    const paquete = nombrePaquete(oficina, fecha);
    const archivo = new JSZip();
    const zip = archivo.folder(paquete.replace(/\.zip$/, ''))!;
    const filas: FilaResumen[] = [];
    const sede = sinTildes(oficina).toUpperCase().replace(/[^A-Z0-9]+/g, '_');

    progreso?.('Generando el reporte de contratación...');
    try {
      const resp = await firstValueFrom(this.estadoCandidatos.excel('contratados',
        { desde: fecha, hasta: fecha, oficina, q: '' }, {}));
      if (resp.body) zip.file(`Reporte_contratacion_${sede}_${fecha}.xlsx`, resp.body);
    } catch (e: any) {
      zip.file('REPORTE_NO_GENERADO.txt',
        `No se pudo generar el Excel de contratados (${e?.status ?? 'sin respuesta'}). Descárgalo desde Estado de candidatos › Contratados.`);
    }

    for (let i = 0; i < personas.length; i++) {
      const p = personas[i];
      progreso?.(`Documentos de ${p.nombre || p.cedula} (${i + 1} de ${personas.length})...`);
      const nombreZip = nombreZipPersona(p.tipo_doc, p.cedula);
      const fila: FilaResumen = {
        zip: nombreZip, cedula: p.cedula, nombre: p.nombre, codigo: p.codigo_contrato, incluidos: 0, faltan: [], error: null,
      };
      try {
        const zipPersona = await this.zipDePersona(p, fila, nombreZip.replace(/\.zip$/, ''));
        zip.file(nombreZip, await zipPersona.generateAsync({ type: 'uint8array' }));
      } catch (e: any) {
        fila.error = e?.message ?? 'No se pudo armar el paquete de esta persona.';
      }
      filas.push(fila);
    }

    zip.file('RESUMEN.csv', csvResumen(filas));
    progreso?.('Comprimiendo...');
    const blob = await archivo.generateAsync({ type: 'blob' });
    saveAs(blob, paquete);
    return filas;
  }

  /**
   * ZIP de una persona: sus documentos de «finca» en orden, dentro de la carpeta `carpeta` («CC123»),
   * para que al extraerlo salga la carpeta y no los archivos sueltos. Anota en `fila` lo incluido y
   * lo que falta.
   */
  private async zipDePersona(p: PersonaCierre, fila: FilaResumen, carpeta: string): Promise<JSZip> {
    const archivo = new JSZip();
    const z = archivo.folder(carpeta)!;
    const cand = await firstValueFrom(this.registro.getCandidatoPorDocumento(p.cedula, true, p.tipo_doc));
    const expediente = await this.expediente(p.cedula, p.tipo_doc, cand);
    const { items, error } = await this.parametrizacion(p.cedula, cand);
    if (error) {
      fila.error = error;
      z.file('SIN_PARAMETRIZACION.txt', error);
      return archivo;
    }
    let posicion = 0;
    const partes: ParteSevenet[] = [];
    for (const it of items) {
      const archivos = it.typeId != null ? expediente.get(it.typeId) ?? [] : [];
      if (!archivos.length) {
        fila.faltan.push(it.nombre);
        continue;
      }
      posicion++;
      for (let k = 0; k < archivos.length; k++) {
        const a = archivos[k];
        const blob = await firstValueFrom(this.archivos.blob(a.url));
        const parte = archivos.length > 1 ? k + 1 : undefined;
        z.file(nombreArchivo(posicion, items.length, it.nombre, extension(a.archivo, blob.type), parte), blob);
        partes.push({ nombre: it.nombre, typeId: it.typeId, blob, archivo: a.archivo });
      }
      fila.incluidos++;
    }
    if (partes.length) {
      const nombre = nombrePdfSevenet(p.tipo_doc, p.cedula);
      try {
        const r = await unirSevenet(partes, `${nombre.replace(/\.pdf$/, '')} — ${p.nombre}`);
        if (r.bytes) z.file(nombre, r.bytes);
        fila.noUnidos = r.noUnidos;
      } catch {
        fila.noUnidos = partes.map((x) => x.nombre);
      }
    }
    return archivo;
  }

  /**
   * Archivos de cada tipo del contrato en curso: el vigente (el primero que lista gestión documental,
   * que va del más nuevo al más viejo) y, en exámenes, todos en orden de carga. Fuera lo del contrato
   * anterior. Misma regla que la Organización de empalme.
   *
   * PPT/PET/CE…: con la cédula sola el ZIP salía sin Policivos, Procuraduría, OFAC… porque los
   * robots los subían con owner `x<cédula>` (PPT 6047328, 01-dic-2026). `getDocumentosDeCandidato`
   * pide la pareja (tipo, número) y ms-documents devuelve también lo viejo con x (ADR-010).
   */
  private async expediente(cedula: string, tipoDoc: string | null | undefined, cand: unknown): Promise<Map<number, ArchivoExpediente[]>> {
    const r: unknown = await firstValueFrom(this.docsSrv.getDocumentosDeCandidato(cedula, { tipoDoc, force: true }));
    const lista = (Array.isArray(r) ? r : ((r as Record<string, unknown>)?.['results'] as unknown[]) ?? []) as Array<Record<string, unknown>>;
    const esDeOtroContrato = filtroOtroContrato(contratoEnCurso(cand), lista);
    const porTipo = new Map<number, ArchivoExpediente[]>();
    const vistos = new Set<number>();
    for (const d of lista) {
      const typeId = Number(d?.['type']);
      if (!Number.isFinite(typeId)) continue;
      if (esDeOtroContrato(d)) continue;
      const todos = TIPOS_TODOS_LOS_ARCHIVOS.has(typeId);
      if (!todos && vistos.has(typeId)) continue;
      vistos.add(typeId);
      const url = String(d?.['file_url'] ?? '').trim();
      // El vigente sin archivo deja el tipo vacío: no se cae a una carga anterior.
      if (!url) continue;
      const fila: ArchivoExpediente = { url, archivo: String(d?.['title'] ?? d?.['fileName'] ?? '').trim() };
      const arr = porTipo.get(typeId);
      if (!arr) porTipo.set(typeId, [fila]);
      else if (todos && !arr.some((x) => x.url === fila.url)) arr.unshift(fila);
    }
    return porTipo;
  }

  /**
   * Documentos de «finca» de la persona, en orden: la matriz de la requisición que resuelve
   * ms-templates (`permitidos`) y, si no la da, la de la vacante de su proceso.
   */
  private async parametrizacion(cedula: string, cand: unknown): Promise<{ items: ItemFinca[]; error: string | null }> {
    try {
      let datos: DocumentosResueltos | null = null;
      let seccion: ReadonlySet<number> | null = null;
      const perm = await firstValueFrom(this.docsParametrizados.permitidos(cedula));
      if (DocumentosParametrizadosService.restringe(perm) && perm.restriccion === 'BLOQUEO' && perm.estado === 'OK') {
        seccion = new Set(perm.documentos
          .filter((d) => d.aplica && d.tipo_documento_ref != null)
          .map((d) => d.tipo_documento_ref as number));
      }
      const centro = perm?.requisicion?.centro_canonico_id ?? null;
      if (centro != null) {
        datos = await firstValueFrom(this.docsParametrizados.resueltosPorCentro(centro));
      } else {
        const proc = (procesoVigente(cand) ?? procesoDelContrato(cand)) as Record<string, unknown> | null;
        const vacanteId = proc?.['publicacion'] ?? null;
        if (vacanteId != null && vacanteId !== '') {
          const v = await firstValueFrom(this.vacantesSrv.obtenerVacante(String(vacanteId))).catch(() => null);
          if (v) datos = await firstValueFrom(this.docsParametrizados.resueltosDeVacante(v as any));
        }
      }
      if (!datos) return { items: [], error: 'Sin parametrización documental: la persona no tiene vacante o requisición con matriz de documentos.' };
      return { items: itemsParaFinca(datos, seccion), error: null };
    } catch (e: any) {
      return { items: [], error: e?.error?.error ?? 'No se pudo leer la parametrización documental de la remisión.' };
    }
  }
}
