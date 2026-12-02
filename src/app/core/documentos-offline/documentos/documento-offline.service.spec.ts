import { TestBed } from '@angular/core/testing';
import { PDFDocument } from 'pdf-lib';
import { DeviceKeyService } from '../../security/device-key.service';
import { ALMACENES, abrirBd, claves, leer, sha256Hex } from '../bd-local';
import { CapturaBiometricaService, CapturaLocal, sellarConsentimiento } from '../captura/captura-biometrica.service';
import { CasoLocalService } from '../caso-local.service';
import { SYNC_DOCUMENTOS, TIPO_BIOMETRIA, TIPO_DOCUMENTO } from '../puerto-sync';
import { DocumentoLocal, DocumentoOfflineService, MARCA_OFFLINE } from './documento-offline.service';
import { firstValueFrom, of, throwError } from 'rxjs';

const pdf = async () => {
  const d = await PDFDocument.create();
  d.addPage();
  return d.save();
};
const unico = () => `caso-${crypto.randomUUID()}`;

describe('documentos sin red', () => {
  let encoladas: any[];
  let falla = false;
  let docs: DocumentoOfflineService;
  let capturas: CapturaBiometricaService;
  let casos: CasoLocalService;

  beforeEach(async () => {
    encoladas = [];
    falla = false;
    const llave = crypto.getRandomValues(new Uint8Array(32));
    TestBed.configureTestingModule({
      providers: [
        { provide: SYNC_DOCUMENTOS, useValue: {
          encolar: async (o: any) => { if (falla) throw new Error('sin motor'); encoladas.push(o); return o; },
          registrarManejador: () => undefined, iniciar: async () => undefined,
        } },
        { provide: DeviceKeyService, useValue: {
          envolver: async () => ({ tipo: 'sistema-operativo', b64: 'x' }),
          desenvolver: async () => llave,
        } },
      ],
    });
    docs = TestBed.inject(DocumentoOfflineService);
    capturas = TestBed.inject(CapturaBiometricaService);
    casos = TestBed.inject(CasoLocalService);
    await abrirBd();
    // La llave de datos la genera el primer uso: se olvida entre pruebas.
    const db = await abrirBd();
    await new Promise<void>((ok) => {
      const t = db.transaction(ALMACENES.meta, 'readwrite');
      t.objectStore(ALMACENES.meta).clear();
      t.oncomplete = () => ok();
    });
  });

  const entrada = async (casoId = unico()) => ({
    casoId, cedula: '123', titulo: 'Contrato', fileName: 'c.pdf', plantillaVersion: 'v1', motor: 'pdf-lib' as const, bytes: await pdf(),
    meta: { owner_id: '123', type_id: '25' },
  });

  it('I5: se sella, se cifra y encola exactamente los bytes guardados', async () => {
    const e = await entrada();
    const { documento, nuevo } = await docs.persistirUnaVez(e);
    expect(nuevo).toBeTrue();
    expect(documento.marcaOffline).toBeTrue();
    expect(documento.sha256).toMatch(/^[0-9a-f]{64}$/);

    const bytes = await docs.leerBytes(documento);
    expect(await sha256Hex(bytes)).toBe(documento.sha256);
    const leido = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(leido.getKeywords()).toContain(MARCA_OFFLINE);

    expect(encoladas.length).toBe(1);
    expect(encoladas[0].tipo).toBe(TIPO_DOCUMENTO);
    expect(encoladas[0].op_id).toBe(documento.opId);
    expect(encoladas[0].payload.owner_id).toBe('123');
    expect(await sha256Hex(encoladas[0].archivos[0].datos)).toBe(documento.sha256);

    // Cifrado en reposo: lo guardado no contiene la cabecera del PDF.
    const fila = await leer<DocumentoLocal>(ALMACENES.documentos, documento.id);
    expect(new TextDecoder().decode(new Uint8Array(fila!.datos.ct).slice(0, 5))).not.toBe('%PDF-');
  });

  it('I5: generar otra vez devuelve el mismo documento y no encola', async () => {
    const e = await entrada();
    const a = await docs.persistirUnaVez(e);
    const b = await docs.persistirUnaVez({ ...e, bytes: await pdf(), plantillaVersion: 'v2' });
    expect(b.nuevo).toBeFalse();
    expect(b.documento.id).toBe(a.documento.id);
    expect(b.documento.sha256).toBe(a.documento.sha256);
    expect(encoladas.length).toBe(1);
  });

  it('dos pulsaciones simultáneas producen una sola evidencia', async () => {
    const e = await entrada();
    const [a, b] = await Promise.all([docs.persistirUnaVez(e), docs.persistirUnaVez(e)]);
    expect(a.documento.id).toBe(b.documento.id);
    expect(encoladas.length).toBe(1);
  });

  it('I4: tras un rechazo se puede generar otra versión y la rechazada sigue guardada', async () => {
    const e = await entrada();
    const a = await docs.persistirUnaVez(e);
    await docs.marcar(a.documento.id, 'RECHAZADO');
    const b = await docs.persistirUnaVez(e);
    expect(b.nuevo).toBeTrue();
    expect((await docs.listar(e.casoId)).length).toBe(2);
  });

  it('I1: si el motor falla el documento queda y se reintenta sin duplicar', async () => {
    falla = true;
    const e = await entrada();
    const { documento } = await docs.persistirUnaVez(e);
    expect(documento.encolado).toBeFalse();
    falla = false;
    await docs.reintentarEncolado();
    expect(encoladas.filter((o) => o.op_id === documento.opId).length).toBe(1);
    expect((await leer<DocumentoLocal>(ALMACENES.documentos, documento.id))!.encolado).toBeTrue();
  });

  it('I1: el reciclaje solo toca lo confirmado pasada la gracia', async () => {
    const pend = await docs.persistirUnaVez(await entrada());
    const conf = await docs.persistirUnaVez(await entrada());
    await docs.marcar(conf.documento.id, 'CONFIRMADO');
    await docs.reciclar(7 * 24 * 3600_000);
    expect(await leer(ALMACENES.documentos, conf.documento.id)).toBeDefined();
    const lejos = Date.now() + 8 * 24 * 3600_000;
    await docs.reciclar(7 * 24 * 3600_000, lejos);
    expect(await leer(ALMACENES.documentos, conf.documento.id)).toBeUndefined();
    expect(await leer(ALMACENES.documentos, pend.documento.id)).toBeDefined();
  });

  it('huella: image_hash, consentimiento sellado y 422 → volver a capturar', async () => {
    const consent = await sellarConsentimiento('123', 'texto', 'v3', new Date('2026-11-02T10:00:00Z'));
    expect(consent.consentimiento_timestamp).toBe('2026-11-02T10:00:00.000Z');
    expect(consent.consentimiento_hash).toBe(await sha256Hex(new TextEncoder().encode('123texto2026-11-02T10:00:00.000Z')));

    const casoId = unico();
    const cedula = `c${casoId}`;
    const bytes = new Uint8Array([1, 2, 3]);
    const c = await capturas.registrar({ casoId, cedula, tipo: 'huella', mime: 'image/png', bytes, consentimiento: consent, meta: { dedo: 'INDICE_DERECHO' } });
    expect(c.estado).toBe('EN_EQUIPO');
    const op = encoladas.at(-1);
    expect(op.tipo).toBe(TIPO_BIOMETRIA);
    expect(op.payload.image_hash).toBe(await sha256Hex(bytes));
    expect(op.payload.consentimiento_hash).toBe(consent.consentimiento_hash);
    expect(op.payload.numero_documento).toBe(cedula);
    expect(op.payload.tipo).toBe('huella');
    expect(await capturas.vigente(cedula, 'huella')).toEqual(jasmine.objectContaining({ id: c.id }));

    await capturas.aplicarRespuesta(c.opId, 'RECHAZADA', 'HUELLA_NO_VALIDA', 'Sin crestas');
    expect((await capturas.porRecapturar(cedula)).map((x) => x.id)).toEqual([c.id]);
    expect(await capturas.vigente(cedula, 'huella')).toBeNull();
    expect(Array.from(await capturas.leerBytes(c))).toEqual([1, 2, 3]);
  });

  it('biometría: solo se recicla confirmada y 24 h después', async () => {
    const casoId = unico();
    const c = await capturas.registrar({ casoId, cedula: casoId, tipo: 'firma', mime: 'image/png', bytes: new Uint8Array([9]) });
    await capturas.reciclar(0);
    expect(await leer<CapturaLocal>(ALMACENES.capturas, c.id)).toBeDefined();
    await capturas.aplicarRespuesta(c.opId, 'APLICADA');
    await capturas.reciclar(24 * 3600_000);
    expect(await leer<CapturaLocal>(ALMACENES.capturas, c.id)).toBeDefined();
    await capturas.reciclar(24 * 3600_000, Date.now() + 25 * 3600_000);
    expect(await leer<CapturaLocal>(ALMACENES.capturas, c.id)).toBeUndefined();
  });

  it('caso local: el dato queda cifrado y la red caída responde la copia', async () => {
    const k = unico();
    await casos.escribir(k, { nombre: 'ANA' });
    const crudo = await leer<any>(ALMACENES.casos, k);
    expect(new TextDecoder().decode(new Uint8Array(crudo.datos.ct))).not.toContain('ANA');
    expect(await firstValueFrom(casos.conRespaldo(k, () => throwError(() => new Error('red'))))).toEqual({ nombre: 'ANA' });
    expect(await firstValueFrom(casos.conRespaldo(k, () => of({ nombre: 'RED' })))).toEqual({ nombre: 'RED' });
    await expectAsync(firstValueFrom(casos.conRespaldo(unico(), () => throwError(() => new Error('red'))))).toBeRejected();
    expect((await claves(ALMACENES.casos)).length).toBeGreaterThan(0);
  });
});
