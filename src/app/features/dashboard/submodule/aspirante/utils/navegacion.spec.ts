import { SECCIONES_ASPIRANTE } from '../secciones/secciones.registry';
import { avanceDeGrupos, avanceGlobal } from './avance';
import { ID_TITULO_GENERAL, idTituloVista, itemGeneral, itemVista, llevarAlInicioDeVista, slugDeUrl } from './navegacion';
import { formularioDePrueba } from '../pruebas/datos-de-prueba';

describe('Aspirante · navegación (pestañas y selector de paso)', () => {
  it('slugDeUrl: el paso de la URL, con o sin ?candidato=; lo demás es General', () => {
    expect(slugDeUrl('/dashboard/aspirante/residencia')).toBe('residencia');
    expect(slugDeUrl('/dashboard/aspirante/ref-familiares?candidato=7')).toBe('ref-familiares');
    expect(slugDeUrl('/dashboard/aspirante/billetera#x')).toBe('billetera');
    expect(slugDeUrl('/dashboard/aspirante/general')).toBe('general');
    expect(slugDeUrl('/dashboard/aspirante')).toBe('general');
    expect(slugDeUrl('/dashboard/aspirante?candidato=7')).toBe('general');
    expect(slugDeUrl('/dashboard/aspirante/no-existe')).toBe('general');
    expect(slugDeUrl('/dashboard/aspirante/%E0%A4%A')).toBe('general');
    expect(slugDeUrl(null)).toBe('general');
  });

  it('idTituloVista: el h2 de General o el título de la vista del paso', () => {
    expect(idTituloVista('general')).toBe(ID_TITULO_GENERAL);
    expect(idTituloVista('residencia')).toBe('asp-residencia-titulo');
  });

  it('los ítems salen del avance del backend (los mismos para pestañas y selector)', () => {
    const f = formularioDePrueba({ RESIDENCIA: 3 });
    const g = itemGeneral(avanceGlobal(f));
    expect(g).toEqual(jasmine.objectContaining({ slug: 'general', avance: '97 %', estado: 'parcial' }));
    const vistas = avanceDeGrupos(SECCIONES_ASPIRANTE, f).map(itemVista);
    expect(vistas.length).toBe(17);
    expect(vistas.find((v) => v.slug === 'residencia')).toEqual(
      jasmine.objectContaining({ avance: 'Faltan 3', estado: 'parcial', aria: 'Residencia, faltan 3 respuestas' }),
    );
    expect(vistas.find((v) => v.slug === 'pareja')).toEqual(jasmine.objectContaining({ avance: 'Completa', estado: 'completa' }));
    expect(itemGeneral(null)).toEqual(jasmine.objectContaining({ avance: '', porcentaje: null, estado: 'sin-dato' }));
  });

  it('llevarAlInicioDeVista: sube al comienzo del módulo y deja el foco en el título de la vista', () => {
    const marco = document.createElement('app-aspirante-shell');
    const titulo = document.createElement('h2');
    titulo.id = 'asp-residencia-titulo';
    titulo.tabIndex = -1;
    const pagina = document.createElement('div');
    marco.append(titulo, pagina);
    document.body.appendChild(marco);
    const subir = spyOn(marco, 'scrollIntoView');
    try {
      llevarAlInicioDeVista(pagina, 'residencia');
      expect(subir).toHaveBeenCalledOnceWith({ block: 'start' });
      expect(document.activeElement).toBe(titulo);
    } finally {
      marco.remove();
    }
  });
});
