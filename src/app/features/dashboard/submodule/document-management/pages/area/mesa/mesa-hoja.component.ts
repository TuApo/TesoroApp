import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, effect, inject, input, signal } from '@angular/core';
import { Subscription } from 'rxjs';

import { MesaService } from './mesa.service';

/** Una hoja como imagen. Se pide al entrar en pantalla: un lote de 500 hojas no descarga 500 miniaturas de golpe. */
@Component({
  selector: 'app-mesa-hoja',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (url(); as u) { <img [src]="u" [alt]="'Hoja ' + hoja()" /> }
    @else if (error()) { <span class="aviso" role="alert">Sin imagen</span> }
    @else { <span class="aviso">…</span> }`,
  styles: [`
    :host { display: flex; align-items: center; justify-content: center; width: 100%; min-height: inherit; background: #fff; }
    img { display: block; width: 100%; height: auto; }
    .aviso { padding: 8px; color: #6b778c; font-size: 12px; }
  `],
})
export class MesaHojaComponent implements AfterViewInit, OnDestroy {
  private readonly api = inject(MesaService);
  private readonly el = inject(ElementRef<HTMLElement>);

  readonly archivoId = input.required<number>();
  readonly hoja = input.required<number>();
  readonly dpi = input(40);

  readonly url = signal<string | null>(null);
  readonly error = signal(false);
  private readonly visible = signal(false);
  private obs?: IntersectionObserver;
  private peticion?: Subscription;

  constructor() {
    effect(() => {
      const a = this.archivoId(), n = this.hoja(), d = this.dpi();
      if (this.visible()) this.pintar(a, n, d);
    });
  }

  ngAfterViewInit(): void {
    if (typeof IntersectionObserver === 'undefined') { this.visible.set(true); return; }
    this.obs = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) { this.visible.set(true); this.obs?.disconnect(); } }, { rootMargin: '200px' });
    this.obs.observe(this.el.nativeElement);
  }

  private pintar(a: number, n: number, d: number): void {
    this.peticion?.unsubscribe();
    this.liberar();
    this.error.set(false);
    this.peticion = this.api.hoja(a, n, d).subscribe({
      next: b => this.url.set(URL.createObjectURL(b)),
      error: () => this.error.set(true),
    });
  }

  private liberar(): void {
    const u = this.url();
    if (u) URL.revokeObjectURL(u);
    this.url.set(null);
  }

  ngOnDestroy(): void {
    this.obs?.disconnect();
    this.peticion?.unsubscribe();
    this.liberar();
  }
}
