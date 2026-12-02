import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';

import { MesaComponent } from './mesa.component';
import type { ArchivoMesa, LoteDetalle, PiezaMesa } from './mesa.service';

const pieza = (id: number, desde: number, hasta: number, x: Partial<PiezaMesa> = {}): PiezaMesa => ({
  id, archivoId: 10, desde, hasta, motivoCorte: null, propTypeId: 1, propTipo: 'ARL', propConfianza: 0.9, propMotivo: 'Se parece a sus documentos de referencia', propOtros: [{ typeId: 2, tipo: 'EPS', confianza: 0.3 }],
  propCedula: '111111', propFuente: 'texto', propCerteza: 0.92, propCandidatos: [], typeId: 1, tipo: 'ARL', cedula: '111111', nombrePersona: 'Persona Uno', anio: null, contrato: null,
  estado: 'PROPUESTA', origen: 'analisis', confirmadaPor: null, confirmadaEn: null, documentId: null, vigente: null, nombreFinal: null, errorPublicar: null, ...x,
});
const archivo = (piezas: PiezaMesa[]): ArchivoMesa => ({
  id: 10, nombre: 'paquete-con-un-nombre-muy-largo-que-no-debe-romper-la-pantalla-en-un-telefono-pequeno.pdf', rutaOrigen: null, tamano: 100, paginas: 3, estado: 'LISTO', hojasTotal: 3, hojasHechas: 3, hojasConTexto: 3,
  hojasIa: 0, hojasSinLeer: 0, degradado: false, aviso: null, error: null, intentos: 1, piezas, fuentes: {},
});
const lote = (a: ArchivoMesa[]): LoteDetalle => ({
  lote: { id: 5, nombre: 'Lote', cedulaDefecto: null, estado: 'ABIERTO', creadoPor: 'x', actualizadoEn: '', archivos: 1, enCola: 0, piezas: 2, porRevisar: 2, confirmadas: 0, publicadas: 0 },
  archivos: a, iaDisponible: true, umbralPropuesta: 0.6, umbralAlta: 0.85,
});

describe('MesaComponent', () => {
  let f: ComponentFixture<MesaComponent>;
  let http: HttpTestingController;

  function abrir(d: LoteDetalle): void {
    http.expectOne(r => r.url.endsWith('/area/mesa/lotes')).flush([d.lote]);
    http.expectOne(r => r.url.endsWith('/area/mesa/lotes/5')).flush(d);
    f.detectChanges();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MesaComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    f = TestBed.createComponent(MesaComponent);
    f.detectChanges();
    http.match(r => r.url.includes('/area/arbol')).forEach(r => r.flush({ tipos: [], piezasSinClasificar: 0 }));
  });

  it('agrupa por persona y muestra lo propuesto con su confianza y por qué', () => {
    abrir(lote([archivo([pieza(1, 1, 2), pieza(2, 3, 3, { cedula: null, nombrePersona: null, propCedula: null, propCandidatos: [{ cedula: '222222', nombre: null, hojas: 1, enArchivo: false, conocido: false }] })])]));
    const t: string = f.nativeElement.textContent;
    expect(t).toContain('Sin persona: por revisar');
    expect(t).toContain('Persona Uno');
    expect(f.componentInstance.pieza()?.id).toBe(2);
    expect(t).toContain('no está en contratación');
    f.componentInstance.moverPieza(1);
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Se parece a sus documentos de referencia');
    expect(f.nativeElement.textContent).toContain('90 %');
  });

  it('Enter confirma por PATCH y C parte por PUT', () => {
    abrir(lote([archivo([pieza(1, 1, 3)])]));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    const r = http.expectOne(x => x.url.endsWith('/area/mesa/piezas/1'));
    expect(r.request.method).toBe('PATCH');
    expect(r.request.body).toEqual({ confirmada: true });
    r.flush(pieza(1, 1, 3, { estado: 'CONFIRMADA' }));
    f.componentInstance.irAHoja(2);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c' }));
    const p = http.expectOne(x => x.url.endsWith('/area/mesa/archivos/10/piezas'));
    expect(p.request.method).toBe('PUT');
    expect(p.request.body.piezas.length).toBe(2);
  });

  it('sin tipo no confirma: lleva al campo y no llama al servidor', () => {
    abrir(lote([archivo([pieza(1, 1, 3, { typeId: null, tipo: null })])]));
    f.componentInstance.confirmar();
    http.expectNone(x => x.url.includes('/area/mesa/piezas/'));
    expect(f.componentInstance.aviso()).toContain('el tipo');
  });

  it('un lote vacío ofrece soltar archivos y el botón de escáner', () => {
    abrir(lote([]));
    expect(f.nativeElement.textContent).toContain('Arrastra varios PDF');
    expect(f.nativeElement.textContent).toContain('Escanear');
  });

  it('no desborda a lo ancho en un teléfono (360 px)', () => {
    const c = document.createElement('div');
    c.style.width = '360px';
    document.body.appendChild(c);
    c.appendChild(f.nativeElement);
    abrir(lote([archivo([pieza(1, 1, 2), pieza(2, 3, 3)])]));
    const el: HTMLElement = f.nativeElement.querySelector('.mi');
    expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth + 1);
    c.remove();
  });
});
