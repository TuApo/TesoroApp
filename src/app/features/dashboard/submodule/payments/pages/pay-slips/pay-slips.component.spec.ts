import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { of } from 'rxjs';

import { UtilityServiceService } from '@/app/shared/services/utilityService/utility-service.service';
import { PaymentsService } from '../../services/payments.service';
import { PaySlipsComponent, filaDeTabla } from './pay-slips.component';

/** Una fila como la devuelve HOY ms-payroll: las columnas compuestas en camelCase. */
const FILA = {
  id: 1098236, cedula: '1003494937', nombre: 'PERSONA DE PRUEBA', concepto: 'LQ. 16 AL 31 OCTUBRE 2026',
  desprendibles: 'https://drive.google.com/file/d/desp/view', certificaciones: '-', cartasRetiro: '-',
  cartaCesantias: 'https://drive.google.com/file/d/cesantias/view', entrevistaRetiro: 'https://drive.google.com/file/d/entrevista/view',
  confirmacionEnvio: 'ok', fechaSubida: '2026-10-30T22:09:28Z',
};

describe('PaySlipsComponent (pantalla vieja: solo los arreglos aprobados del 12-nov)', () => {
  it('lee las columnas compuestas en camelCase, que antes salían siempre «-»', () => {
    const f = filaDeTabla(FILA);
    expect(f.type_carta_cesantias).toContain('cesantias');
    expect(f.type_entrevista_retiro).toContain('entrevista');
    expect(f.type_cartas_retiro).toBe('-');
    expect(f.confirmacion_envio).toBe('ok');
    // Lo demás, como antes.
    expect(f.type_desprendibles).toBe(FILA.desprendibles);
    expect(f.type_certificaciones).toBe('-');
    expect(f.id).toBe(1098236);
  });

  it('si el servidor algún día responde en snake_case, también sirve', () => {
    const f = filaDeTabla({ id: 1, carta_cesantias: 'https://x', entrevista_retiro: '-', cartas_retiro: 'https://y', confirmacion_envio: 'ok' });
    expect(f.type_carta_cesantias).toBe('https://x');
    expect(f.type_cartas_retiro).toBe('https://y');
    expect(f.confirmacion_envio).toBe('ok');
  });

  describe('acciones del encabezado', () => {
    let fixture: ComponentFixture<PaySlipsComponent>;
    const texto = () => ((fixture.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ');

    async function crear(correo: string): Promise<void> {
      await TestBed.configureTestingModule({
        imports: [PaySlipsComponent],
        providers: [
          provideZonelessChangeDetection(), provideNoopAnimations(), provideHttpClient(), provideHttpClientTesting(),
          { provide: PaymentsService, useValue: { buscarDesprendibles: () => of([]), historialPersonaConDocumentos: () => of({ content: [] }) } },
          { provide: UtilityServiceService, useValue: { getUser: async () => ({ correo_electronico: correo }) } },
        ],
      }).compileComponents();
      fixture = TestBed.createComponent(PaySlipsComponent);
      await fixture.componentInstance.ngOnInit();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    }

    afterEach(() => fixture?.destroy());

    it('ya no ofrece cargar desprendibles ni el cambio masivo de correos (ocultos a propósito)', async () => {
      await crear('nominacentral4@gmail.com');
      const html = (fixture.nativeElement as HTMLElement).innerHTML;
      expect(html).not.toContain('id="fileInput"');
      expect(html).not.toContain('id="fileInputEmails"');
      expect(texto()).not.toContain('Cambiar masivamente');
      expect(texto()).not.toContain('Cargar desprendibles');
      // El menú sigue para los correos de nómina (solo con «Descargar plantilla desprendibles»).
      expect((fixture.nativeElement as HTMLElement).querySelector('.header-menu-btn')).not.toBeNull();
    });

    it('para quien no es de nómina no queda un menú vacío', async () => {
      await crear('cajera@tuapo.co');
      expect((fixture.nativeElement as HTMLElement).querySelector('.header-menu-btn')).toBeNull();
      expect(texto()).toContain('Desprendibles de Pago');
    });
  });
});
