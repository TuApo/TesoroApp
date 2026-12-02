import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';

import { OficinasParametrizacionComponent } from '@/app/features/dashboard/submodule/users/components/oficinas-parametrizacion/oficinas-parametrizacion.component';
import { MediosDifusionComponent } from '@/app/features/dashboard/submodule/hiring/pages/medios-difusion/medios-difusion.component';
import { OficinasComponent } from './oficinas.component';

@Component({ selector: 'app-oficinas-parametrizacion', standalone: true, template: '<p class="stub-oficinas">oficinas</p>' })
class OficinasStubComponent {}

@Component({ selector: 'app-medios-difusion', standalone: true, template: '<p class="stub-medios">medios</p>' })
class MediosStubComponent {}

describe('OficinasComponent (organizacion/oficinas)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [OficinasComponent],
      providers: [provideZonelessChangeDetection(), provideNoopAnimations(), provideRouter([])],
    });
    TestBed.overrideComponent(OficinasComponent, {
      remove: { imports: [OficinasParametrizacionComponent, MediosDifusionComponent] },
      add: { imports: [OficinasStubComponent, MediosStubComponent] },
    });
  });

  async function montar() {
    const fixture = TestBed.createComponent(OficinasComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('pinta el marco común y las pestañas de oficinas y medios de difusión', async () => {
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-pagina-parametrizacion')).not.toBeNull();
    const pestanas = Array.from(el.querySelectorAll('[role="tab"]')).map(t => t.textContent?.trim());
    expect(pestanas).toEqual(['Oficinas y responsables que firman', 'Medios de difusión']);
  });

  it('embebe la pantalla de oficinas en la primera pestaña y carga medios solo al abrirla', async () => {
    const fixture = await montar();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.stub-oficinas')).not.toBeNull();
    expect(el.querySelector('.stub-medios')).toBeNull();
    fixture.componentInstance.tabActivo.set(1);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(el.querySelector('.stub-medios')).not.toBeNull();
  });
});
