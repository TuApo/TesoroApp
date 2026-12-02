import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MatDialog } from '@angular/material/dialog';
import { of } from 'rxjs';
import { RegistroProcesoContratacion } from '../../service/registro-proceso-contratacion/registro-proceso-contratacion';
import { FotoPerfilTabComponent } from './foto-perfil-tab.component';

/** Pestaña "Foto de perfil" del Escáner de documento (2026-11-04). */
describe('FotoPerfilTabComponent', () => {
  let http: HttpTestingController;
  let registro: jasmine.SpyObj<RegistroProcesoContratacion>;

  const crear = () => {
    const f = TestBed.createComponent(FotoPerfilTabComponent);
    f.detectChanges();
    return f;
  };
  const responderPersona = (cuerpo: any, status = 200) => {
    const r = http.expectOne(req => req.url.includes('/gestion_contratacion/candidatos/by-document/'));
    status === 200 ? r.flush(cuerpo) : r.flush(cuerpo, { status, statusText: 'x' });
  };

  beforeEach(() => {
    registro = jasmine.createSpyObj('RegistroProcesoContratacion', ['getBiometriaPorCedula', 'uploadFoto']);
    TestBed.configureTestingModule({
      imports: [FotoPerfilTabComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: RegistroProcesoContratacion, useValue: registro },
        { provide: MatDialog, useValue: jasmine.createSpyObj('MatDialog', ['open']) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  it('busca a la persona, muestra su nombre y sabe si ya tiene foto', async () => {
    registro.getBiometriaPorCedula.and.returnValue(of({ foto: [{ file_url: 'x' }] }));
    const f = crear(); const c = f.componentInstance;
    c.numero = '1.122.415.324';
    const p = c.buscar();
    responderPersona({ numero_documento: '1122415324', tipo_doc: 'CC', primer_nombre: 'Iván', segundo_nombre: 'David', primer_apellido: 'Bermúdez', segundo_apellido: 'Castañeda' });
    await p;
    expect(c.numero).toBe('1122415324');
    expect(c.nombre()).toBe('Iván David Bermúdez Castañeda');
    expect(c.tieneFoto()).toBeTrue();
    expect(c.tipoDistinto()).toBe('');
    // Sin confirmar no se toma la foto.
    f.detectChanges();
    const boton: HTMLButtonElement = f.nativeElement.querySelector('.btn-sigue');
    expect(boton.disabled).toBeTrue();
    c.confirmado.set(true); f.detectChanges();
    expect(boton.disabled).toBeFalse();
  });

  it('avisa si está inscrita con otro tipo de documento', async () => {
    registro.getBiometriaPorCedula.and.returnValue(of({ foto: null }));
    const c = crear().componentInstance;
    c.tipo = 'CC'; c.numero = '998877';
    const p = c.buscar();
    responderPersona({ numero_documento: '998877', tipo_doc: 'PPT', primer_nombre: 'Ana', primer_apellido: 'Pérez' });
    await p;
    expect(c.tipoDistinto()).toBe('PPT');
    expect(c.tieneFoto()).toBeFalse();
  });

  it('nadie inscrito con ese número: no hay persona ni error', async () => {
    const c = crear().componentInstance;
    c.numero = '123';
    const p = c.buscar();
    responderPersona({ existe: false }, 404);
    await p;
    expect(c.persona()).toBeNull();
    expect(c.buscado()).toBe('123');
    expect(c.error()).toBe('');
  });
});
