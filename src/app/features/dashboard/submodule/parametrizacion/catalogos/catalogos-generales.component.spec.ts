import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatTabGroup } from '@angular/material/tabs';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of, throwError } from 'rxjs';

import { GestionParametrizacionService } from '../../users/services/gestion-parametrizacion/gestion-parametrizacion.service';
import { CatalogosGeneralesComponent } from './catalogos-generales.component';
import { MetatablasPorTemaComponent } from './metatablas-por-tema.component';
import { TEMAS_CATALOGOS, temaDeCodigo } from './temas-catalogos';

describe('CatalogosGeneralesComponent (catalogos/generales)', () => {
  const tabla = (codigo: string) => ({
    id: codigo, codigo, descripcion: null, activo: true, created_at: '', updated_at: '', campos: [],
  });
  const metatablas = ['SEXO', 'RH', 'TIPO_VIA', 'ESTUDIOS', 'TALLA_ROPA', 'CATALOGO_MARKETING', 'BENEFICIOS', 'OFICINAS', 'NUEVA_X']
    .map(tabla);

  let svc: jasmine.SpyObj<GestionParametrizacionService>;
  let snack: { open: jasmine.Spy };

  beforeEach(() => {
    svc = jasmine.createSpyObj<GestionParametrizacionService>('GestionParametrizacionService',
      ['listMetaTablas', 'createMetaTabla', 'updateMetaTabla', 'descargarExcel', 'descargarZip', 'saveBlobAs']);
    svc.listMetaTablas.and.returnValue(of(metatablas as any));
    snack = { open: jasmine.createSpy('open') };

    TestBed.configureTestingModule({
      imports: [CatalogosGeneralesComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        { provide: GestionParametrizacionService, useValue: svc },
      ],
    });
    TestBed.overrideProvider(MatSnackBar, { useValue: snack });
  });

  async function montar() {
    const fixture = TestBed.createComponent(CatalogosGeneralesComponent);
    await fixture.whenStable();
    await fixture.whenStable();
    return fixture;
  }

  function pestañaActiva(fixture: any): MetatablasPorTemaComponent {
    return fixture.debugElement.query(By.directive(MetatablasPorTemaComponent)).componentInstance;
  }

  it('pinta el marco común y las seis pestañas por tema', async () => {
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-pagina-parametrizacion .pp-titulo')?.textContent?.trim()).toBe('Catálogos generales');
    const etiquetas = Array.from(el.querySelectorAll('[role="tab"]'))
      .map(t => t.textContent?.replace(/\s+/g, ' ').trim() ?? '');
    expect(etiquetas.length).toBe(6);
    ['Datos personales', 'Familia y vivienda', 'Estudio y experiencia', 'Contratación y dotación', 'Difusión', 'Otros']
      .forEach((e, i) => expect(etiquetas[i]).toContain(e));
  });

  it('hace UNA carga inicial (la de la pestaña activa) y filtra por tema', async () => {
    const fixture = await montar();
    expect(svc.listMetaTablas).toHaveBeenCalledTimes(1);
    // Solo se monta la pestaña abierta.
    expect(fixture.debugElement.queryAll(By.directive(MetatablasPorTemaComponent)).length).toBe(1);
    expect(pestañaActiva(fixture).data().map(t => t.codigo)).toEqual(['SEXO', 'RH']);
    // Conserva los botones de la pantalla original.
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Nueva Tabla');
  });

  it('calcula los conteos en vivo; «Otros» = lo que no está en ningún tema', async () => {
    const fixture = await montar();
    expect(fixture.componentInstance.conteos()).toEqual({
      'datos-personales': 2, 'familia-vivienda': 1, 'estudio-experiencia': 1,
      'contratacion-dotacion': 1, 'difusion': 1, 'otros': 3,
    });
  });

  it('al abrir «Otros» vuelve a cargar y muestra los códigos sin tema', async () => {
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    (el.querySelectorAll('[role="tab"]')[5] as HTMLElement).click();
    await fixture.whenStable();
    await fixture.whenStable();
    const grupo: MatTabGroup = fixture.debugElement.query(By.directive(MatTabGroup)).componentInstance;
    expect(grupo.selectedIndex).toBe(5);
    expect(svc.listMetaTablas).toHaveBeenCalledTimes(2);
    const otros = fixture.debugElement.queryAll(By.directive(MetatablasPorTemaComponent))
      .map(d => d.componentInstance as MetatablasPorTemaComponent)
      .find(c => c.tema() === 'otros');
    expect(otros?.data().map(t => t.codigo)).toEqual(['BENEFICIOS', 'OFICINAS', 'NUEVA_X']);
  });

  it('si falla la carga avisa con el mensaje de la pantalla original', async () => {
    svc.listMetaTablas.and.returnValue(throwError(() => ({ status: 500 })));
    const fixture = await montar();
    expect(snack.open).toHaveBeenCalledWith('No se pudieron cargar las MetaTablas', 'Cerrar', { duration: 3500 });
    expect(fixture.componentInstance.conteos()).toBeNull();
  });

  it('temaDeCodigo ignora mayúsculas/espacios y manda lo desconocido a «Otros»', () => {
    expect(temaDeCodigo(' sexo ')).toBe('datos-personales');
    expect(temaDeCodigo('HACE_CUANTO_CONOCE')).toBe('familia-vivienda');
    expect(temaDeCodigo('SEGURO_FUNERARIO')).toBe('contratacion-dotacion');
    expect(temaDeCodigo('TIPOS_BENEFICIOS')).toBe('otros');
    expect(temaDeCodigo(null)).toBe('otros');
    // Ningún código está en dos temas.
    const todos = TEMAS_CATALOGOS.flatMap(t => t.codigos);
    expect(new Set(todos).size).toBe(todos.length);
  });
});
