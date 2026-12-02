import { APP_INITIALIZER, ApplicationConfig, DEFAULT_CURRENCY_CODE, LOCALE_ID, provideZoneChangeDetection } from '@angular/core';
import { MAT_FORM_FIELD_DEFAULT_OPTIONS } from '@angular/material/form-field';
import { provideRouter, withComponentInputBinding, withHashLocation } from '@angular/router';
import { routes } from './app.routes';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { provideAnimations } from '@angular/platform-browser/animations';
import { interceptor } from './core/interceptors/auth.interceptor';
import { offlineInterceptor } from './core/interceptors/offline.interceptor';
import { reintento429Interceptor } from './core/interceptors/reintento-429.interceptor';
import { nodoInterceptor } from './core/turnos-api-base/nodo.interceptor';
import { actividadInterceptor } from './core/actividad/actividad.interceptor';
import { OfflineSyncService } from './core/services/offline-sync.service';
import { PipelinePreloadService } from './core/services/pipeline-preload.service';

/**
 * Electron-specific config: always uses HashLocationStrategy.
 * Hash routing (/#/dashboard) is required for file:// protocol;
 * without it, Ctrl+R reloads a non-existent filesystem path.
 */
export const appConfig: ApplicationConfig = {
  providers: [
    { provide: LOCALE_ID, useValue: 'es-CO' },
    { provide: DEFAULT_CURRENCY_CODE, useValue: 'COP' },
    // Densidad compacta (theme/densidad.css): el campo no reserva el renglón de
    // ayuda/error vacío bajo cada caja; aparece solo cuando hay algo que decir.
    { provide: MAT_FORM_FIELD_DEFAULT_OPTIONS, useValue: { subscriptSizing: 'dynamic' } },
    provideZoneChangeDetection({ eventCoalescing: true }),
    // Sin withComponentInputBinding el `input.required` de pantalla-sala lanza NG0950 y el televisor
    // queda en blanco: el `:codigo` de la ruta nunca llega al componente.
    provideRouter(routes, withHashLocation(), withComponentInputBinding()),
    provideHttpClient(
      withFetch(),
      // nodoInterceptor antes del offline: marca lo que no debe caer en la cola.
      withInterceptors([interceptor, nodoInterceptor, reintento429Interceptor, offlineInterceptor, actividadInterceptor])
    ),
    provideAnimations(),
    // Instancia temprana: el sync escucha isOnline$ y procesa la cola SQLite
    // al recuperar red; sin esto la cola crecería pero no se vaciaría.
    {
      provide: APP_INITIALIZER,
      useFactory: () => () => {},
      deps: [OfflineSyncService, PipelinePreloadService],
      multi: true,
    },
  ],
};