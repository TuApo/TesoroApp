import type { ModuloAccesible } from '@/app/core/services/permissions.service';
import { ACCESOS_TESORERIA, FuentePermisos, accesosPorRevisar, accesosVisibles } from './accesos';

function modulo(nombre: string, ruta: string, padres: string[], icono = 'history'): ModuloAccesible {
  return { id: nombre, nombre, ruta, icono, padres };
}

const ARBOL: ModuloAccesible[] = [
  modulo('Consulta de Persona', '/dashboard/treasury/consulta', ['Tesoreria'], 'person_search'),
  modulo('Operaciones', '/dashboard/operaciones-de-tesoreria', ['Tesoreria']),
  modulo('Cargas Masivas', '/dashboard/treasury/upload-treasury', ['Tesoreria', 'Operaciones']),
  modulo('Gestion de Trabajadores', '/dashboard/treasury/manage-workers', ['Tesoreria', 'Operaciones']),
  modulo('Traslados EPS', '/dashboard/traslados', ['Tesoreria']),
  modulo('Procesos de Traslados', '/dashboard/eps-transfers/process-transfers', ['Tesoreria', 'Traslados EPS']),
  modulo('Historial nuevo', '/dashboard/tesoreria/historial', ['Tesoreria']),
  modulo('Inicio', '/dashboard/tesoreria/inicio', ['Tesoreria']),
  modulo('Personal activo', '/dashboard/tesoreria/personal-activo', ['Tesoreria', 'Por revisar'], 'how_to_reg'),
  modulo('Vacaciones', '/dashboard/vacaciones', ['Nomina']),
];

function permisos(bloqueadas: string[] = [], arbol = ARBOL): FuentePermisos {
  return { canReadRoute: url => !bloqueadas.includes(url), listReadableModules: () => arbol };
}

describe('Inicio · tarjetas de navegación', () => {
  it('el menú nuevo en el orden de la funcional (§F1, menú v5: Retirados con saldo en Consulta)', () => {
    expect(ACCESOS_TESORERIA.map(a => a.titulo)).toEqual([
      'Desprendibles', 'Cargas masivas', 'Retirados con saldo', 'Historial', 'Bono mercado', 'Bono feria', 'Bono préstamo programado',
      'Bono calamidad', 'Informes tesorería', 'Condiciones de topes',
    ]);
  });

  it('solo muestra las pantallas que el árbol de permisos deja leer', () => {
    const visibles = accesosVisibles(permisos(['/dashboard/tesoreria/condiciones', '/dashboard/tesoreria/consulta/desprendibles']));
    expect(visibles.map(a => a.id)).not.toContain('condiciones');
    expect(visibles.map(a => a.id)).not.toContain('desprendibles');
    expect(visibles.length).toBe(ACCESOS_TESORERIA.length - 2);
  });

  it('si el servicio de permisos falla, no esconde nada (el servidor sigue siendo la barrera)', () => {
    const roto: FuentePermisos = { canReadRoute: () => { throw new Error('sin árbol'); }, listReadableModules: () => { throw new Error('x'); } };
    expect(accesosVisibles(roto).length).toBe(ACCESOS_TESORERIA.length);
    expect(accesosPorRevisar(roto)).toEqual([]);
  });

  it('«Por revisar» = solo lo que cuelga de Tesorería › «Por revisar»: nada de lo que está directo en Tesorería ni de otros módulos', () => {
    const r = accesosPorRevisar(permisos());
    expect(r.map(a => a.titulo)).toEqual(['Personal activo']);
    expect(r[0].icono).toBe('how_to_reg');
    expect(r[0].descripcion).toBe('Pantalla de tesorería anterior');
  });

  it('menú v5 (captura 02b del reporte): Retirados con saldo está en Consulta y NO sale en «Por revisar»', () => {
    const v5: ModuloAccesible[] = [
      modulo('Consulta', '/dashboard/tesoreria/consulta', ['Tesoreria'], 'search'),
      modulo('Desprendibles', '/dashboard/tesoreria/consulta/desprendibles', ['Tesoreria', 'Consulta']),
      modulo('Retirados con saldo', '/dashboard/tesoreria/consulta/retirados-con-saldo', ['Tesoreria', 'Consulta'], 'person_remove'),
      modulo('Por revisar', '/dashboard/tesoreria/por-revisar', ['Tesoreria'], 'inventory_2'),
      modulo('Gestion de Trabajadores', '/dashboard/treasury/manage-workers', ['Tesoreria', 'Por revisar'], 'group'),
      // Solo ADMIN ve las anteriores; pueden traer su grupo viejo en medio.
      modulo('Operaciones', '/dashboard/operaciones-de-tesoreria', ['Tesoreria', 'Por revisar']),
      modulo('Cargas Masivas', '/dashboard/treasury/upload-treasury', ['Tesoreria', 'Por revisar', 'Operaciones'], 'dataset'),
      modulo('Traslados EPS', '/dashboard/traslados', [], 'swap_horiz'),
      modulo('Procesos de Traslados', '/dashboard/eps-transfers/process-transfers', ['Traslados EPS'], 'sync_alt'),
      modulo('Inicio', '/dashboard/tesoreria/inicio', ['Tesoreria']),
    ];
    const r = accesosPorRevisar(permisos([], v5));
    expect(r.map(a => a.titulo)).toEqual(['Gestion de Trabajadores', 'Cargas Masivas']);
    expect(r.find(a => a.titulo === 'Cargas Masivas')!.migaja).toBe('Operaciones');
    expect(r.find(a => a.titulo === 'Gestion de Trabajadores')!.migaja).toBeUndefined();
    // Retirados con saldo es tarjeta del menú nuevo, en Consulta (si el árbol deja leerla).
    const consulta = accesosVisibles(permisos([], v5)).filter(a => a.grupo === 'Consulta').map(a => a.titulo);
    expect(consulta).toEqual(['Desprendibles', 'Cargas masivas', 'Retirados con saldo']);
    expect(accesosVisibles(permisos(['/dashboard/tesoreria/consulta/retirados-con-saldo'], v5)).map(a => a.id))
      .not.toContain('retirados-con-saldo');
  });

  it('una pantalla del menú nuevo que todavía cuelgue de «Por revisar» (menú v4) sale como tarjeta, no repetida abajo', () => {
    const v4: ModuloAccesible[] = [
      modulo('Retirados con saldo', '/dashboard/tesoreria/consulta/retirados-con-saldo', ['Tesoreria', 'Por revisar']),
      modulo('Personal activo', '/dashboard/tesoreria/personal-activo', ['Tesoreria', 'Por revisar'], 'how_to_reg'),
    ];
    expect(accesosPorRevisar(permisos([], v4)).map(a => a.titulo)).toEqual(['Personal activo']);
  });
});
