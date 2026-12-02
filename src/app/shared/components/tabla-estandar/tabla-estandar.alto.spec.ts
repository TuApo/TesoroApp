import { Component, Input, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { of } from 'rxjs';

import { TablaEstandarComponent } from './tabla-estandar.component';
import { ColumnaTabla } from './tabla.tipos';
import { RetencionComponent } from '@/app/features/dashboard/submodule/document-management/pages/retencion/retencion.component';
import { DocumentacionService } from '@/app/features/dashboard/submodule/document-management/service/documentacion/documentacion.service';
import { CarguesComponent } from '@/app/features/dashboard/submodule/document-management/pages/area/cargues/cargues.component';
import { CarguesService } from '@/app/features/dashboard/submodule/document-management/pages/area/cargues/cargues.service';

interface Fila { id: number; nombre: string; }

/** La cadena del dashboard con una pantalla que deja debajo de la tabla más de lo que se estima. */
@Component({
  standalone: true,
  imports: [TablaEstandarComponent],
  template: `
    <div class="dashboard-page-wrapper" [style.height.px]="alto"
         style="width: 900px; overflow-y: auto; display: flex; flex-direction: column; padding: 10px 14px; box-sizing: border-box;">
      <div style="width: 100%; min-width: 0;">
        <div style="margin-bottom: 24px; padding: 8px 16px 30px; border: 1px solid #ccc;">
          <div [style.height.px]="cabecera">Cabecera</div>
          <app-tabla-estandar id="alto-spec" titulo="Alto" [datos]="datos" [columnas]="columnas" vistaInicial="tabla" [filasPorPagina]="100" />
        </div>
      </div>
    </div>`,
})
class PantallaConMargen {
  @Input() alto = 700;
  @Input() cabecera = 90;
  datos: Fila[] = Array.from({ length: 100 }, (_, i) => ({ id: i, nombre: `Fila ${i}` }));
  columnas: ColumnaTabla<Fila>[] = [{ id: 'nombre', header: 'Nombre', valor: f => f.nombre }];
}

/** Mide cuadro a cuadro durante `ms`: cuántas veces cambió el alto y cuántas la página ganó o perdió su barra. */
async function medir(raiz: HTMLElement, ms = 700): Promise<{ cambios: number; alternos: number; valores: string[] }> {
  await new Promise(r => setTimeout(r, 500)); // tiempo para acomodarse
  const cont = raiz.querySelector('.te-contenedor') as HTMLElement;
  const pagina = (raiz.closest('.dashboard-page-wrapper') ?? raiz.querySelector('.dashboard-page-wrapper')) as HTMLElement;
  const valores: string[] = [];
  const barra: boolean[] = [];
  const inicio = performance.now();
  await new Promise<void>(fin => {
    const paso = () => {
      valores.push(cont.style.getPropertyValue('--te-alto-max'));
      barra.push(pagina.scrollHeight > pagina.clientHeight);
      if (performance.now() - inicio > ms) fin(); else requestAnimationFrame(paso);
    };
    requestAnimationFrame(paso);
  });
  return {
    cambios: valores.filter((v, i) => i > 0 && v !== valores[i - 1]).length,
    alternos: barra.filter((v, i) => i > 0 && v !== barra[i - 1]).length,
    valores: [...new Set(valores)],
  };
}

describe('tabla-estandar: el alto no oscila', () => {
  const base = { imports: [NoopAnimationsModule], providers: [provideZonelessChangeDetection(), provideHttpClient(), provideRouter([])] };

  it('se asienta con cualquier alto de ventana y cabecera (también con píxeles fraccionarios)', async () => {
    await TestBed.configureTestingModule(base).compileComponents();
    const inestables: string[] = [];
    let probadas = 0;
    for (const alto of [620, 700, 777, 860, 943]) {
      for (const cabecera of [40, 90, 90.3, 90.5, 90.7, 141.4]) {
        const f = TestBed.createComponent(PantallaConMargen);
        f.componentRef.setInput('alto', alto);
        f.componentRef.setInput('cabecera', cabecera);
        document.body.appendChild(f.nativeElement);
        f.detectChanges();
        await f.whenStable();
        const m = await medir(f.nativeElement);
        probadas++;
        if (m.cambios || m.alternos) inestables.push(`alto=${alto} cab=${cabecera} cambios=${m.cambios} alternos=${m.alternos} [${m.valores.join(' ')}]`);
        f.destroy();
      }
    }
    console.log(`ALTO-SPEC probadas=${probadas} inestables=${inestables.length}\n${inestables.join('\n')}`);
    expect(inestables).toEqual([]);
  }, 120000);

  it('la antigua Tabla de Retención se asienta dentro del wrapper', async () => {
    const filas = Array.from({ length: 141 }, (_, i) => ({ id: i + 1, name: `Tipo ${i}`, retention_days: 0, estado: true }));
    await TestBed.configureTestingModule({
      ...base,
      imports: [...base.imports, RetencionComponent],
      providers: [...base.providers, { provide: DocumentacionService, useValue: { mostrar_jerarquia_gestion_documental: () => of(filas) } }],
    }).compileComponents();
    const inestables: string[] = [];
    for (const alto of [620, 700, 777, 860, 943]) {
      const envoltura = document.createElement('div');
      envoltura.className = 'dashboard-page-wrapper';
      envoltura.setAttribute('style', `height:${alto}px;width:1200px;overflow-y:auto;display:flex;flex-direction:column;padding:10px 14px;box-sizing:border-box`);
      const f = TestBed.createComponent(RetencionComponent);
      envoltura.appendChild(f.nativeElement);
      (f.nativeElement as HTMLElement).style.cssText = 'width:100%;min-width:0;display:block';
      document.body.appendChild(envoltura);
      f.detectChanges();
      await f.whenStable();
      const m = await medir(envoltura, 1000);
      console.log(`RETENCION-SPEC alto=${alto} cambios=${m.cambios} alternos=${m.alternos} [${m.valores.join(' ')}]`);
      if (m.cambios || m.alternos) inestables.push(`alto=${alto}`);
      f.destroy();
      envoltura.remove();
    }
    expect(inestables).toEqual([]);
  }, 60000);

  it('otra pantalla real con la tabla (Cargues) se asienta y su tabla llega al borde', async () => {
    const items = Array.from({ length: 120 }, (_, i) => ({ versionId: i + 1, documentoId: i + 1, cedula: `${i}`, tipo: 'T', archivo: 'a.pdf', tamano: 1, subidoEn: '2026-11-01T00:00:00Z', subidoPor: null }));
    await TestBed.configureTestingModule({
      ...base,
      imports: [...base.imports, CarguesComponent],
      providers: [...base.providers, { provide: CarguesService, useValue: { listar: () => of({ items, siguiente: '' }), resumen: () => of({ total: 120, porOrigen: {}, sinOcr: 0 }) } }],
    }).compileComponents();
    const inestables: string[] = [];
    for (const alto of [620, 777, 943]) {
      const envoltura = document.createElement('div');
      envoltura.className = 'dashboard-page-wrapper';
      envoltura.setAttribute('style', `height:${alto}px;width:1200px;overflow-y:auto;display:flex;flex-direction:column;padding:10px 14px;box-sizing:border-box`);
      const f = TestBed.createComponent(CarguesComponent);
      (f.nativeElement as HTMLElement).style.cssText = 'width:100%;min-width:0;display:block';
      envoltura.appendChild(f.nativeElement);
      document.body.appendChild(envoltura);
      f.detectChanges();
      await f.whenStable();
      const m = await medir(envoltura, 800);
      const cont = envoltura.querySelector('.te-contenedor') as HTMLElement;
      console.log(`CARGUES-SPEC alto=${alto} cambios=${m.cambios} alternos=${m.alternos} [${m.valores.join(' ')}] tablaAlto=${cont.getBoundingClientRect().height}`);
      if (m.cambios || m.alternos) inestables.push(`alto=${alto}`);
      expect(cont.getBoundingClientRect().height).toBeGreaterThan(240);
      f.destroy();
      envoltura.remove();
    }
    expect(inestables).toEqual([]);
  }, 60000);
});
