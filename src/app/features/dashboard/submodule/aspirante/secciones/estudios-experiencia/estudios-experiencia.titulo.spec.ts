/**
 * «Título obtenido» en el módulo Aspirante (Formulario contratación), 2026-11-28: la misma regla del
 * formulario de la vacante. Con un grado de colegio sale fijo (Transición 1.º-5.º, Primaria 6.º-11.º)
 * y con candado; con «Otros», lista de títulos de Colombia (con Bachiller); con «Sin estudio», no se
 * pregunta. Sin nota de ayuda.
 */
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { CampoFicha } from '../../models/seccion.model';
import { CatalogosAspiranteService } from '../../services/catalogos-aspirante.service';
import { FormularioSeccion } from '../../utils/formulario-seccion';
import { TITULOS_COLOMBIA } from '../../../hiring/components/form-entrevista/grado-escolaridad.util';
import { SECCION_ESTUDIOS_EXPERIENCIA } from './estudios-experiencia.config';

describe('Aspirante · título obtenido según el grado (11-28)', () => {
  const R_TITULO = 'formaciones.0.titulo_obtenido';
  const R_NIVEL = 'formaciones.0.nivel';
  const titulo = (): CampoFicha => SECCION_ESTUDIOS_EXPERIENCIA.campos.find((c) => c.etiqueta === 'Título obtenido')!;
  const queEstudia = (): CampoFicha => SECCION_ESTUDIOS_EXPERIENCIA.campos.find((c) => c.etiqueta === '¿Qué está estudiando?')!;
  let f: FormularioSeccion;

  const abrir = (nivel: string, tituloGuardado: string, estudia = false) => {
    f = new FormularioSeccion(SECCION_ESTUDIOS_EXPERIENCIA, {
      formaciones: [{ nivel, titulo_obtenido: tituloGuardado }],
      vivienda: { estudia_actualmente: estudia },
    } as never);
    return f;
  };

  afterEach(() => f?.destruir());

  it('el campo es una lista que depende del grado, con su regla de valor fijo', () => {
    const c = titulo();
    expect(c.tipo).toBe('seleccion');
    expect(c.catalogo).toBe('@TITULOS');
    expect(c.dependeDe).toBe(R_NIVEL);
    expect(typeof c.valorFijo).toBe('function');
    expect(c.ayuda).toBeFalsy();
  });

  it('al abrir con un grado de colegio se ve Transición, con candado, y abrir no cuenta como cambio', () => {
    abrir('4', 'BACHILLER ACADEMICO');
    expect(f.control(R_TITULO)!.value).toBe('TRANSICION');
    expect(f.valorFijo(titulo())).toBe('TRANSICION');
    expect(f.sucio()).withContext('no se autoguarda por abrir').toBeFalse();
  });

  it('al cambiar el grado el título cambia solo y viaja en el guardado', () => {
    abrir('4', 'TRANSICION');
    f.control(R_NIVEL)!.setValue('9');
    expect(f.control(R_TITULO)!.value).toBe('PRIMARIA');
    expect(f.sucio()).toBeTrue();
    expect(JSON.stringify(f.datos())).toContain('"titulo_obtenido":"PRIMARIA"');
  });

  it('con «Otros» se elige: la Primaria del grado anterior se vacía y no hay candado', () => {
    abrir('11', 'PRIMARIA');
    f.control(R_NIVEL)!.setValue('OTROS');
    expect(f.control(R_TITULO)!.value).toBe('');
    expect(f.valorFijo(titulo())).toBeNull();
    expect(f.campoVisible(titulo())).toBeTrue();
  });

  it('con «Sin estudio» no se pregunta; si estudia hoy, sigue «¿Qué está estudiando?» libre', () => {
    abrir('SIN ESTUDIOS', '');
    expect(f.campoVisible(titulo())).toBeFalse();
    abrir('7', 'SÉPTIMO GRADO', true);
    expect(f.campoVisible(titulo())).toBeFalse();
    expect(f.campoVisible(queEstudia())).toBeTrue();
    expect(f.control(R_TITULO)!.value).toBe('SÉPTIMO GRADO');
    expect(f.valorFijo(titulo())).toBeNull();
  });

  describe('catálogo @TITULOS', () => {
    let cat: CatalogosAspiranteService;
    beforeEach(() => {
      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
      });
      cat = TestBed.inject(CatalogosAspiranteService);
    });

    it('1-5 Transición, 6-11 Primaria, Otros la lista de Colombia (con Bachiller), Sin estudio nada', () => {
      expect(cat.opcionesPara('@TITULOS', ['3']).map((o) => o.valor)).toEqual(['TRANSICION']);
      expect(cat.opcionesPara('@TITULOS', ['11']).map((o) => o.valor)).toEqual(['PRIMARIA']);
      expect(cat.opcionesPara('@TITULOS', ['OTROS'])[0].valor).toBe('BACHILLER');
      expect(cat.opcionesPara('@TITULOS', ['OTROS'])).toBe(TITULOS_COLOMBIA);
      expect(cat.opcionesPara('@TITULOS', ['SIN ESTUDIOS'])).toEqual([]);
    });
  });
});
