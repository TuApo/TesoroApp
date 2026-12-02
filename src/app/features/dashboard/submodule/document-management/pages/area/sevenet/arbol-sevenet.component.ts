import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';

import { NodoSevenet } from './sevenet.modelos';
import { SevenetService } from './sevenet.service';
import { ClaveRama, FASES, Rama, aplanarArbol, numero, textoFase } from './sevenet.util';
import { mensajeError } from './sevenet.service';

const LIMITE = 100;

/** Árbol de Sevenet ya normalizado en TuApo: cada carpeta pide sus hijos al abrirse, de a 100. */
@Component({
  selector: 'app-arbol-sevenet',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="as">
      <div class="as__barra">
        <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Fase</mat-label>
          <mat-select [ngModel]="fase()" (ngModelChange)="cambiarFase($event)" name="fase">
            <mat-option [value]="null">Todas</mat-option>
            @for (f of fases; track f.valor) { <mat-option [value]="f.valor">{{ f.texto }}</mat-option> }
          </mat-select></mat-form-field>
        <button mat-icon-button type="button" aria-label="Recargar el árbol" (click)="reiniciar()"><mat-icon>refresh</mat-icon></button>
      </div>
      <ul class="as__lista" role="tree" aria-label="Árbol de Sevenet">
        @for (f of filas(); track $index) {
          @if (f.tipo === 'nodo') {
              <li role="treeitem" [attr.aria-level]="f.nivel + 1" [attr.aria-expanded]="f.nodo.es_documento ? null : f.abierto"
                  [attr.aria-selected]="f.nodo.id === elegido()" [style.--nivel]="f.nivel">
                <button type="button" class="as__fila" [class.as__fila--doc]="f.nodo.es_documento" [class.as__fila--elegida]="f.nodo.id === elegido()"
                        (click)="tocar(f.nodo)">
                  <mat-icon class="as__ico" aria-hidden="true">
                    {{ f.nodo.es_documento ? 'picture_as_pdf' : (f.abierto ? 'folder_open' : 'folder') }}</mat-icon>
                  <span class="as__nombre">{{ f.nodo.nombre }}</span>
                  @if (f.nodo.es_documento) {
                    @if (f.nodo.procedencia === 'TUAPO') { <span class="as__tuapo" title="Nació en TuApo y se guardó en Sevenet">TuApo</span> }
                    @if (f.nodo.tipo_sevenet) { <span class="as__tipo">{{ f.nodo.tipo_sevenet }}</span> }
                    @if (f.nodo.fase) { <span class="as__fase">{{ fase$(f.nodo.fase) }}</span> }
                  } @else {
                    <span class="as__n" [attr.title]="numero(f.nodo.n_hijos) + ' elementos'">{{ numero(f.nodo.n_hijos) }}</span>
                  }
                  @if (f.cargando) { <mat-icon class="as__giro" aria-label="Cargando">progress_activity</mat-icon> }
                </button>
              </li>
          } @else if (f.tipo === 'mas') {
              <li role="none" [style.--nivel]="f.nivel">
                <button mat-button type="button" class="as__mas" [disabled]="f.cargando" (click)="cargar(f.padre, true)">
                  {{ f.cargando ? 'Cargando…' : 'Cargar más' }}
                  <span class="as__cuenta">({{ numero(f.cargados) }}@if (f.total != null) { de {{ numero(f.total) }}})</span></button>
              </li>
          } @else {
              <li role="none" class="as__aviso" [class.as__aviso--error]="f.error" [style.--nivel]="f.nivel">
                {{ f.texto }}
                @if (f.error) { <button mat-button type="button" (click)="cargar(f.padre, false)">Reintentar</button> }
              </li>
          }
        }
      </ul>
    </div>`,
  styles: [`
    :host { display: block; min-width: 0; }
    .as { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
    .as__barra { display: flex; gap: 8px; align-items: center; }
    .as__barra mat-form-field { flex: 1 1 auto; min-width: 0; }
    .as__lista { list-style: none; margin: 0; padding: 4px; max-height: 70vh; overflow: auto; border: 1px solid var(--border);
      border-radius: var(--r-md, 14px); background: var(--surface); }
    li { padding-left: calc(var(--nivel, 0) * 14px); }
    .as__fila { display: flex; align-items: center; gap: 6px; width: 100%; min-height: 34px !important; padding: 4px 8px; border: 0; border-radius: 8px;
      background: none; color: var(--text); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
    .as__fila:hover { background: var(--surface-3); }
    .as__fila:focus-visible { outline: 2px solid var(--primary); outline-offset: -2px; }
    .as__fila--elegida { background: var(--violet-bg); color: var(--violet-fg); }
    .as__ico { flex: none; width: 18px; height: 18px; font-size: 18px; color: var(--muted); }
    .as__fila--doc .as__ico { color: var(--violet-fg); }
    .as__nombre { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .as__n, .as__fase, .as__tipo { flex: none; font-size: 11px; font-weight: 700; padding: 1px 6px; border-radius: 999px;
      background: var(--surface-3); color: var(--text-2); font-variant-numeric: tabular-nums; }
    .as__tipo { max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .as__mas { min-height: 32px !important; margin-left: 24px; }
    .as__tuapo { flex: none; font-size: 11px; font-weight: 700; padding: 1px 6px; border-radius: 999px; background: var(--info-bg); color: var(--info-fg); }
    .as__cuenta { margin-left: 4px; font-size: 12px; color: var(--muted); font-weight: 500; }
    .as__aviso { margin-left: 24px; font-size: 12.5px; color: var(--muted); padding: 4px 8px; }
    .as__aviso--error { color: var(--danger-fg); }
    .as__giro { width: 16px; height: 16px; font-size: 16px; animation: giro 1s linear infinite; }
    @keyframes giro { to { transform: rotate(360deg); } }
    @media (max-width: 600px) { .as__tipo { display: none; } }
  `],
})
export class ArbolSevenetComponent implements OnInit {
  private readonly api = inject(SevenetService);

  readonly elegido = input<number | null>(null);
  readonly elegir = output<NodoSevenet>();

  readonly fases = FASES;
  readonly fase = signal<string | null>(null);
  readonly ramas = signal<ReadonlyMap<ClaveRama, Rama>>(new Map());
  readonly abiertos = signal<ReadonlySet<number>>(new Set());
  readonly filas = computed(() => aplanarArbol(this.ramas(), this.abiertos()));
  readonly numero = numero;
  readonly fase$ = textoFase;

  ngOnInit(): void { this.cargar('raiz', false); }

  reiniciar(): void {
    this.ramas.set(new Map());
    this.abiertos.set(new Set());
    this.cargar('raiz', false);
  }

  cambiarFase(f: string | null): void { this.fase.set(f); this.reiniciar(); }

  tocar(n: NodoSevenet): void {
    if (n.es_documento) { this.elegir.emit(n); return; }
    const abierto = this.abiertos().has(n.id);
    this.abiertos.update(s => { const x = new Set(s); abierto ? x.delete(n.id) : x.add(n.id); return x; });
    if (!abierto && !this.ramas().has(n.id)) this.cargar(n.id, false);
  }

  cargar(padre: ClaveRama, mas: boolean): void {
    const previa = this.ramas().get(padre);
    if (previa?.cargando) return;
    const base: Rama = mas && previa ? previa : { items: [], siguiente: null, total: null, cargando: false, error: null };
    this.poner(padre, { ...base, cargando: true, error: null });
    this.api.arbol(padre, this.fase(), mas ? base.siguiente : null, LIMITE).subscribe({
      next: p => this.poner(padre, { items: [...base.items, ...p.items], siguiente: p.siguiente, total: p.total ?? base.total, cargando: false, error: null }),
      error: e => this.poner(padre, { ...base, cargando: false, error: mensajeError(e, 'No se pudo abrir esta carpeta.') }),
    });
  }

  private poner(clave: ClaveRama, rama: Rama): void {
    this.ramas.update(m => { const x = new Map(m); x.set(clave, rama); return x; });
  }
}
