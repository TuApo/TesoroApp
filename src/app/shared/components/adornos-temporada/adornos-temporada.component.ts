import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';

import { TemporadaService } from '../../../core/services/temporada.service';
import { detectarGama, movimientoReducido } from '../../../core/utils/gama-dispositivo';
import { DestellosOro } from './destellos-oro';

/** Televisor de la sala, kiosco, parlante y cámara: ninguna temporada se pinta encima. */
const RUTAS_SIN_ADORNOS = /^\/(pantalla|kiosco|parlante|escaner-documento|campo\/qr)(\/|\?|$)/;
/** Nómina, formularios y video: queda la guirnalda del borde, sin polvo sobre el contenido. */
const RUTAS_SIN_LIENZO = /\/(nomina|formularios[^/?]*|reuniones|capacitaciones|comunicaciones)(\/|\?|$)/;
/** El contenido religioso solo existe puertas adentro: nunca en pantallas públicas ni de clientes. */
const RUTAS_CON_RELIGIOSO = /^\/dashboard(\/|\?|$)/;

/** EconomiAPP pinta su propia guirnalda bajo la barra y apaga los adornos desde «Mi cuenta». */
const RUTAS_ECONOMIAPP = /^\/economiapp(\/|\?|$)/;

/** La app enruta por hash: leerlo evita un destello de adornos en el televisor antes de la primera navegación. */
const rutaInicial = (): string => (typeof location !== 'undefined' && location.hash.startsWith('#/') ? location.hash.slice(1) : '/');

/**
 * Adornos animados de la temporada, encima de toda la plataforma y sin estorbar: la capa no
 * recibe clics (pointer-events: none) salvo su control visible (calabaza, Estrella), con el
 * que cada persona apaga los adornos (la paleta de colores se queda). Con «reducir
 * movimiento» del sistema no se anima nada. Cada temporada es un bloque del template.
 */
@Component({
  selector: 'app-adornos-temporada',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (halloween()) {
      <div class="capa" aria-hidden="true" data-html2canvas-ignore>
        <svg class="murcielago m1" viewBox="0 0 64 30"><path d="M32 9c-1.6-3.2-3.4-5-5.2-5.6.7 2.3.2 4.1-1.2 5C22.4 5.6 15.6 4 8 6.6c3.7 1.5 6.1 4.8 6.4 8.6 2.8-1.7 6.5-1.8 9.4.1.8-2.2 2.6-3.6 4.6-4 .8 1.3 2.2 2.1 3.6 2.1s2.8-.8 3.6-2.1c2 .4 3.8 1.8 4.6 4 2.9-1.9 6.6-1.8 9.4-.1.3-3.8 2.7-7.1 6.4-8.6-7.6-2.6-14.4-1-17.6 2.4-1.4-.9-1.9-2.7-1.2-5C35.4 4 33.6 5.8 32 9z"/></svg>
        <svg class="murcielago m2" viewBox="0 0 64 30"><path d="M32 9c-1.6-3.2-3.4-5-5.2-5.6.7 2.3.2 4.1-1.2 5C22.4 5.6 15.6 4 8 6.6c3.7 1.5 6.1 4.8 6.4 8.6 2.8-1.7 6.5-1.8 9.4.1.8-2.2 2.6-3.6 4.6-4 .8 1.3 2.2 2.1 3.6 2.1s2.8-.8 3.6-2.1c2 .4 3.8 1.8 4.6 4 2.9-1.9 6.6-1.8 9.4-.1.3-3.8 2.7-7.1 6.4-8.6-7.6-2.6-14.4-1-17.6 2.4-1.4-.9-1.9-2.7-1.2-5C35.4 4 33.6 5.8 32 9z"/></svg>
        <svg class="murcielago m3" viewBox="0 0 64 30"><path d="M32 9c-1.6-3.2-3.4-5-5.2-5.6.7 2.3.2 4.1-1.2 5C22.4 5.6 15.6 4 8 6.6c3.7 1.5 6.1 4.8 6.4 8.6 2.8-1.7 6.5-1.8 9.4.1.8-2.2 2.6-3.6 4.6-4 .8 1.3 2.2 2.1 3.6 2.1s2.8-.8 3.6-2.1c2 .4 3.8 1.8 4.6 4 2.9-1.9 6.6-1.8 9.4-.1.3-3.8 2.7-7.1 6.4-8.6-7.6-2.6-14.4-1-17.6 2.4-1.4-.9-1.9-2.7-1.2-5C35.4 4 33.6 5.8 32 9z"/></svg>

        <svg class="telarana" viewBox="0 0 120 120">
          <g fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round">
            <path d="M120 0 L0 0 M120 0 L0 40 M120 0 L18 92 M120 0 L60 118 M120 0 L104 120"/>
            <path d="M96 0 Q100 12 108 20 Q112 10 120 6"/>
            <path d="M72 0 Q78 20 94 36 Q104 22 120 14"/>
            <path d="M46 0 Q56 30 80 52 Q96 34 120 24"/>
            <path d="M22 0 Q34 40 66 68 Q88 46 120 34"/>
          </g>
        </svg>
        <span class="hilo"><span class="arana">
          <svg viewBox="0 0 40 40"><g stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none">
            <path d="M14 16 L4 10 M14 20 L2 20 M14 24 L4 30 M16 27 L10 36 M26 16 L36 10 M26 20 L38 20 M26 24 L36 30 M24 27 L30 36"/></g>
            <ellipse cx="20" cy="21" rx="7" ry="8" fill="currentColor"/><circle cx="20" cy="12" r="5" fill="currentColor"/>
            <circle cx="18" cy="11" r="1.2" fill="#F97316"/><circle cx="22" cy="11" r="1.2" fill="#F97316"/></svg>
        </span></span>

        <svg class="fantasma" viewBox="0 0 60 70">
          <path d="M30 4C16 4 8 15 8 28v34l7-6 7 6 8-6 8 6 7-6 7 6V28C52 15 44 4 30 4z" fill="#F8FAFC"/>
          <ellipse cx="22" cy="28" rx="4" ry="6" fill="#1E1B4B"/><ellipse cx="38" cy="28" rx="4" ry="6" fill="#1E1B4B"/>
          <ellipse cx="30" cy="42" rx="4" ry="3" fill="#1E1B4B" opacity=".7"/>
        </svg>
      </div>
      <button type="button" class="calabaza" data-html2canvas-ignore (click)="ocultar()" title="Ocultar adornos de Halloween" aria-label="Ocultar adornos de Halloween">
        <svg viewBox="0 0 64 60">
          <path d="M30 6c0-3 2-5 5-5 1 2 0 4-2 6" fill="none" stroke="#4D7C0F" stroke-width="4" stroke-linecap="round"/>
          <ellipse cx="20" cy="34" rx="15" ry="22" fill="#EA580C"/><ellipse cx="44" cy="34" rx="15" ry="22" fill="#EA580C"/>
          <ellipse cx="32" cy="34" rx="16" ry="24" fill="#F97316"/>
          <path class="cara" d="M18 28l7-7 4 7zM35 28l4-7 7 7zM16 40c5 6 27 6 32 0l-4 2-3-3-3 4-3-3-3 3-3-4-3 3z" fill="#FDE047"/>
        </svg>
      </button>
    }

    @if (navidad()) {
      @if (adornosEncendidos()) {
        <div class="nav-capa" aria-hidden="true" data-html2canvas-ignore>
          <div class="nav-guirnalda">
            <span class="nav-guirnalda__luz nav-guirnalda__luz--1"></span>
            <span class="nav-guirnalda__luz nav-guirnalda__luz--2"></span>
            <span class="nav-guirnalda__luz nav-guirnalda__luz--3"></span>
          </div>
          @if (conDestellos()) {
            <canvas #lienzo class="nav-destellos"></canvas>
          }
        </div>
      }

      <button #estrella type="button" class="nav-estrella" [class.nav-estrella--apagada]="!adornosEncendidos()"
        data-html2canvas-ignore title="Opciones de Navidad" aria-label="Opciones de Navidad" aria-haspopup="dialog"
        aria-controls="nav-panel-temporada" [attr.aria-expanded]="panelAbierto()"
        (click)="alternarPanel()" (keydown.escape)="cerrarPanel(true)">
        <span class="nav-estrella__halo"></span>
        <svg viewBox="0 0 64 64" aria-hidden="true">
          <defs>
            <radialGradient id="nav-oro" cx="50%" cy="44%" r="55%">
              <stop offset="0" stop-color="#FFF6DC"/><stop offset=".35" stop-color="#F0CE86"/><stop offset="1" stop-color="#D9A441"/>
            </radialGradient>
          </defs>
          <circle cx="32" cy="30" r="20" fill="#082419" stroke="#E8BC63" stroke-opacity=".55"/>
          <path d="M32 2L33.8 23.8L40.8 19.2L36.2 26.2L56 28L36.2 29.8L40.8 36.8L33.8 32.2L32 62L30.2 32.2L23.2 36.8L27.8 29.8L8 28L27.8 26.2L23.2 19.2L30.2 23.8Z"
            fill="url(#nav-oro)" stroke="#7A5512" stroke-width=".6" stroke-linejoin="round"/>
        </svg>
      </button>

      @if (panelAbierto()) {
        <div #panel id="nav-panel-temporada" class="nav-panel" role="dialog" aria-label="Opciones de Navidad"
          data-html2canvas-ignore (keydown.escape)="cerrarPanel(true)">
          <h2 class="nav-panel__titulo">Navidad</h2>
          <button type="button" role="switch" class="nav-interruptor" [attr.aria-checked]="adornosEncendidos()"
            (click)="ponerAdornos(!adornosEncendidos())">
            <span class="nav-interruptor__texto">
              <strong>Adornos de Navidad</strong>
              <small>Guirnalda y destellos sobre la pantalla.</small>
            </span>
            <span class="nav-interruptor__pista"><span class="nav-interruptor__perilla"></span></span>
          </button>
          @if (muestraReligioso()) {
            <button type="button" role="switch" class="nav-interruptor" [attr.aria-checked]="religioso()"
              (click)="ponerReligioso(!religioso())">
              <span class="nav-interruptor__texto">
                <strong>Contenido religioso</strong>
                <small>Versículo del día y música de la novena. Esta elección solo queda en este equipo.</small>
              </span>
              <span class="nav-interruptor__pista"><span class="nav-interruptor__perilla"></span></span>
            </button>
          }
        </div>
      }
    }
  `,
  styles: [`
    :host { display: contents; }
    /* Por encima de las barras fijas (z 40) para que nada quede cortado; por debajo de diálogos. */
    .capa { position: fixed; inset: 0; pointer-events: none; z-index: 45; overflow: hidden; }
    .murcielago { position: absolute; left: -80px; width: 34px; height: 16px; fill: #1E0B3B; opacity: .75;
      animation: volar 26s linear infinite, aletear .35s ease-in-out infinite alternate; transform-origin: center;
      filter: drop-shadow(0 2px 3px rgba(30, 11, 59, .25)); }
    :host-context(html[data-theme='dark']) .murcielago { fill: #C4B5FD; opacity: .6; }
    .m1 { top: 9%; animation-delay: 0s, 0s; }
    .m2 { top: 18%; width: 24px; height: 12px; animation-duration: 33s, .3s; animation-delay: -12s, 0s; }
    .m3 { top: 4%; width: 28px; height: 13px; animation-duration: 41s, .4s; animation-delay: -27s, 0s; }
    @keyframes volar {
      0% { transform: translate(0, 0); } 25% { transform: translate(28vw, 26px); } 50% { transform: translate(56vw, -10px); }
      75% { transform: translate(84vw, 22px); } 100% { transform: translate(calc(100vw + 160px), 0); }
    }
    @keyframes aletear { from { scale: 1 1; } to { scale: 1 .45; } }
    .telarana { position: absolute; top: 0; right: 0; width: 96px; height: 96px; color: #7C3AED; opacity: .26; }
    :host-context(html[data-theme='dark']) .telarana { color: #DDD6FE; opacity: .2; }
    /* La araña cuelga en el borde derecho, en el margen: no tapa el carrito ni el avatar. */
    .hilo { position: absolute; top: 0; right: 10px; width: 1px; height: 70px; background: rgba(124, 58, 237, .45);
      transform-origin: top center; animation: colgar 7s ease-in-out infinite; }
    .arana { position: absolute; bottom: -16px; left: -10px; width: 20px; height: 20px; color: #1E0B3B; }
    :host-context(html[data-theme='dark']) .arana { color: #E9D5FF; }
    .arana svg { width: 100%; height: 100%; }
    @keyframes colgar { 0%, 100% { height: 74px; rotate: -3deg; } 50% { height: 128px; rotate: 3deg; } }
    .fantasma { position: absolute; right: 6%; bottom: -90px; width: 44px; height: 52px; opacity: 0; filter: drop-shadow(0 6px 12px rgba(30, 11, 59, .25));
      animation: flotar 44s ease-in-out infinite; animation-delay: 6s; }
    @keyframes flotar {
      0%, 70% { transform: translate(0, 0); opacity: 0; } 74% { opacity: .9; }
      86% { transform: translate(-40px, -46vh); opacity: .85; } 100% { transform: translate(-10px, -80vh); opacity: 0; }
    }
    .calabaza { position: fixed; left: 12px; bottom: calc(12px + env(safe-area-inset-bottom)); z-index: 46; width: 46px; height: 46px;
      min-height: 46px !important; padding: 0; margin: 0 !important; border: 0; background: none; cursor: pointer;
      filter: drop-shadow(0 4px 10px rgba(234, 88, 12, .45)); animation: rebotar 3.2s ease-in-out infinite;
      transition: left .25s ease, opacity .25s ease; }
    .calabaza svg { width: 100%; height: 100%; }
    .calabaza .cara { animation: brillar 2.4s ease-in-out infinite; }
    .calabaza:hover { scale: 1.08; }
    @keyframes rebotar { 0%, 100% { translate: 0 0; } 50% { translate: 0 -4px; } }
    @keyframes brillar { 0%, 100% { fill: #FDE047; } 50% { fill: #FEF9C3; } 60% { fill: #FACC15; } }

    /* Celular: menos es más. Dos murciélagos pequeños cruzando arriba; la telaraña y la araña
       se quitan (arriba a la derecha están los botones) y la calabaza asoma del borde
       izquierdo, a media altura, sin tapar tarjetas. */
    @media (max-width: 700px) {
      .m3, .fantasma, .telarana, .hilo { display: none; }
      .m1 { top: 3%; width: 26px; height: 12px; animation-duration: 30s, .35s; }
      .m2 { top: 12%; width: 18px; height: 9px; animation-duration: 38s, .3s; }
      .calabaza { width: 36px; height: 36px; min-height: 36px !important; left: -12px; opacity: .9;
        bottom: auto; top: 58%; animation: asomar 5s ease-in-out infinite; }
      .calabaza:active { left: 4px; opacity: 1; }
      /* En EconomiAPP los adornos se apagan desde «Mi cuenta»; los banderines de la barra hacen la fiesta. */
      :host-context(html[data-app='economiapp']) .calabaza { display: none; }
    }
    @keyframes asomar { 0%, 100% { rotate: 12deg; } 50% { rotate: 22deg; translate: 3px 0; } }
    @media (prefers-reduced-motion: reduce) {
      .murcielago, .fantasma { display: none; }
      .hilo, .calabaza, .calabaza .cara { animation: none; }
    }
    @media print { .capa, .calabaza { display: none; } }
  `, `
    /* ── Navidad: «La luz que llega» ── */
    /* La barra y el menú lateral llegan hasta z 151: el borde superior es de la guirnalda; los diálogos (1000) siguen encima. */
    .nav-capa { position: fixed; inset: 0; pointer-events: none; z-index: 152; overflow: hidden; }
    /* Mosaico de fondo y solo opacidad animada: cuatro capas de composición, sin repintar bombillos. */
    .nav-guirnalda, .nav-guirnalda__luz { position: absolute; left: 0; right: 0; height: 32px; background-repeat: repeat-x; background-size: 200px 32px; }
    .nav-guirnalda { top: env(safe-area-inset-top, 0px); background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 240 38'%3E%3Cpath d='M0 1Q120.0 29 240 1' fill='none' stroke='%230E3B2C' stroke-width='1.4'/%3E%3Crect x='18.4' y='5.3' width='3.2' height='3' fill='%230E3B2C'/%3E%3Cellipse cx='20' cy='12.7' rx='3.2' ry='4.6' fill='%23D9A441'/%3E%3Crect x='58.4' y='11.5' width='3.2' height='3' fill='%230E3B2C'/%3E%3Cellipse cx='60' cy='18.9' rx='3.2' ry='4.6' fill='%23F0CE86'/%3E%3Crect x='98.4' y='14.6' width='3.2' height='3' fill='%230E3B2C'/%3E%3Cellipse cx='100' cy='22.0' rx='3.2' ry='4.6' fill='%23B3202C'/%3E%3Crect x='138.4' y='14.6' width='3.2' height='3' fill='%230E3B2C'/%3E%3Cellipse cx='140' cy='22.0' rx='3.2' ry='4.6' fill='%23D9A441'/%3E%3Crect x='178.4' y='11.5' width='3.2' height='3' fill='%230E3B2C'/%3E%3Cellipse cx='180' cy='18.9' rx='3.2' ry='4.6' fill='%23146C43'/%3E%3Crect x='218.4' y='5.3' width='3.2' height='3' fill='%230E3B2C'/%3E%3Cellipse cx='220' cy='12.7' rx='3.2' ry='4.6' fill='%23F0CE86'/%3E%3C/svg%3E"); }
    :host-context(html[data-theme='dark']) .nav-guirnalda { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 240 38'%3E%3Cpath d='M0 1Q120.0 29 240 1' fill='none' stroke='%23C8953A' stroke-width='1.4'/%3E%3Crect x='18.4' y='5.3' width='3.2' height='3' fill='%23C8953A'/%3E%3Cellipse cx='20' cy='12.7' rx='3.2' ry='4.6' fill='%23D9A441'/%3E%3Crect x='58.4' y='11.5' width='3.2' height='3' fill='%23C8953A'/%3E%3Cellipse cx='60' cy='18.9' rx='3.2' ry='4.6' fill='%23F0CE86'/%3E%3Crect x='98.4' y='14.6' width='3.2' height='3' fill='%23C8953A'/%3E%3Cellipse cx='100' cy='22.0' rx='3.2' ry='4.6' fill='%23E0525E'/%3E%3Crect x='138.4' y='14.6' width='3.2' height='3' fill='%23C8953A'/%3E%3Cellipse cx='140' cy='22.0' rx='3.2' ry='4.6' fill='%23D9A441'/%3E%3Crect x='178.4' y='11.5' width='3.2' height='3' fill='%23C8953A'/%3E%3Cellipse cx='180' cy='18.9' rx='3.2' ry='4.6' fill='%235FCF9B'/%3E%3Crect x='218.4' y='5.3' width='3.2' height='3' fill='%23C8953A'/%3E%3Cellipse cx='220' cy='12.7' rx='3.2' ry='4.6' fill='%23F0CE86'/%3E%3C/svg%3E"); }
    .nav-guirnalda__luz { top: 0; display: block; will-change: opacity; }
    .nav-guirnalda__luz--1 { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 240 38'%3E%3Cdefs%3E%3CradialGradient id='g0'%3E%3Cstop offset='0' stop-color='%23F2C14E' stop-opacity='.75'/%3E%3Cstop offset='1' stop-color='%23F2C14E' stop-opacity='0'/%3E%3C/radialGradient%3E%3CradialGradient id='g1'%3E%3Cstop offset='0' stop-color='%23F2C14E' stop-opacity='.75'/%3E%3Cstop offset='1' stop-color='%23F2C14E' stop-opacity='0'/%3E%3C/radialGradient%3E%3C/defs%3E%3Ccircle cx='20' cy='12.7' r='11' fill='url(%23g0)'/%3E%3Cellipse cx='20' cy='12.7' rx='2.6' ry='3.9' fill='%23FFF3CF'/%3E%3Ccircle cx='140' cy='22.0' r='11' fill='url(%23g1)'/%3E%3Cellipse cx='140' cy='22.0' rx='2.6' ry='3.9' fill='%23FFF3CF'/%3E%3C/svg%3E"); animation: nav-encender .9s ease-out both, nav-titilar 3.4s ease-in-out 1s infinite alternate; }
    .nav-guirnalda__luz--2 { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 240 38'%3E%3Cdefs%3E%3CradialGradient id='g0'%3E%3Cstop offset='0' stop-color='%23FFE3A3' stop-opacity='.75'/%3E%3Cstop offset='1' stop-color='%23FFE3A3' stop-opacity='0'/%3E%3C/radialGradient%3E%3CradialGradient id='g1'%3E%3Cstop offset='0' stop-color='%235FCF9B' stop-opacity='.75'/%3E%3Cstop offset='1' stop-color='%235FCF9B' stop-opacity='0'/%3E%3C/radialGradient%3E%3C/defs%3E%3Ccircle cx='60' cy='18.9' r='11' fill='url(%23g0)'/%3E%3Cellipse cx='60' cy='18.9' rx='2.6' ry='3.9' fill='%23FFF3CF'/%3E%3Ccircle cx='180' cy='18.9' r='11' fill='url(%23g1)'/%3E%3Cellipse cx='180' cy='18.9' rx='2.6' ry='3.9' fill='%23FFF3CF'/%3E%3C/svg%3E"); animation: nav-encender .9s ease-out .25s both, nav-titilar 4.3s ease-in-out 1.25s infinite alternate; }
    .nav-guirnalda__luz--3 { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 240 38'%3E%3Cdefs%3E%3CradialGradient id='g0'%3E%3Cstop offset='0' stop-color='%23E0525E' stop-opacity='.75'/%3E%3Cstop offset='1' stop-color='%23E0525E' stop-opacity='0'/%3E%3C/radialGradient%3E%3CradialGradient id='g1'%3E%3Cstop offset='0' stop-color='%23FFE3A3' stop-opacity='.75'/%3E%3Cstop offset='1' stop-color='%23FFE3A3' stop-opacity='0'/%3E%3C/radialGradient%3E%3C/defs%3E%3Ccircle cx='100' cy='22.0' r='11' fill='url(%23g0)'/%3E%3Cellipse cx='100' cy='22.0' rx='2.6' ry='3.9' fill='%23FFF3CF'/%3E%3Ccircle cx='220' cy='12.7' r='11' fill='url(%23g1)'/%3E%3Cellipse cx='220' cy='12.7' rx='2.6' ry='3.9' fill='%23FFF3CF'/%3E%3C/svg%3E"); animation: nav-encender .9s ease-out .5s both, nav-titilar 5.2s ease-in-out 1.5s infinite alternate; }
    @keyframes nav-encender { from { opacity: 0; } to { opacity: 1; } }
    @keyframes nav-titilar { from { opacity: 1; } to { opacity: .3; } }
    .nav-destellos { position: absolute; top: 0; left: 0; width: 100%; height: 220px; }

    .nav-estrella { position: fixed; left: 12px; bottom: calc(12px + env(safe-area-inset-bottom)); z-index: 46; width: 54px; height: 54px;
      min-height: 54px !important; padding: 0; margin: 0 !important; border: 0; background: none; cursor: pointer; border-radius: 50%; }
    .nav-estrella svg { position: relative; display: block; width: 100%; height: 100%; }
    .nav-estrella__halo { position: absolute; inset: -14px; border-radius: 50%; pointer-events: none; will-change: opacity;
      background: radial-gradient(circle, rgba(232, 188, 99, .6), rgba(232, 188, 99, 0) 68%); animation: nav-respirar 5s ease-in-out infinite alternate; }
    @keyframes nav-respirar { from { opacity: .35; } to { opacity: 1; } }
    .nav-estrella:hover svg { transform: scale(1.06); }
    .nav-estrella:focus-visible { outline: 2px solid var(--link); outline-offset: 2px; }
    .nav-estrella--apagada { opacity: .7; }
    .nav-estrella--apagada .nav-estrella__halo { display: none; }

    /* Noche fija en ambos temas: el panel es una ventana al alumbrado, no una tarjeta más. */
    .nav-panel { position: fixed; left: 12px; bottom: calc(76px + env(safe-area-inset-bottom)); z-index: 47; width: 310px; max-width: calc(100vw - 24px);
      padding: 14px 16px 6px; border-radius: 14px; background: #082419; color: #FBF7EE; border: 1px solid rgba(232, 188, 99, .4);
      box-shadow: 0 16px 40px rgba(5, 23, 15, .45); }
    .nav-panel__titulo { margin: 0 0 4px; font-size: 15px; font-weight: 800; letter-spacing: .01em; color: #E8BC63; }
    .nav-interruptor { display: flex; align-items: center; justify-content: space-between; gap: 14px; width: 100%; min-height: 56px; margin: 0; padding: 10px 0;
      background: none; border: 0; border-top: 1px solid rgba(251, 247, 238, .14); border-radius: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .nav-interruptor:focus-visible { outline: 2px solid #F0CE86; outline-offset: 2px; border-radius: 6px; }
    .nav-interruptor__texto strong { display: block; font-size: 13.5px; font-weight: 700; color: #FBF7EE; }
    .nav-interruptor__texto small { display: block; margin-top: 2px; font-size: 12px; line-height: 1.35; color: #C9D8CC; }
    .nav-interruptor__pista { position: relative; flex: none; width: 40px; height: 22px; border-radius: 11px; border: 1.5px solid #8FA69A; transition: background .15s ease, border-color .15s ease; }
    .nav-interruptor__perilla { position: absolute; top: 3px; left: 3px; width: 13px; height: 13px; border-radius: 50%; background: #C9D8CC; transition: transform .15s ease, background .15s ease; }
    .nav-interruptor[aria-checked='true'] .nav-interruptor__pista { background: #E8BC63; border-color: #E8BC63; }
    .nav-interruptor[aria-checked='true'] .nav-interruptor__perilla { background: #082419; transform: translateX(18px); }

    @media (max-width: 700px) {
      .nav-guirnalda, .nav-guirnalda__luz { height: 24px; background-size: 150px 24px; }
      .nav-destellos { height: 140px; }
      .nav-estrella { width: 40px; height: 40px; min-height: 40px !important; left: -4px; bottom: auto; top: 58%; }
      .nav-panel { left: 12px; right: 12px; width: auto; bottom: calc(16px + env(safe-area-inset-bottom)); }
    }
    @media (prefers-reduced-motion: reduce) {
      .nav-guirnalda__luz { animation: none; opacity: .85; }
      .nav-estrella__halo { animation: none; opacity: .7; }
      .nav-interruptor__pista, .nav-interruptor__perilla { transition: none; }
    }
    @media print { .nav-capa, .nav-estrella, .nav-panel { display: none; } }
  `],
})
export class AdornosTemporadaComponent {
  private readonly temporada = inject(TemporadaService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly destruir = inject(DestroyRef);
  private readonly lienzo = viewChild<ElementRef<HTMLCanvasElement>>('lienzo');
  private readonly estrella = viewChild<ElementRef<HTMLButtonElement>>('estrella');
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private readonly ruta = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: rutaInicial() },
  );
  private readonly reducido = signal(movimientoReducido());
  private readonly pantallaLibre = computed(() => !RUTAS_SIN_ADORNOS.test(this.ruta()));

  readonly halloween = computed(() => this.pantallaLibre() && this.temporada.clave() === 'halloween' && this.temporada.adornos());
  readonly navidad = computed(() => this.pantallaLibre() && !RUTAS_ECONOMIAPP.test(this.ruta()) && this.temporada.clave() === 'navidad');
  readonly adornosEncendidos = this.temporada.adornos;
  readonly religioso = this.temporada.religioso;
  readonly conDestellos = computed(() => this.navidad() && this.adornosEncendidos() && !this.reducido() && !RUTAS_SIN_LIENZO.test(this.ruta()));
  readonly muestraReligioso = computed(() => RUTAS_CON_RELIGIOSO.test(this.ruta()));
  readonly panelAbierto = signal(false);

  private readonly alPresionarFuera = (e: PointerEvent) => {
    const objetivo = e.target as Node;
    if (!this.panel()?.nativeElement.contains(objetivo) && !this.estrella()?.nativeElement.contains(objetivo)) this.cerrarPanel(false);
  };

  constructor() {
    effect((alLimpiar) => {
      const lienzo = this.lienzo()?.nativeElement;
      if (!lienzo) return;
      const destellos = new DestellosOro(lienzo, detectarGama());
      destellos.iniciar();
      alLimpiar(() => destellos.destruir());
    });

    if (typeof matchMedia === 'function') {
      const consulta = matchMedia('(prefers-reduced-motion: reduce)');
      const alCambiar = (e: MediaQueryListEvent) => this.reducido.set(e.matches);
      consulta.addEventListener('change', alCambiar);
      this.destruir.onDestroy(() => consulta.removeEventListener('change', alCambiar));
    }
    this.destruir.onDestroy(() => document.removeEventListener('pointerdown', this.alPresionarFuera));
  }

  ocultar(): void { this.temporada.ponerAdornos(false); }
  ponerAdornos(si: boolean): void { this.temporada.ponerAdornos(si); }
  ponerReligioso(si: boolean): void { this.temporada.ponerReligioso(si); }

  alternarPanel(): void {
    if (this.panelAbierto()) {
      this.cerrarPanel(false);
      return;
    }
    this.panelAbierto.set(true);
    document.addEventListener('pointerdown', this.alPresionarFuera);
    afterNextRender(() => this.panel()?.nativeElement.querySelector('button')?.focus(), { injector: this.injector });
  }

  cerrarPanel(devolverFoco: boolean): void {
    if (!this.panelAbierto()) return;
    this.panelAbierto.set(false);
    document.removeEventListener('pointerdown', this.alPresionarFuera);
    if (devolverFoco) this.estrella()?.nativeElement.focus();
  }
}
