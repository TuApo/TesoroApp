import { provideZonelessChangeDetection } from '@angular/core';
import { registerLocaleData } from '@angular/common';
import localeEsCo from '@angular/common/locales/es-CO';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of, throwError } from 'rxjs';

import { CargosCatalogoComponent } from './cargos-catalogo.component';
import { ParametrizacionVacantesService } from '../../users/services/parametrizacion-vacantes/parametrizacion-vacantes.service';
import { PositionsService } from '../../positions/services/positions/positions.service';

// La tabla estándar formatea números con 'es-CO' (en la app lo registra main.ts).
registerLocaleData(localeEsCo, 'es-CO');

describe('CargosCatalogoComponent (parametrizacion/cargos/catalogo)', () => {
  let svc: jasmine.SpyObj<ParametrizacionVacantesService>;
  let positions: jasmine.SpyObj<PositionsService>;
  let dialog: { open: jasmine.Spy };
  let snack: { open: jasmine.Spy };
  let queryParams: Record<string, string>;

  const CARGOS = [
    { id: 1, nombre: 'OPERARIO', porcentaje_arl: 2.436, habilitado_vacantes: true },
    { id: 2, nombre: 'MONTACARGUISTA', porcentaje_arl: null, habilitado_vacantes: true },
    { id: 3, nombre: 'CONTADOR', porcentaje_arl: 0, habilitado_vacantes: false },
  ];

  /** El diálogo devuelve `valor` al cerrarse (null = cancelado). */
  function dialogoDevuelve(valor: any) {
    dialog.open.and.returnValue({ afterClosed: () => of(valor) });
  }

  beforeEach(() => {
    svc = jasmine.createSpyObj<ParametrizacionVacantesService>('ParametrizacionVacantesService',
      ['cargosHabilitados', 'crearCargo', 'actualizarCargo', 'estadoCargo']);
    svc.cargosHabilitados.and.returnValue(of(CARGOS as any));
    svc.crearCargo.and.returnValue(of({} as any));
    svc.actualizarCargo.and.returnValue(of({} as any));
    svc.estadoCargo.and.returnValue(of({} as any));

    positions = jasmine.createSpyObj<PositionsService>('PositionsService',
      ['list', 'create', 'patch', 'remove', 'importExcel', 'downloadExcel']);
    positions.list.and.returnValue(of([{ nombre: 'OPERARIO', porcentaje_arl: 2.436 }] as any));

    dialog = { open: jasmine.createSpy('open') };
    dialogoDevuelve(null);
    snack = { open: jasmine.createSpy('open') };
    queryParams = {};

    TestBed.configureTestingModule({
      imports: [CargosCatalogoComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideNoopAnimations(),
        { provide: ParametrizacionVacantesService, useValue: svc },
        { provide: PositionsService, useValue: positions },
        { provide: ActivatedRoute, useValue: { get snapshot() { return { queryParamMap: convertToParamMap(queryParams) }; } } },
      ],
    });
    // MatDialog / MatSnackBar vienen de los módulos importados por el componente: se
    // sobreescriben en el propio componente para que el doble gane.
    TestBed.overrideProvider(MatDialog, { useValue: dialog });
    TestBed.overrideProvider(MatSnackBar, { useValue: snack });
  });

  async function montar() {
    const fixture = TestBed.createComponent(CargosCatalogoComponent);
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('usa el marco común y pinta las dos pestañas', async () => {
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-pagina-parametrizacion')).not.toBeNull();
    expect(el.querySelector('mat-tab-group')).not.toBeNull();
    const etiquetas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    expect(etiquetas).toEqual(['Maestro de cargos', 'Habilitados para vacantes / % ARL']);
  });

  it('carga inicial: pide el alcance (sin no habilitados) y el maestro embebido pide su lista', async () => {
    const fixture = await montar();
    expect(svc.cargosHabilitados).toHaveBeenCalledOnceWith(false);
    expect(positions.list).toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('app-manage-positions')).not.toBeNull();
  });

  it('mapea arlTxt / estadoTxt y cuenta los habilitados sin ARL', async () => {
    const fixture = await montar();
    const c = fixture.componentInstance;
    const filas = c.cargos() as any[];
    expect(filas.map(f => f.arlTxt)).toEqual(['2.436 %', 'Sin ARL', 'Sin ARL']);
    expect(filas.map(f => f.estadoTxt)).toEqual(['Habilitado', 'Habilitado', 'No habilitado']);
    // Solo cuenta los HABILITADOS sin ARL (el 3 está sin ARL pero fuera del alcance).
    expect(c.cargosSinArl()).toBe(1);
  });

  it('pestaña Habilitados: muestra el aviso de ARL y recarga al entrar', async () => {
    const fixture = await montar();
    svc.cargosHabilitados.calls.reset();
    const tabs = fixture.nativeElement.querySelectorAll('[role="tab"]') as NodeListOf<HTMLElement>;
    tabs[1].click();
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(svc.cargosHabilitados).toHaveBeenCalledWith(false);
    const aviso = fixture.nativeElement.querySelector('.aviso-warn') as HTMLElement;
    expect(aviso).not.toBeNull();
    expect(aviso.textContent).toContain('1');
    expect(fixture.nativeElement.querySelector('app-standard-filter-table')).not.toBeNull();
  });

  it('?pestana=habilitados (enlace de la Cadena) abre directo la segunda pestaña', async () => {
    queryParams = { pestana: 'habilitados' };
    const fixture = await montar();
    expect(fixture.componentInstance.tabActivo()).toBe(1);
    const activa = fixture.nativeElement.querySelector('[role="tab"][aria-selected="true"]') as HTMLElement;
    expect(activa.textContent?.trim()).toBe('Habilitados para vacantes / % ARL');
    expect(fixture.nativeElement.querySelector('app-standard-filter-table')).not.toBeNull();
  });

  it('?pestana desconocida se queda en el maestro', async () => {
    queryParams = { pestana: 'otra' };
    const fixture = await montar();
    expect(fixture.componentInstance.tabActivo()).toBe(0);
  });

  it('«Ver todo el maestro» vuelve a pedir con incluirNoHabilitados=true', async () => {
    const fixture = await montar();
    fixture.componentInstance.alternarCargosNoHabilitados(true);
    expect(fixture.componentInstance.verCargosNoHabilitados()).toBeTrue();
    expect(svc.cargosHabilitados).toHaveBeenCalledWith(true);
  });

  it('nuevoCargo: abre el diálogo con ARL 2.436 por defecto, crea y recarga', async () => {
    const fixture = await montar();
    svc.cargosHabilitados.calls.reset();
    dialogoDevuelve({ nombre: 'AUXILIAR', porcentaje_arl: 4.35 });
    fixture.componentInstance.nuevoCargo();
    const data = dialog.open.calls.mostRecent().args[1].data;
    expect(data.title).toBe('Nuevo cargo');
    expect(data.value).toEqual({ porcentaje_arl: 2.436 });
    expect(data.fields.map((f: any) => f.name)).toEqual(['nombre', 'porcentaje_arl']);
    const nombre = data.fields[0];
    expect(nombre.required).toBeTrue();
    expect(nombre.maxLength).toBe(150);
    const arl = data.fields[1];
    expect([arl.min, arl.max, arl.step]).toEqual([0, 100, 0.001]);
    expect(svc.crearCargo).toHaveBeenCalledWith({ nombre: 'AUXILIAR', porcentaje_arl: 4.35 });
    expect(snack.open).toHaveBeenCalledWith('Cargo creado y habilitado para vacantes', 'OK', { duration: 2500 });
    expect(svc.cargosHabilitados).toHaveBeenCalled();
  });

  it('nuevoCargo cancelado no llama al backend', async () => {
    const fixture = await montar();
    dialogoDevuelve(null);
    fixture.componentInstance.nuevoCargo();
    expect(svc.crearCargo).not.toHaveBeenCalled();
  });

  it('editarCargo: PUT por id con lo del diálogo', async () => {
    const fixture = await montar();
    const fila = fixture.componentInstance.cargos()[0];
    dialogoDevuelve({ nombre: 'OPERARIO II', porcentaje_arl: 2.436 });
    fixture.componentInstance.editarCargo(fila);
    expect(dialog.open.calls.mostRecent().args[1].data.title).toBe('Editar OPERARIO');
    expect(svc.actualizarCargo).toHaveBeenCalledWith(1, { nombre: 'OPERARIO II', porcentaje_arl: 2.436 });
    expect(snack.open).toHaveBeenCalledWith('Cargo actualizado', 'OK', { duration: 2500 });
  });

  it('toggleCargo: invierte habilitado_vacantes y avisa', async () => {
    const fixture = await montar();
    const [habilitado, , deshabilitado] = fixture.componentInstance.cargos();
    fixture.componentInstance.toggleCargo(habilitado);
    expect(svc.estadoCargo).toHaveBeenCalledWith(1, false);
    expect(snack.open).toHaveBeenCalledWith('Cargo excluido de vacantes', 'OK', { duration: 2500 });
    fixture.componentInstance.toggleCargo(deshabilitado);
    expect(svc.estadoCargo).toHaveBeenCalledWith(3, true);
    expect(snack.open).toHaveBeenCalledWith('Cargo habilitado', 'OK', { duration: 2500 });
  });

  it('error del backend: muestra {error, codigo}; sin cuerpo, el mensaje por defecto', async () => {
    const fixture = await montar();
    svc.estadoCargo.and.returnValue(throwError(() => ({ error: { error: 'No existe', codigo: 'CARGO_NO_ENCONTRADO' } })));
    fixture.componentInstance.toggleCargo(fixture.componentInstance.cargos()[0]);
    expect(snack.open).toHaveBeenCalledWith('No existe [CARGO_NO_ENCONTRADO]', 'Cerrar', { duration: 6000 });

    svc.cargosHabilitados.and.returnValue(throwError(() => ({ status: 500 })));
    fixture.componentInstance.cargarCargos();
    expect(snack.open).toHaveBeenCalledWith('No se pudieron cargar los cargos', 'Cerrar', { duration: 6000 });
  });
});
