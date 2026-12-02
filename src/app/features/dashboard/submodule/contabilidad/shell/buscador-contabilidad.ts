import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, forkJoin, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';

import { BuscadorDeModulo, ResultadoDeModulo } from '../../../../../core/services/buscador-modulos.service';
import { FincoreApi } from '../core/fincore-api.service';
import { PanelLateral } from '../core/panel-lateral.service';
import { nitCompleto, pesos } from '../core/formato';
import { MENU_FINCORE } from './menu';

/**
 * Lo que Contabilidad aporta al buscador de la plataforma (Ctrl K): sus pantallas, cuentas,
 * terceros por NIT o nombre, comprobantes y documentos por número.
 */
@Injectable({ providedIn: 'root' })
export class BuscadorContabilidad implements BuscadorDeModulo {
  private api = inject(FincoreApi);
  private panel = inject(PanelLateral);
  private router = inject(Router);

  readonly id = 'contabilidad';
  readonly placeholder = 'Buscar pantalla, cuenta, NIT, comprobante o preguntar a la IA…';

  readonly locales = (texto: string): ResultadoDeModulo[] => {
    const q = normalizar(texto);
    return MENU_FINCORE.flatMap(g => g.items.map(i => ({ ...i, grupoMenu: g.titulo || 'General' })))
      .filter(i => !q || normalizar(i.titulo).includes(q) || normalizar(i.grupoMenu).includes(q))
      .slice(0, q ? 5 : 6)
      .map(i => ({
        grupo: 'Pantallas de Contabilidad', icono: i.icono, titulo: i.titulo, detalle: i.grupoMenu,
        accion: () => void this.router.navigate(['/dashboard/contabilidad', ...i.ruta.split('/')]),
      }));
  };

  readonly remotos = (texto: string): Observable<ResultadoDeModulo[]> => {
    const q = texto.trim();
    return forkJoin({
      cuentas: this.api.buscarCuentas(q, false, 6).pipe(catchError(() => of([]))),
      terceros: this.api.terceros(q, undefined, 6).pipe(catchError(() => of([]))),
      comprobantes: this.api.comprobantes({ q, limite: 6 }).pipe(catchError(() => of({ total: 0, filas: [] }))),
      documentos: q.length >= 3 ? this.api.buscarDocumentos(q).pipe(catchError(() => of([]))) : of([]),
    }).pipe(map(r => {
      const out: ResultadoDeModulo[] = [];
      for (const c of r.cuentas) {
        out.push({ grupo: 'Cuentas', icono: 'account_tree', titulo: `${c.codigo} · ${c.nombre}`, detalle: c.movimiento ? 'Movimiento' : 'Agrupación',
          accion: () => this.panel.abrir({ tipo: 'cuenta', codigo: c.codigo }) });
      }
      for (const t of r.terceros) {
        out.push({ grupo: 'Terceros', icono: t.tipo_persona === 'JURIDICA' ? 'business' : 'person', titulo: t.nombre,
          detalle: nitCompleto(t.numero, t.dv), accion: () => this.panel.abrir({ tipo: 'tercero', id: t.id, titulo: t.nombre }) });
      }
      for (const c of r.comprobantes.filas) {
        out.push({ grupo: 'Comprobantes', icono: 'receipt_long', titulo: `${c.numero ?? 'Borrador'} · ${c.descripcion}`,
          detalle: `${c.fecha} · ${pesos(c.total_debito)}`, accion: () => this.panel.abrir({ tipo: 'comprobante', id: c.id, titulo: c.numero ?? 'Borrador' }) });
      }
      for (const d of r.documentos) {
        const titulos = { FACTURA_VENTA: 'Factura de venta', FACTURA_COMPRA: 'Factura de compra', COMPROBANTE: 'Comprobante' };
        out.push({ grupo: 'Documentos', icono: d.tipo === 'COMPROBANTE' ? 'receipt_long' : 'description', titulo: `${titulos[d.tipo]} ${d.numero ?? ''}`.trim(),
          detalle: [d.fecha, pesos(d.monto), d.tercero].filter(Boolean).join(' · '), accion: () => this.abrirDocumento(d) });
      }
      return out;
    }));
  };

  private abrirDocumento(d: { tipo: string; id: string; numero: string | null; entry_id?: string | null }): void {
    if (d.tipo === 'COMPROBANTE') this.panel.abrir({ tipo: 'comprobante', id: d.id, titulo: d.numero ?? 'Comprobante' });
    else if (d.entry_id) this.panel.abrir({ tipo: 'comprobante', id: d.entry_id, titulo: d.numero ?? 'Comprobante' });
    else if (d.tipo === 'FACTURA_VENTA') void this.router.navigate(['/dashboard/contabilidad/facturacion/documentos', d.id]);
    else void this.router.navigate(['/dashboard/contabilidad/compras']);
  }
}

function normalizar(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}
