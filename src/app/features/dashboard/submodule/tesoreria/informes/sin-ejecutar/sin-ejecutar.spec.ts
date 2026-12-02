import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideEchartsCore } from 'ngx-echarts';

import { environment } from '@/environments/environment';
import { opcionesDeFiltro } from '../../compartido/pruebas/datos-de-prueba';
import type { InformeSinEjecutar } from '../../compartido/servicios/informes-api';
import { TarjetaGrafica } from '../componentes/tarjeta-grafica/tarjeta-grafica';
import { SinEjecutarTesoreria } from './sin-ejecutar';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/informes/sin-ejecutar`;

function informe(cambios: Partial<InformeSinEjecutar> = {}): InformeSinEjecutar {
  return {
    plazo_dias: 5, vencimiento_activo: true, generado_en: '2026-11-12T22:00:00Z',
    resumen: { cantidad: 3, monto: 450000, vigentes: { cantidad: 2, monto: 250000 }, vencidas: { cantidad: 1, monto: 200000 },
      autorizadores: 2, sedes: 2, personas: 3, mas_antigua_dias: 9 },
    por_autorizador: [
      { autorizado_por: 'CAJERA SOACHA', cantidad: 2, monto: 300000, vigentes: 1, monto_vigentes: 100000, vencidas: 1, monto_vencidas: 200000, mas_antigua_dias: 9 },
      { autorizado_por: 'CAJERA SUBA', cantidad: 1, monto: 150000, vigentes: 1, monto_vigentes: 150000, vencidas: 0, monto_vencidas: 0, mas_antigua_dias: 2 },
    ],
    por_sede: [
      { sede: 'SOACHA', cantidad: 2, monto: 300000, vencidas: 1, monto_vencidas: 200000 },
      { sede: 'SUBA', cantidad: 1, monto: 150000, vencidas: 0, monto_vencidas: 0 },
    ],
    por_antiguedad: [
      { tramo: 'DENTRO_PLAZO', etiqueta: 'Dentro del plazo', cantidad: 2, monto: 250000 },
      { tramo: 'VENCIDA_HASTA_30', etiqueta: 'Vencidas (hasta 30 días)', cantidad: 1, monto: 200000 },
    ],
    items: [
      { id: 1, codigo_autorizacion: 'MER-261103-0001', numero_documento: '1099999001', nombre: 'ANA PEREZ', autorizado_en: '2026-11-03T15:00:00Z',
        autorizado_por: 'CAJERA SOACHA', sede: 'SOACHA', tipo_operacion: 'MERCADO', monto: 200000, cuotas: 2, dias: 9, dias_para_vencer: -4, vencida: true, observacion: null },
      { id: 2, codigo_autorizacion: 'MER-261111-0002', numero_documento: '1099999002', nombre: 'LUIS ROJAS', autorizado_en: '2026-11-11T15:00:00Z',
        autorizado_por: 'CAJERA SUBA', sede: 'SUBA', tipo_operacion: 'MERCADO', monto: 150000, cuotas: 2, dias: 1, dias_para_vencer: 4, vencida: false, observacion: null },
    ],
    total: 3, pagina: 0, por_pagina: 50,
    ...cambios,
  };
}

describe('SinEjecutarTesoreria (bonos autorizados sin marcar como ejecutados)', () => {
  let fixture: ComponentFixture<SinEjecutarTesoreria>;
  let vista: SinEjecutarTesoreria;
  let http: HttpTestingController;

  const raiz = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const texto = (): string => (raiz().textContent ?? '').replace(/\s+/g, ' ');
  const peticion = (): TestRequest => http.expectOne(r => r.url === BASE);

  const abrir = (plazo: 'VENCIDAS' | null = null) => {
    fixture = TestBed.createComponent(SinEjecutarTesoreria);
    vista = fixture.componentInstance;
    fixture.componentRef.setInput('plazoInicial', plazo);
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/historial/filtros')).flush(opcionesDeFiltro());
  };

  beforeEach(async () => {
    const lienzo = { setOption: () => undefined, resize: () => undefined, dispose: () => undefined, isDisposed: () => false, on: () => undefined, off: () => undefined };
    TestBed.configureTestingModule({
      imports: [SinEjecutarTesoreria],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([])],
    });
    TestBed.overrideComponent(TarjetaGrafica, { set: { providers: [provideEchartsCore({ echarts: { init: () => lienzo } as any })] } });
    await TestBed.compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture?.destroy();
  });

  it('abre con todos los bonos sin ejecutar, el más viejo primero, y pinta plazo, cifras, gráficas y detalle', () => {
    abrir();
    const req = peticion();
    expect(req.request.params.get('orden')).toBe('dias,desc');
    expect(req.request.params.has('plazo')).toBeFalse();
    expect(req.request.params.get('pagina')).toBe('0');
    req.flush(informe());
    fixture.detectChanges();
    const t = texto();
    expect(t).toContain('vence a los 5 días');
    expect(t).toContain('Cambiar el plazo');
    expect(t).toContain('$ 450.000');
    expect(t).toContain('Vencidas');
    expect(t).toContain('1 bono que ya no resta cupo');   // servidor anterior con el vencimiento encendido
    expect(t).toContain('Por cajera (quien autorizó)');
    expect(t).toContain('Dentro del plazo');
    expect(vista.porCajera().claves).toEqual(['CAJERA SOACHA', 'CAJERA SUBA']);
    expect(vista.textoPlazo(informe().items[0])).toBe('Vencida');
    expect(vista.textoPlazo(informe().items[1])).toBe('Vence en 4 días');
  });

  it('desde la alerta de Inicio abre solo las vencidas; los filtros viajan al servidor', () => {
    abrir('VENCIDAS');
    expect(peticion().request.params.get('plazo')).toBe('VENCIDAS');

    vista.filtrarCajera({ clave: 'CAJERA SOACHA', nombre: 'CAJERA SOACHA' });
    const r2 = peticion();
    expect(r2.request.params.get('autorizado_por')).toBe('CAJERA SOACHA');
    expect(r2.request.params.get('plazo')).toBe('VENCIDAS');
    r2.flush(informe());

    vista.ponerDocumento('1.099.999.001');
    expect(peticion().request.params.get('documento')).toBe('1099999001');

    vista.limpiar();
    const r4 = peticion();
    expect(r4.request.params.keys().sort()).toEqual(['orden', 'pagina', 'por_pagina']);
    r4.flush(informe());
  });

  it('sin permiso (403) lo explica sin tabla vacía engañosa', () => {
    abrir();
    peticion().flush({ ok: false }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(texto()).toContain('Este informe es para quien administra tesorería');
    expect(vista.sinPermiso()).toBeTrue();
  });

  it('el vencimiento apagado se dice claro', () => {
    abrir();
    peticion().flush(informe({ vencimiento_activo: false }));
    fixture.detectChanges();
    expect(texto()).toContain('el vencimiento está apagado');
  });

  it('servidor anterior con el vencimiento apagado: sus «vencidas» van como fuera de plazo, nunca en rojo', () => {
    abrir();
    peticion().flush(informe({ vencimiento_activo: false }));
    fixture.detectChanges();
    const cifra = (c: string) => raiz().querySelector(`[data-cifra="${c}"]`) as HTMLElement;
    expect(cifra('fuera-de-plazo').textContent).toContain('$ 200.000');
    expect(cifra('fuera-de-plazo').textContent).toContain('1 bono de más de 5 días que no vence');
    expect(cifra('vencidas').textContent).toContain('$ 0');
    expect(cifra('vencidas').classList).not.toContain('mala');
    expect(vista.textoPlazo(informe().items[0])).toBe('No vence');
    expect(vista.claseFila(informe().items[0])).toBe('');
  });

  it('L-T-F11corte: vigentes + fuera de plazo + vencidas suman el total; «No vence» y el corte del servidor', () => {
    abrir();
    peticion().flush(informe({
      vencimiento_activo: true, vencen_desde: '2026-11-14T13:00:00Z',
      resumen: { cantidad: 3548, monto: 625500000, vigentes: { cantidad: 27, monto: 5800000 }, vencidas: { cantidad: 21, monto: 4200000 },
        fuera_de_plazo: { cantidad: 3521, monto: 619700000 }, autorizadores: 40, sedes: 12, personas: 3000, mas_antigua_dias: 924 },
      por_autorizador: [
        { autorizado_por: 'CAJERA SOACHA', cantidad: 3000, monto: 500000000, vigentes: 10, monto_vigentes: 1000000, vencidas: 0, monto_vencidas: 0,
          fuera_de_plazo: 2990, monto_fuera_de_plazo: 499000000, mas_antigua_dias: 924 },
        { autorizado_por: 'CAJERA SUBA', cantidad: 548, monto: 125500000, vigentes: 17, monto_vigentes: 4800000, vencidas: 21, monto_vencidas: 4200000,
          fuera_de_plazo: 531, monto_fuera_de_plazo: 120700000, mas_antigua_dias: 60 },
      ],
      items: [
        { ...informe().items[0], vencida: false, puede_vencer: false, dias_para_vencer: null, dias: 400 },
        { ...informe().items[1], vencida: false, puede_vencer: true, dias_para_vencer: 1, dias: 4 },
        { ...informe().items[0], id: 3, vencida: true, puede_vencer: true, dias_para_vencer: 0, dias: 7 },
      ],
    }));
    fixture.detectChanges();
    const cifra = (c: string) => (raiz().querySelector(`[data-cifra="${c}"]`) as HTMLElement).textContent!.replace(/\s+/g, ' ');
    expect(cifra('vigentes')).toContain('27 bonos dentro del plazo');
    expect(cifra('fuera-de-plazo')).toContain('$ 615.500.000');            // 619,7 M − 4,2 M de las vencidas
    expect(cifra('fuera-de-plazo')).toContain('3.500 bonos de más de 5 días que no vencen');
    expect(cifra('vencidas')).toContain('$ 4.200.000');
    expect(cifra('vencidas')).toContain('21 bonos que ya no restan cupo');
    expect(texto()).toContain('Vencen solo los autorizados desde el');
    // La gráfica: tres partes por cajera, primero quien deja vencer (SUBA) y después quien deja pasar el plazo.
    expect(vista.porCajera().claves).toEqual(['CAJERA SUBA', 'CAJERA SOACHA']);
    expect(vista.porCajera().tabla.filas[1]).toEqual(['CAJERA SOACHA', '10', '2.990', '0', '$ 500.000.000', '$ 499.000.000']);
    const [vig, fuera, venc] = vista.informe()!.items;
    expect(vista.textoPlazo(vig)).toBe('No vence');
    expect(vista.textoPlazo(fuera)).toBe('Vence mañana');
    expect(vista.textoPlazo(venc)).toBe('Vencida');
    expect(vista.claseFila(venc)).toBe('te-fila--alerta');
  });

  it('el Excel usa los filtros de lo que está en pantalla', async () => {
    abrir('VENCIDAS');
    peticion().flush(informe());
    const guardar = spyOn(vista, 'guardarArchivo');
    const descarga = vista.descargarExcel();
    const req = http.expectOne(r => r.url === `${BASE}/excel`);
    expect(req.request.params.get('plazo')).toBe('VENCIDAS');
    expect(req.request.responseType).toBe('blob');
    const libro = new Blob(['PK-no-xlsx']);
    req.flush(libro);
    await descarga;
    expect(guardar).toHaveBeenCalledTimes(1);
    expect(guardar.calls.mostRecent().args[0]).toBe(libro);
    expect(guardar.calls.mostRecent().args[1]).toMatch(/^bonos_sin_ejecutar_\d{8}-\d{4}\.xlsx$/);
  });
});
