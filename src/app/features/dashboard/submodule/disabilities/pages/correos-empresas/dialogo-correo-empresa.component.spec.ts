import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';

import { environment } from '@/environments/environment';
import { CorreoEmpresa } from '../../models/incapacidad-gestion.model';
import { DatosDialogoCorreoEmpresa, DialogoCorreoEmpresaComponent } from './dialogo-correo-empresa.component';

/**
 * Pedido del usuario 2026-11-11 ("a las nivel 1 no les debe dejar eliminar nada"): desmarcar
 * "Activo" al editar un correo del directorio es la misma baja que el boton Retirar. Con
 * `sinDesactivar` (nivel 1) la casilla no se ofrece sobre una fila ACTIVA y lo que se guarda no la
 * desactiva; sobre una fila retirada si aparece, porque reactivar esta permitido.
 */
describe('DialogoCorreoEmpresaComponent (el nivel 1 no desactiva)', () => {
  let fixture: ComponentFixture<DialogoCorreoEmpresaComponent>;
  let http: HttpTestingController;
  const URL = `${environment.apiUrl}/Incapacidades/v2/correos/empresas`;

  const fila = (extra: Partial<CorreoEmpresa> = {}): CorreoEmpresa => ({
    id: 31, grupo: 'APOYO', empresa: 'BELCHITE', correo: 'copia@finca.co', rol: 'OTRO', esPrincipal: false, orden: 2,
    contactoNombre: null, oficinaResponsable: null, telefono: null, extension: null, activo: true,
    actualizadoPor: null, creadoEn: null, ...extra,
  });

  async function abrir(datos: DatosDialogoCorreoEmpresa): Promise<HTMLElement> {
    await TestBed.configureTestingModule({
      imports: [DialogoCorreoEmpresaComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        { provide: MAT_DIALOG_DATA, useValue: datos },
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close') } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(DialogoCorreoEmpresaComponent);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  /** La casilla "Activo" (hay otra casilla en el dialogo, la de contacto principal). */
  const ofreceActivo = (el: HTMLElement): boolean => (el.textContent ?? '').includes('Activo (recibe correos)');

  afterEach(() => {
    fixture.destroy();
    http.verify();
  });

  it('nivel 1 sobre una fila activa: no hay casilla "Activo" y guardar la deja activa', async () => {
    const el = await abrir({ fila: fila(), empresasConocidas: [], sinDesactivar: true });

    expect(ofreceActivo(el)).toBeFalse();
    // La otra casilla (contacto principal) sigue ahi: editar no se recorta.
    expect(el.querySelectorAll('mat-checkbox').length).toBe(1);

    fixture.componentInstance.guardar();
    const put = http.expectOne(`${URL}/31`);
    expect(put.request.method).toBe('PUT');
    expect(put.request.body.activo).toBeTrue();
    put.flush(fila());
  });

  it('nivel 1 sobre una fila retirada: la casilla aparece para poder reactivarla', async () => {
    const el = await abrir({ fila: fila({ activo: false }), empresasConocidas: [], sinDesactivar: true });

    expect(ofreceActivo(el)).toBeTrue();
  });

  it('los demas niveles conservan la casilla sobre una fila activa', async () => {
    const el = await abrir({ fila: fila(), empresasConocidas: [] });

    expect(ofreceActivo(el)).toBeTrue();
  });

  it('en el alta nunca hubo casilla "Activo" (no cambia)', async () => {
    const el = await abrir({ fila: null, grupo: 'APOYO', empresa: 'BELCHITE', empresasConocidas: [] });

    expect(ofreceActivo(el)).toBeFalse();
  });
});
