import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '@/environments/environment';
import { DeudaDesprendibleTes } from './deuda-desprendible';

const URL = (c: string) => `${environment.apiUrl}/gestion_tesoreria/v2/saldos/desprendibles/${c}/deuda`;

/** Respuesta de T-A7 (24-nov): la de un servidor anterior a R4-T1. */
const respuestaVieja = () => ({
  cedula: '1073696639', modo_prueba: true, estado: 'LEIDO', mensaje: null, en_tesoreria: true,
  escritorio: { numero_documento: '1073696639', activo: true, columnas: {}, deuda_total: 922700 },
  desprendible: { concepto: 'Nom. 01 al 15 de noviembre de 2026', fecha_subida: '2026-11-14', enlace: null, saldo_total_final: 40400 },
  corte: '2026-11-14T05:00:00Z', corte_texto: '14/11/2026',
  bonos_posteriores: [{ id: 1, codigo_autorizacion: 'MER-261120-0001', codigo_ejecucion: 'MER-261120-0001-EJ', origen: 'MOSTRADOR',
    tipo: 'MERCADO', valor_ejecutado: 422700, ejecutado_en: '2026-11-20T15:00:00Z' }],
  total_bonos_posteriores: 422700, deuda: 463100, diferencia_con_escritorio: 459600,
  explicacion: ['El escritorio suma $922.700: su columna «saldos» dice $500.000 y el desprendible $40.400.'],
});

/** Con las claves de R4-T1 (contrato §1b). */
const respuestaNueva = (cambios: Record<string, unknown> = {}) => ({
  ...respuestaVieja(),
  fuente: 'DESPRENDIBLE', respaldo_escritorio: false, motivo_respaldo: null,
  desprendible: { concepto: 'Nom. 01 al 15 de noviembre de 2026', periodo: '1–15 nov 2026', generado_texto: '13/11/2026',
    fecha_subida: '2026-11-14', corte_origen: 'GENERACION', saldo_total_final: 40400, enlace: null },
  corte_texto: '13/11/2026 16:46',
  posteriores: [{ id: 101397, fecha: '2026-11-20T15:00:00Z', fecha_texto: '20/11/2026', codigo: 'MER-261120-0001',
    tipo: 'MERCADO', origen: 'WEB', valor: 422700 }],
  total_posteriores: 422700, deuda_liquidacion_anterior: null, deuda_escritorio: 922700,
  resumen: 'Saldo del desprendible 1–15 nov 2026 (generado 13/11): $40.400 + sacado después: $422.700 = deuda $463.100',
  tope: 800000, cupo: 336900, comprometido_pendiente: 0,
  ...cambios,
});

describe('DeudaDesprendibleTes (deuda según el último desprendible)', () => {
  let fixture: ComponentFixture<DeudaDesprendibleTes>;
  let http: HttpTestingController;

  const texto = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const crear = (entradas: Record<string, unknown>) => {
    fixture = TestBed.createComponent(DeudaDesprendibleTes);
    for (const [clave, valor] of Object.entries(entradas)) fixture.componentRef.setInput(clave, valor);
    fixture.detectChanges();
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DeudaDesprendibleTes],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  it('servidor anterior: dice que el cupo sigue saliendo del escritorio y lista los bonos de T-A7', () => {
    crear({ cedula: '1073696639' });
    http.expectOne(URL('1073696639')).flush(respuestaVieja());
    fixture.detectChanges();
    const t = texto();
    expect(t).toContain('el cupo sigue saliendo del escritorio');
    expect(t).toContain('Deuda según el desprendible');
    expect(t).toContain('$ 463.100');
    expect(t).toContain('subido el 14/11/2026');
    expect(t).toContain('MER-261120-0001-EJ');
    expect(t).toContain('$ 922.700');
  });

  it('R4-T1: con fuente DESPRENDIBLE dice que ESTA deuda calcula el cupo, con fecha de generación, periodo y cupo', () => {
    crear({ cedula: '1073696639' });
    http.expectOne(URL('1073696639')).flush(respuestaNueva());
    fixture.detectChanges();
    const t = texto();
    expect(t).not.toContain('el cupo sigue saliendo del escritorio');
    expect(t).toContain('esta es la deuda con la que se calcula el cupo');
    expect(t).toContain('Deuda con la que se calcula el cupo');
    expect(t).toContain('periodo 1–15 nov 2026');
    expect(t).toContain('generado el 13/11/2026');
    expect(t).toContain('→ cupo $ 336.900');
    expect(t).toContain('Tope $ 800.000 − deuda $ 463.100');
    expect(t).toContain('20/11/2026');
    expect(t).toContain('Web');
  });

  it('R4-T1: si el PDF no trae fecha de generación lo dice; con respaldo del escritorio avisa el motivo', () => {
    crear({ cedula: '1073696639' });
    http.expectOne(URL('1073696639')).flush(respuestaNueva({
      desprendible: { concepto: 'Nom. 01 al 15 de noviembre de 2026', periodo: '1–15 nov 2026', generado_texto: null,
        fecha_subida: '2026-11-14', corte_origen: 'SUBIDA', saldo_total_final: 40400, enlace: null },
      respaldo_escritorio: true, motivo_respaldo: 'el PDF no se pudo leer.', fuente: 'ESCRITORIO',
    }));
    fixture.detectChanges();
    const t = texto();
    expect(t).toContain('subido el 14/11/2026 (el PDF no trae fecha de generación: se usó la de cargue)');
    expect(t).toContain('Se usó el saldo del escritorio porque el PDF no se pudo leer.');
    expect(t).toContain('Deuda según el desprendible');
  });

  it('plegada: no consulta hasta abrirla', () => {
    crear({ cedula: '1073696639', plegada: true });
    http.expectNone(URL('1073696639'));
    expect(texto()).toContain('Detalle de la deuda según el último desprendible');

    const detalle = (fixture.nativeElement as HTMLElement).querySelector('details') as HTMLDetailsElement;
    detalle.open = true;
    detalle.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
    http.expectOne(URL('1073696639')).flush(respuestaNueva());
    fixture.detectChanges();
    expect(texto()).toContain('$ 463.100');
  });
});
