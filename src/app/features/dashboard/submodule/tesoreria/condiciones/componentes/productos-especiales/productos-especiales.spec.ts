import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { of } from 'rxjs';

import { environment } from '@/environments/environment';
import { ProductosEspecialesComponente, pesosDeTexto } from './productos-especiales';
import { CondicionesEspecialesDialogo } from './condiciones-especiales-dialogo';
import { SimulacionEspecial } from './simulacion-especial';
import {
  borradorDesde, cambiosDelBorrador, clavesEditables, leerBorrador, resumenCondiciones,
} from './condiciones-especiales';

const BASE = `${environment.apiUrl}/gestion_tesoreria/v2/productos-especiales`;

/** Servidor viejo (antes de R4-T4): solo los tres números de siempre. */
const PARAMETROS = { cuotas_maximas: 12, tope: 1500000, dias_minimos: 61 };

/** Servidor con R4-T4 (contrato r4-motor §3). */
const PARAMETROS_NUEVOS = {
  tope_general: 800000, comparar_con: 'PERSONA', multiplo_cupo: 10000,
  tope: 1500000, meses_minimos: 3, dias_minimos: 61, deuda_cero: true, cuotas_maximas: 12,
  observacion_supera: true, solo_uno_supera: true,
  carrito: true, dentro_cuotas_sin_observacion: 2, dentro_cuotas_maximas: 6,
};

const bici = {
  id: 7, nombre: 'Bicicleta todoterreno', categoria: 'Bicicletas', valor_referencia: 850000, descripcion: null,
  activo: true, tiene_imagen: false, imagen_version: 0,
};
const tele = { ...bici, id: 8, nombre: 'Televisor 50', categoria: 'Televisores', valor_referencia: 1100000, activo: false };
const kit = { ...bici, id: 12, nombre: 'Kit spa belleza 20 piezas', categoria: 'Belleza', valor_referencia: 78900 };

const pausa = () => new Promise(r => setTimeout(r, 0));

describe('Productos especiales (pestaña de Condiciones · reunión 20-nov)', () => {
  let fixture: ComponentFixture<ProductosEspecialesComponente>;
  let http: HttpTestingController;

  const raiz = () => fixture.nativeElement as HTMLElement;
  const texto = () => raiz().textContent ?? '';

  async function abrir(listado: object, puedeEditar = true): Promise<void> {
    fixture = TestBed.createComponent(ProductosEspecialesComponente);
    fixture.componentRef.setInput('puedeEditar', puedeEditar);
    fixture.detectChanges();
    http.expectOne(r => r.url === BASE && r.params.get('todos') === 'true').flush(listado);
    await pausa();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProductosEspecialesComponente],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('sin la tabla en el servidor: lo dice y no ofrece nada que guardar', async () => {
    await abrir({ disponible: false, parametros: PARAMETROS, productos: [] });
    expect(texto()).toContain('se activa con la próxima actualización');
    expect(raiz().querySelector('.pe-grilla')).toBeNull();
    expect(texto()).not.toContain('Agregar producto');
    expect(raiz().querySelector('#pe-editar-condiciones')).toBeNull();
  });

  it('servidor viejo: explica la regla de siempre, sin los dos bloques, y muestra los activos', async () => {
    await abrir({ disponible: true, parametros: PARAMETROS, productos: [bici, tele] });
    expect(texto()).toContain('12 cuotas');
    expect(texto()).toContain('61 días o más');
    expect(texto()).toContain('$1.500.000');
    expect(raiz().querySelector('.pe-bloques')).toBeNull();
    expect(raiz().querySelector('.pe-vigentes')?.textContent).toContain('61 días');
    // Ya no hay edición en línea: solo el botón que abre la ventana.
    expect(raiz().querySelector('#pe-cuotas')).toBeNull();
    expect(raiz().querySelector('#pe-editar-condiciones')).not.toBeNull();
    expect(raiz().querySelectorAll('.pe-producto').length).toBe(1);
    expect(texto()).toContain('Bicicleta todoterreno');

    fixture.componentInstance.verInactivos.set(true);
    fixture.detectChanges();
    expect(raiz().querySelectorAll('.pe-producto').length).toBe(2);
  });

  it('R4-T4: resumen en dos bloques con textos sencillos para tesorería', async () => {
    await abrir({ disponible: true, parametros: PARAMETROS_NUEVOS, productos: [bici, kit] });
    const supera = raiz().querySelector('.pe-bloque--supera')?.textContent ?? '';
    const dentro = raiz().querySelector('.pe-bloque--dentro')?.textContent ?? '';
    expect(supera).toContain('Productos que superan el tope');
    expect(supera).toContain('Si el precio redondeado pasa el tope de la persona');
    expect(supera).toContain('Solo ese producto');
    expect(supera).toContain('Más de 3 meses de antigüedad');
    expect(supera).toContain('Deuda en cero');
    expect(supera).toContain('Hasta 12 cuotas');
    expect(supera).toContain('Observación obligatoria');
    expect(supera).toContain('$1.500.000');
    expect(dentro).toContain('Productos dentro del tope');
    expect(dentro).toContain('Varios productos en un mismo bono');
    expect(dentro).toContain('Hasta 2 cuotas sin observación');
    expect(dentro).toContain('De 3 a 6 cuotas con observación obligatoria');
    expect(texto()).toContain('$899.990 → $900.000');
    expect(texto()).not.toContain('exacto en el precio');
    // En la tarjeta: el valor en el bono y, si pasa los 800.000, la marca.
    expect(texto()).toContain('Valor en el bono');
    expect(raiz().querySelectorAll('.pe-marca-tope').length).toBe(1);
  });

  it('«Editar condiciones» abre la ventana emergente con los parámetros y, al guardar, recarga', async () => {
    await abrir({ disponible: true, parametros: PARAMETROS_NUEVOS, productos: [bici] });
    const dialogo = TestBed.inject(MatDialog);
    const vigentes = { ...PARAMETROS_NUEVOS, cuotas_maximas: 10 };
    const abrirVentana = spyOn(dialogo, 'open').and.returnValue({ afterClosed: () => of(vigentes) } as any);

    (raiz().querySelector('#pe-editar-condiciones') as HTMLButtonElement).click();
    expect(abrirVentana).toHaveBeenCalledTimes(1);
    const [componente, config] = abrirVentana.calls.mostRecent().args as [unknown, any];
    expect(componente).toBe(CondicionesEspecialesDialogo);
    expect(config.data.parametros).toEqual(PARAMETROS_NUEVOS);

    http.expectOne(r => r.url === BASE && r.method === 'GET').flush({ disponible: true, parametros: vigentes, productos: [bici] });
    await pausa();
    fixture.detectChanges();
    expect(fixture.componentInstance.aviso()).toContain('guardadas');
    expect(texto()).toContain('Hasta 10 cuotas');
  });

  it('«Probar con un ejemplo» abre la simulación dentro de la pestaña', async () => {
    await abrir({ disponible: true, parametros: PARAMETROS_NUEVOS, productos: [bici] });
    expect(raiz().querySelector('app-tes-pe-simulacion')).toBeNull();
    (raiz().querySelector('#pe-ver-simulacion') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(raiz().querySelector('app-tes-pe-simulacion')).not.toBeNull();
    expect(raiz().querySelector('app-tes-pe-simulacion')?.textContent).toContain('Modo prueba');
  });

  it('sin productos: estado vacío que enseña a cargar el listado', async () => {
    await abrir({ disponible: true, parametros: PARAMETROS, productos: [] });
    expect(texto()).toContain('Todavía no hay productos especiales');
    expect(texto()).toContain('Cargar Excel');
  });

  it('solo lectura: ve el listado y las condiciones, pero no los botones de edición', async () => {
    await abrir({ disponible: true, parametros: PARAMETROS_NUEVOS, productos: [bici] }, false);
    expect(raiz().querySelectorAll('.pe-producto').length).toBe(1);
    expect(raiz().querySelector('.pe-acciones')).toBeNull();
    expect(raiz().querySelector('.pe-bloques')).not.toBeNull();
    expect(raiz().querySelector('#pe-editar-condiciones')).toBeNull();
    expect(texto()).not.toContain('Agregar producto');
  });

  it('crear un producto: valida el nombre, manda los datos limpios y recarga', async () => {
    await abrir({ disponible: true, parametros: PARAMETROS, productos: [] });
    const c = fixture.componentInstance;
    c.nuevo();
    c.escribir('nombre', 'ab');
    await c.guardarBorrador();
    expect(c.errorBorrador()).toContain('al menos 3 letras');

    c.escribir('nombre', 'Lavadora 18 kg');
    c.escribir('valor', '1.250.000');
    const guardado = c.guardarBorrador();
    const req = http.expectOne(r => r.url === BASE && r.method === 'POST');
    expect(req.request.body).toEqual({ nombre: 'Lavadora 18 kg', categoria: null, valor_referencia: 1250000, descripcion: null });
    req.flush({ ...bici, id: 9, nombre: 'Lavadora 18 kg' });
    await pausa();
    http.expectOne(r => r.url === BASE && r.method === 'GET').flush({ disponible: true, parametros: PARAMETROS, productos: [] });
    await guardado;
    expect(c.borrador()).toBeNull();
    expect(c.aviso()).toContain('Lavadora 18 kg');
  });

  it('pesosDeTexto entiende puntos, comas y el signo de pesos', () => {
    expect(pesosDeTexto('1.500.000')).toBe(1500000);
    expect(pesosDeTexto('$ 1,500,000')).toBe(1500000);
    expect(pesosDeTexto('mucho')).toBeNull();
  });
});

describe('Ventana «Editar condiciones» de productos especiales (R4-T4)', () => {
  let fixture: ComponentFixture<CondicionesEspecialesDialogo>;
  let http: HttpTestingController;
  let cerrar: jasmine.Spy;

  const raiz = () => fixture.nativeElement as HTMLElement;
  const texto = () => raiz().textContent ?? '';
  const boton = (id: string) => raiz().querySelector(`#${id}`) as HTMLButtonElement;

  function abrir(parametros: object): CondicionesEspecialesDialogo {
    cerrar = jasmine.createSpy('cerrar');
    TestBed.configureTestingModule({
      imports: [CondicionesEspecialesDialogo],
      providers: [
        provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        { provide: MAT_DIALOG_DATA, useValue: { parametros } },
        { provide: MatDialogRef, useValue: { close: cerrar, disableClose: false } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(CondicionesEspecialesDialogo);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  afterEach(() => http.verify());

  it('muestra todos los parámetros en tres grupos, con unidad, ayuda e interruptores; Guardar apagado sin cambios', () => {
    abrir(PARAMETROS_NUEVOS);
    expect(raiz().querySelectorAll('fieldset.cpe-grupo').length).toBe(3);
    expect(texto()).toContain('Productos que superan el tope');
    expect(texto()).toContain('Productos dentro del tope');
    expect(texto()).toContain('Modo prueba');
    expect((raiz().querySelector('#cpe-tope_general') as HTMLInputElement).value).toBe('800.000');
    // El redondeo lo fija el motor (10.000): se ve, pero no es un campo.
    expect(raiz().querySelector('#cpe-multiplo_cupo')).toBeNull();
    expect(raiz().querySelector('#cpe-redondeo-fijo')?.textContent).toContain('Redondeo: hacia arriba al múltiplo de $10.000 (fijo)');
    expect(raiz().querySelectorAll('input').length).toBe(6);
    expect(raiz().querySelectorAll('[role="switch"]').length).toBe(4);
    expect(boton('cpe-comparar-persona').getAttribute('aria-pressed')).toBe('true');
    // Los días mínimos solo cuentan con los meses en 0.
    expect(raiz().querySelector('#cpe-dias_minimos')).toBeNull();
    expect(boton('cpe-guardar').disabled).toBeTrue();
    expect(texto()).toContain('Así queda');
  });

  it('guardar envía SOLO lo que cambió y cierra con los parámetros vigentes', () => {
    const c = abrir(PARAMETROS_NUEVOS);
    c.escribir('cuotas_maximas', '10');
    c.alternar('carrito');
    c.elegirComparar('GENERAL');
    c.escribir('tope', '1.500.000'); // mismo valor, escrito de nuevo: no es un cambio
    fixture.detectChanges();
    expect(texto()).toContain('3 cambios');
    expect(boton('cpe-guardar').disabled).toBeFalse();

    boton('cpe-guardar').click();
    const req = http.expectOne(r => r.url === `${BASE}/parametros` && r.method === 'PUT');
    expect(req.request.body).toEqual({ comparar_con: 'GENERAL', cuotas_maximas: 10, carrito: false });
    const vigentes = { ...PARAMETROS_NUEVOS, comparar_con: 'GENERAL', cuotas_maximas: 10, carrito: false };
    req.flush(vigentes);
    expect(cerrar).toHaveBeenCalledWith(vigentes);
  });

  it('valida en la ventana: un valor que no vale se marca y no deja guardar', () => {
    const c = abrir(PARAMETROS_NUEVOS);
    c.escribir('dentro_cuotas_maximas', '1');
    fixture.detectChanges();
    expect(texto()).toContain('No puede ser menor que las cuotas sin observación (2).');
    expect(boton('cpe-guardar').disabled).toBeTrue();
    c.guardar();
    http.expectNone(`${BASE}/parametros`);

    c.escribir('dentro_cuotas_maximas', '6');
    c.escribir('meses_minimos', '0');
    fixture.detectChanges();
    expect(raiz().querySelector('#cpe-dias_minimos')).not.toBeNull();
  });

  it('error 400 del servidor: su mensaje queda visible en la ventana y no se cierra', () => {
    const c = abrir(PARAMETROS_NUEVOS);
    c.escribir('tope', '9.000.000');
    c.guardar();
    http.expectOne(`${BASE}/parametros`).flush(
      { ok: false, codigo: 'TOPE_INVALIDO', mensaje: 'El tope va de 0 a 5000000.' },
      { status: 400, statusText: 'Bad Request' },
    );
    fixture.detectChanges();
    expect(raiz().querySelector('#cpe-error')?.textContent).toContain('El tope va de 0 a 5000000.');
    expect(cerrar).not.toHaveBeenCalled();
    expect(c.guardando()).toBeFalse();
  });

  it('servidor viejo: solo cuotas, tope y días; lo dice, y guarda solo eso', () => {
    const c = abrir(PARAMETROS);
    expect(raiz().querySelector('#cpe-servidor-viejo')).not.toBeNull();
    expect(raiz().querySelectorAll('input').length).toBe(3);
    expect(raiz().querySelector('#cpe-dias_minimos')).not.toBeNull();
    expect(raiz().querySelectorAll('[role="switch"]').length).toBe(0);
    expect(texto()).not.toContain('Así queda');

    c.escribir('tope', '1.600.000');
    c.guardar();
    const req = http.expectOne(`${BASE}/parametros`);
    expect(req.request.body).toEqual({ tope: 1600000 });
    req.flush({ ...PARAMETROS, tope: 1600000 });
    expect(cerrar).toHaveBeenCalledWith({ ...PARAMETROS, tope: 1600000 });
  });

  it('Cancelar cierra sin guardar', () => {
    abrir(PARAMETROS_NUEVOS);
    boton('cpe-cancelar').click();
    expect(cerrar).toHaveBeenCalledWith(null);
  });
});

describe('Simulación de ejemplo de productos especiales (R4-T4)', () => {
  let fixture: ComponentFixture<SimulacionEspecial>;
  let http: HttpTestingController;

  const raiz = () => fixture.nativeElement as HTMLElement;
  const texto = () => raiz().textContent ?? '';

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SimulacionEspecial],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SimulacionEspecial);
    fixture.componentRef.setInput('productos', [bici, tele, kit]);
    fixture.componentRef.setInput('parametros', PARAMETROS_NUEVOS);
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  it('arma el ejemplo (del listado y precio libre), llama a simular y muestra qué pasa', () => {
    const c = fixture.componentInstance;
    expect(c.topePersona()).toBe('800.000');
    // Solo se ofrecen los activos con precio.
    expect(c.ofrecidos().map(p => p.id)).toEqual([7, 12]);
    expect(raiz().querySelector<HTMLButtonElement>('#sim-simular')!.disabled).toBeTrue();

    c.escribir('topePersona', '400.000');
    c.elegido.set('7');
    c.agregarDelListado();
    c.nombreLibre.set('Bicicleta');
    c.precioLibre.set('899.990');
    c.agregarLibre();
    fixture.detectChanges();
    expect(texto()).toContain('$899.990 → $900.000');

    raiz().querySelector<HTMLButtonElement>('#sim-simular')!.click();
    const req = http.expectOne(r => r.url === `${BASE}/simular` && r.method === 'POST');
    expect(req.request.body).toEqual({
      tope_persona: 400000, deuda: 0, pendientes: 0, meses: 4, cuotas: 2,
      lineas: [{ id: 7, cantidad: 1 }, { nombre: 'Bicicleta', precio: 899990, cantidad: 1 }],
    });
    req.flush({
      lineas: [
        { id: 7, nombre: 'Bicicleta todoterreno', precio: 850000, precio_redondeado: 850000, cantidad: 1, valor: 850000, supera_tope: true },
        { nombre: 'Bicicleta', precio: 899990, precio_redondeado: 900000, cantidad: 1, valor: 900000, supera_tope: true },
      ],
      total: 1750000, supera_tope: true, tope_referencia: 400000, cupo: 0, cuotas_maximas: 12, cuotas_sin_observacion: 0,
      observacion_obligatoria: true, permitido: false,
      motivos: ['Un producto que supera el tope se lleva solo: nada más con él.'],
      explicacion: ['La bicicleta ($900.000) supera el tope de la persona ($400.000).'],
    });
    fixture.detectChanges();
    const resultado = raiz().querySelector('#sim-resultado')?.textContent ?? '';
    expect(resultado).toContain('No se permite');
    expect(resultado).toContain('Supera el tope');
    expect(resultado).toContain('hasta 12 cuotas');
    expect(resultado).toContain('Observación obligatoria');
    expect(resultado).toContain('se lleva solo');
    expect(resultado).toContain('supera el tope de la persona');

    // Cambiar el ejemplo borra el resultado viejo.
    c.escribir('meses', '5');
    fixture.detectChanges();
    expect(raiz().querySelector('#sim-resultado')).toBeNull();
  });

  it('servidor sin «simular» (404/405): dice que se activa con la próxima actualización, sin romper', () => {
    const c = fixture.componentInstance;
    c.precioLibre.set('78.900');
    c.agregarLibre();
    c.simular();
    http.expectOne(`${BASE}/simular`).flush(null, { status: 405, statusText: 'Method Not Allowed' });
    fixture.detectChanges();
    expect(raiz().querySelector('#sim-sin-servicio')?.textContent).toContain('se activa con la próxima actualización del servidor');
    expect(c.error()).toBeNull();
    expect(c.simulando()).toBeFalse();

    c.simular();
    http.expectOne(`${BASE}/simular`).flush(null, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    expect(raiz().querySelector('#sim-sin-servicio')).not.toBeNull();
  });

  it('otro error del servidor: lo muestra con su mensaje', () => {
    const c = fixture.componentInstance;
    c.precioLibre.set('78.900');
    c.agregarLibre();
    c.simular();
    http.expectOne(`${BASE}/simular`).flush({ ok: false, codigo: 'X', error: 'Meses inválidos.' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    expect(raiz().querySelector('#sim-error')?.textContent).toContain('Meses inválidos.');
  });
});

/** Contraste WCAG entre dos colores `rgb(…)`/`rgba(…)` ya calculados por el navegador. */
function contraste(a: string, b: string): number {
  const canal = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  const lum = (t: string) => {
    const [r, g, bl] = (t.match(/[\d.]+/g) ?? ['0', '0', '0']).map(Number);
    return 0.2126 * canal(r) + 0.7152 * canal(g) + 0.0722 * canal(bl);
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

/** El fondo que de verdad se ve detrás del elemento: mezcla los fondos translúcidos (rgba) hasta uno opaco. */
function fondoDe(el: Element | null): string {
  const capas: number[][] = [];
  for (let e = el; e; e = e.parentElement) {
    const [r, g, b, a = 1] = (getComputedStyle(e).backgroundColor.match(/[\d.]+/g) ?? []).map(Number);
    if (r === undefined || a === 0) continue;
    capas.push([r, g, b, a]);
    if (a >= 1) break;
  }
  let [r, g, b] = capas.length && capas[capas.length - 1][3] >= 1 ? capas.pop()! : [255, 255, 255];
  for (const [cr, cg, cb, ca] of capas.reverse()) {
    r = cr * ca + r * (1 - ca); g = cg * ca + g * (1 - ca); b = cb * ca + b * (1 - ca);
  }
  return `rgb(${r}, ${g}, ${b})`;
}

/** Ningún descendiente se sale por la derecha del contenedor. */
function desbordes(contenedor: HTMLElement): string[] {
  const borde = contenedor.getBoundingClientRect().right + 1;
  return Array.from(contenedor.querySelectorAll<HTMLElement>('*'))
    .filter(e => e.getClientRects().length && e.getBoundingClientRect().right > borde)
    .map(e => `${e.tagName.toLowerCase()}.${e.className}`);
}

describe('Productos especiales a 390 px y en modo oscuro (R4-T4)', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProductosEspecialesComponente, CondicionesEspecialesDialogo],
      providers: [
        provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(),
        { provide: MAT_DIALOG_DATA, useValue: { parametros: PARAMETROS_NUEVOS } },
        { provide: MatDialogRef, useValue: { close: () => undefined, disableClose: false } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    http.verify();
  });

  async function pestanaAngosta(): Promise<HTMLElement> {
    const f = TestBed.createComponent(ProductosEspecialesComponente);
    const el = f.nativeElement as HTMLElement;
    el.style.display = 'block';
    el.style.width = '390px';
    f.componentRef.setInput('puedeEditar', true);
    f.detectChanges();
    http.expectOne(r => r.url === BASE).flush({ disponible: true, parametros: PARAMETROS_NUEVOS, productos: [bici, kit] });
    await pausa();
    f.componentInstance.verSimulacion.set(true);
    f.detectChanges();
    return el;
  }

  for (const tema of ['claro', 'oscuro']) {
    it(`pestaña (${tema}): nada se sale a 390 px y los textos de los bloques se leen`, async () => {
      if (tema === 'oscuro') document.documentElement.setAttribute('data-theme', 'dark');
      const el = await pestanaAngosta();
      expect(desbordes(el)).toEqual([]);
      for (const sel of ['.pe-bloque li', '.pe-bloque--supera h4', '.pe-bloque--dentro h4', '.pe-referencia', '.pe-redondeo',
        '.pe-grupo-titulo span', '.sim .tsr-campo .ayuda', '.sim-con-unidad span']) {
        const t = el.querySelector(sel)!;
        expect(contraste(getComputedStyle(t).color, fondoDe(t))).withContext(`${tema} ${sel}`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`ventana (${tema}): nada se sale a 374 px (96vw de 390) y las ayudas se leen`, () => {
      if (tema === 'oscuro') document.documentElement.setAttribute('data-theme', 'dark');
      const f = TestBed.createComponent(CondicionesEspecialesDialogo);
      const el = f.nativeElement as HTMLElement;
      el.style.display = 'block';
      el.style.width = '374px';
      // Fuera de MatDialog no hay panel: se le pone el fondo del panel del tema.
      el.style.background = 'var(--mat-sys-surface, var(--surface))';
      f.detectChanges();
      expect(desbordes(el)).toEqual([]);
      for (const sel of ['.cpe-campo .ayuda', '.cpe-unidad', '.cpe-grupo legend', '.cpe-interruptor-etiqueta', '.cpe-vista p',
        '.cpe-fijo', '.cpe-fijo-ayuda', '.cpe-cuantos']) {
        const t = el.querySelector(sel)!;
        expect(contraste(getComputedStyle(t).color, fondoDe(t))).withContext(`${tema} ${sel}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});

describe('Condiciones de productos especiales en palabras (funciones puras)', () => {
  it('con el tope general y sin carrito cambia las frases', () => {
    const r = resumenCondiciones({
      ...PARAMETROS_NUEVOS, comparar_con: 'GENERAL', carrito: false, meses_minimos: 0, deuda_cero: false,
      observacion_supera: false, solo_uno_supera: false,
    } as any);
    expect(r.referencia).toContain('tope general de $800.000');
    expect(r.supera).toContain('61 días o más trabajados.');
    expect(r.supera).toContain('Puede tener deuda (no se exige deuda en cero).');
    expect(r.supera).toContain('Sin observación obligatoria.');
    expect(r.dentro[0]).toContain('Un producto por bono');
    expect(r.superaFrase).toContain('Si el precio redondeado pasa el tope general ($800.000)');
  });

  it('el múltiplo de redondeo no es editable: nunca entra en lo que se envía', () => {
    const inicial = borradorDesde({ ...PARAMETROS_NUEVOS, multiplo_cupo: 5000 } as any);
    const claves = clavesEditables(inicial, true);
    expect(claves).not.toContain('multiplo_cupo' as any);
    expect(claves).toContain('tope_general');
    expect('multiplo_cupo' in inicial).toBeFalse();
    expect(cambiosDelBorrador(inicial, { ...inicial, tope: '1.400.000' }, claves)).toEqual({ tope: 1400000 });
    // La frase del redondeo sigue usando el valor del servidor.
    expect(resumenCondiciones({ ...PARAMETROS_NUEVOS } as any).redondeo).toContain('$10.000');
  });

  it('servidor viejo: solo las tres claves de siempre son editables y entran al cambio', () => {
    const inicial = borradorDesde(PARAMETROS as any);
    const claves = clavesEditables(inicial, false);
    expect(claves).toEqual(['tope', 'dias_minimos', 'cuotas_maximas']);
    const cambiado = { ...inicial, carrito: false, cuotas_maximas: '8' };
    expect(cambiosDelBorrador(inicial, cambiado, claves)).toEqual({ cuotas_maximas: 8 });
    expect(leerBorrador({ ...inicial, cuotas_maximas: '30' }, claves).errores.cuotas_maximas).toContain('2 a 24');
  });
});
