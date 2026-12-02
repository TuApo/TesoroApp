import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';

import { HttpTestingController } from '@angular/common/http/testing';
import { PantallaSala, deletrear } from './pantalla-sala';
import { TurnosApiBase } from '@/app/core/turnos-api-base/turnos-api-base.service';
import { guardarCodigoAsignado, guardarFoto, leerFoto } from '@/app/core/turnos-api-base/cache-reproductor';

describe('PantallaSala', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [PantallaSala], providers: [provideHttpClient(), provideHttpClientTesting()] });
  });

  it('deletrea el código para que la voz lo lea bien', () => {
    expect(deletrear('A-014')).toBe('A, 14');
    expect(deletrear('AB-7')).toBe('A B, 7');
    expect(deletrear('sin-numero')).toBe('sin-numero');
  });

  it('el perifoneo respeta días y horario', () => {
    const f = TestBed.createComponent(PantallaSala);
    f.componentRef.setInput('codigo', 'X');
    const c = f.componentInstance as unknown as { enHorario: (p: { horario_json: string | null }) => boolean };
    const hoy = new Date();
    const dia = hoy.getDay() === 0 ? 7 : hoy.getDay();
    const otro = dia === 1 ? 2 : 1;
    expect(c.enHorario({ horario_json: null })).toBeTrue();
    expect(c.enHorario({ horario_json: JSON.stringify({ dias: [dia], desde: '00:00', hasta: '23:59' }) })).toBeTrue();
    expect(c.enHorario({ horario_json: JSON.stringify({ dias: [otro], desde: '00:00', hasta: '23:59' }) })).toBeFalse();
    expect(c.enHorario({ horario_json: JSON.stringify({ dias: [dia], desde: '23:58', hasta: '23:59' }) })).toBe(hoy.getHours() === 23 && hoy.getMinutes() >= 58);
    expect(c.enHorario({ horario_json: '{no es json' })).toBeTrue();
  });

  it('arranca sin diseño y arma los datos del renderizador desde la cola', () => {
    const f = TestBed.createComponent(PantallaSala);
    f.componentRef.setInput('codigo', 'X');
    const c = f.componentInstance;
    expect(c.conDiseno()).toBeFalse();
    expect(c.datosVista().en_espera).toEqual([]);
    expect(c.urlCama({ cama_media_id: 'c1' } as never)).toContain('/api/v1/public/turnos/media/c1/archivo');
    expect(c.urlCama({ cama_media_id: null } as never)).toBeNull();
  });

  describe('reproductor sin internet', () => {
    const yt = { id: 'y', tipo: 'YOUTUBE', titulo: 'Tubo', url: 'https://youtu.be/abcdefgh', duracion_seg: 10 };
    const img = { id: 'i', tipo: 'IMAGEN', titulo: 'Propia', url: '/api/v1/public/turnos/media/i/archivo', duracion_seg: 10 };

    beforeEach(() => guardarCodigoAsignado(null));

    function comoIsla(): void {
      const b = TestBed.inject(TurnosApiBase);
      b.nodoUrl.set('http://10.0.0.5:8787');
      b.info.set({ nodo_id: 'n', oficina_id: 'o', oficina_nombre: 'O', modo: 'ISLA', version: '1', ip_lan: '10.0.0.5', puerto: 8787 });
      b.alcanzable.set(true);
    }

    it('salta YouTube sin internet y reporta el faltante en el latido', () => {
      const f = TestBed.createComponent(PantallaSala);
      f.componentRef.setInput('codigo', 'X');
      const c = f.componentInstance;
      c.piezas.set([yt, img] as never);
      expect(c.piezasVisibles().map(p => p.id)).toEqual(['y', 'i']);
      comoIsla();
      expect(c.piezasVisibles().map(p => p.id)).toEqual(['i']);
      expect(c.pieza()?.id).toBe('i');
      const est = (c as unknown as { estadoActual: (a: string[]) => { ultimo_error: string; modo: string; pieza_id: string; comandos_ok: string[] } }).estadoActual(['c1']);
      expect(est.ultimo_error).toContain('no disponibles sin internet');
      expect(est.pieza_id).toBe('i');
      expect(est.comandos_ok).toEqual(['c1']);
    });

    it('la foto guardada no conserva la cola', () => {
      guardarFoto('F', { nombre: 'TV', en_curso: [{ id: 't' }], en_espera: [{ id: 'e' }], piezas: [] } as never);
      const foto = leerFoto('F')!;
      expect(foto.en_curso).toEqual([]);
      expect(foto.en_espera).toEqual([]);
      expect(foto.nombre).toBe('TV');
    });

    it('sin código pide emparejamiento y entra al quedar asignado', () => {
      const ctrl = TestBed.inject(HttpTestingController);
      const f = TestBed.createComponent(PantallaSala);
      const c = f.componentInstance;
      f.detectChanges();
      const r = ctrl.expectOne(q => q.url.endsWith('/reproductores/emparejar'));
      expect(r.request.body.tipo).toBe('NAVEGADOR');
      r.flush({ estado: 'PENDIENTE', codigo_emparejamiento: 'K7P2QX', codigo_pantalla: null, nombre_pantalla: null });
      f.detectChanges();
      expect((f.nativeElement as HTMLElement).textContent).toContain('K7P2QX');
      c['pedirEmparejamiento']();
      ctrl.expectOne(q => q.url.endsWith('/reproductores/emparejar')).flush({ estado: 'ASIGNADO', codigo_emparejamiento: 'K7P2QX', codigo_pantalla: 'PANT', nombre_pantalla: 'Sala' });
      expect(c.codigo()).toBe('PANT');
      guardarCodigoAsignado(null);
      f.destroy();
    });

    it('obedece los comandos y los acusa en el latido', () => {
      const ctrl = TestBed.inject(HttpTestingController);
      const f = TestBed.createComponent(PantallaSala);
      f.componentRef.setInput('codigo', 'X');
      const c = f.componentInstance;
      const ejecutar = (x: unknown) => (c as unknown as { evento: (n: string, d: unknown, v: unknown) => void }).evento('comando', x, null);
      ejecutar({ id: 'a', tipo: 'identificar', args: { nombre: 'Sala norte' } });
      expect(c.identificando()).toBe('Sala norte');
      const r = ctrl.expectOne(q => q.url.endsWith('/pantalla/X/latido'));
      expect(r.request.body.comandos_ok).toEqual(['a']);
      r.flush({});
      ejecutar({ id: 'b', tipo: 'silenciar' });
      expect(c.silenciado()).toBeTrue();
      const r2 = ctrl.expectOne(q => q.url.endsWith('/pantalla/X/latido'));
      expect(r2.request.body.comandos_ok).toEqual(['b']);
      expect(r2.request.body.volumen).toBe(0);
      r2.flush({});
      f.destroy();
    });
  });
});
