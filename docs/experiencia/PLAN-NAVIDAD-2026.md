# Plan Navidad 2026 y estándar visual de temporadas

Versión 1 · 2026-11-09. Contrato común de las sesiones. Estándar de audio: [ESTANDAR-SONIDO.md](ESTANDAR-SONIDO.md).
Halloween queda archivado en `frontend/_temporadas-archivo/halloween-2026/` y no se borra: se reactiva por fecha.

## 1. Concepto: «La luz que llega»

Navidad colombiana: la Estrella de Belén, el Día de las Velitas, el alumbrado, el pesebre y la novena. Cálida y de noche, con luz dorada. Evita la nieve como motivo central.

### Paleta

| Rol | Claro | Oscuro |
|---|---|---|
| Primario (`--primary`, `--brand-blue`, `--mat-sys-primary`) | Verde pino `#146C43` | `#5FCF9B` |
| Profundo (`--navy`, `--navy-deep`) | `#0E3B2C` / `#082419` | `#0E3B2C` / `#05170F` |
| Acento (`--lime`, `--lime-dark`) | Dorado vela `#D9A441` / `#A9791F` | `#E8BC63` / `#C8953A` |
| Tinta de acento (`--lime-ink`) | `#7A5512` | `#F0CE86` |
| Fondo (`--bg`) | Crema `#FBF7EE` | Sin cambio |
| Decorativo | Rojo cereza `#B3202C` | `#E0525E` |

En oscuro, `--primary` y `--brand-blue` quedan en `#1F855A`, no en `#5FCF9B`: unas 135 reglas ponen texto blanco sobre `--primary` y con el tono claro el contraste caería a 1,93:1. `--link` y `--mat-sys-primary` sí usan `#5FCF9B`.

**El rojo nunca es primario ni color de botón:** se confundiría con error. Solo va en adornos.
Los tokens semánticos (`ok`, `warn`, `danger`, texto) no se tocan. Contraste mínimo AA en texto y controles.

## 2. Reglas visuales de toda temporada

1. Se reemplazan tokens; las pantallas no llevan colores de temporada escritos a mano.
2. Máximo **una** escena 3D por pantalla, siempre con `import()` diferido.
3. La capa de adornos no recibe clics (`pointer-events: none`), lleva `aria-hidden` y tiene control visible para apagarla (WCAG 2.2.2).
4. `prefers-reduced-motion`: sin canvas ni bucles, imagen estática.
5. Gama: alta (≥ 8 GB y ≥ 8 núcleos) 200–300 partículas; media (≥ 4 GB y ≥ 4 núcleos) 80–120; baja o desconocida 30–40 o estática. Limitar a 30 fps; si el promedio supera 33 ms durante 2 s, reducir a la mitad, y si persiste, detener.
6. Pixel ratio de decoración 1–1,25. Detener en `visibilitychange` y con `IntersectionObserver`.
7. Prohibido `mask-image` y `backdrop-filter` en áreas con scroll (WebView Android). Prohibido `color-mix` en CSS nuevo visible: rompe la captura de `html2canvas`.
8. La capa lleva `data-html2canvas-ignore` y se oculta en `@media print`.
9. **Nunca** sobre: kiosco, pantalla de sala (TV), parlante, carné, documentos imprimibles (`tema-claro-fijo`), video, ni encima de tablas de nómina o formularios.
10. Cero modelos o imágenes de terceros: 3D procedural y arte propio.

## 3. Contenido religioso

El pedido incluye temática de Dios. Se hace, con estas condiciones (Ley 133 de 1994; Corte Constitucional T-073/25):

- Interruptor propio, separado de los adornos, sin pedir motivo.
- Esa elección no se envía al servidor ni aparece en reportes: es dato sensible.
- La **música** religiosa nunca arranca sola ni se ata a tareas, pausas activas o evaluación.
- Pantallas públicas y de clientes quedan sin contenido religioso.
- Constante `RELIGIOSO_POR_DEFECTO` (hoy `true`) en `temporadas.ts`: cambiarla no requiere otro desarrollo.
- Citas bíblicas solo de **Reina-Valera 1909** (dominio público). La RVR1960 tiene derechos vigentes.
- Antes de usar textos de la Novena de Aguinaldos, confirmar la edición: la adaptación moderna puede tener derechos.

## 4. Experiencias

| Pieza | Descripción |
|---|---|
| Tema global | `navidad.css` con la paleta |
| Guirnalda de luces | Parpadeo cálido en el borde superior, SVG/CSS |
| Destellos | Polvo dorado en canvas, ráfagas cortas, según gama |
| Estrella | Reemplaza a la calabaza: abre el panel de Navidad y permite apagar los adornos |
| Login | Mapa de Colombia encendido como alumbrado, con la Estrella sobre él |
| Inicio | Pesebre 3D interactivo procedural y cuenta regresiva de la novena (16–24 dic) |
| Velitas | 7 y 8 de dic: velas 3D encendibles, con clic |
| Versículo del día | Tarjeta en Inicio, sujeta al interruptor religioso |
| EconomiAPP | Ruleta, juegos, premios, banner y barra en clave navideña |
| Música | Caja de música con *Noche de Paz* y *Adeste Fideles*, inicio manual |

## 5. Cambios al motor de temporadas

```ts
// temporadas.ts
export interface Temporada { /* actual */ paqueteSonido?: string; religioso?: boolean; }
export const RELIGIOSO_POR_DEFECTO = true;

// TemporadaService
readonly religioso: Signal<boolean>;
ponerReligioso(si: boolean): void;   // <html data-religioso="off">
```

La preferencia de adornos pasa a ser **por temporada** (`tuapo.temporada.adornos.<clave>`), o quien ocultó Halloween empezaría Navidad apagada.
`AdornosTemporadaComponent` deja de comparar con `'halloween'` en un solo `@if`: cada temporada es un bloque.

## 6. Seguridad del despliegue

**Otras sesiones despliegan desde este mismo árbol.** Todo debe entrar apagado:

- Entrada de Navidad con `desde: '12-01'`, `hasta: '01-06'` hasta integrar. Se revisa con `?temporada=navidad`.
- `SONIDO_ACTIVO = false` en `core/sonido/sonido.config.ts` hasta integrar.
- El árbol debe compilar en todo momento. Cambios aditivos; nada de imports a archivos que aún no existen.

## 7. Frentes

Cada frente toca **solo sus archivos**.

| Frente | Archivos propios | Entrega |
|---|---|---|
| A. Motor de sonido | `src/app/core/sonido/**`, `configuracion/pages/preferencias/*`, `core/utils/safe-storage.ts`, `login.component.ts`, `sesion.service.ts`, `auth.interceptor.ts`, `notification-bell`, `escaner-codigo`, `qr-scanner`, `signature-field`, `huella-captura.service`, los 4 `playSound` de incapacidades | Servicio, enganches, sección de preferencias, atajo de silencio |
| B. Producción de audio | `tools/sonidos/**`, `public/sonidos/**`, `nginx.conf`, `ngsw-config.json` | Paquetes base, navidad y halloween; música; CREDITOS |
| C. Tema y adornos | `src/theme/temporadas/*`, `temporada.service.ts`, `adornos-temporada/**`, `src/styles.css`, `pantalla-sala.css` solo para excluir adornos | Paleta, guirnalda, destellos, estrella, panel, motor por temporada |
| D. Escenas 3D | `login-escena.component.ts`, `login.component.css`, `shared/components/belen-3d/**`, `shared/components/velitas-3d/**`, `home.component.*` | Login alumbrado, pesebre, velitas, novena, versículo |
| E. EconomiAPP | `src/app/features/economiapp/**`, `public/economiapp/temporadas/navidad/**` | Quitar ramas fijas `'halloween'`, variante navideña, arte propio |
| F. Otras apps | `Tu-Apo-Web`, `Tu-Alianza-Web`, `EconomiaLanding`, `EconomiaDescargas` | Capa ligera con fechas |

`EconomiaPublic` y `EconomiaNegocio` quedan fuera: son las tiendas de cada comercio y la marca es del tenant.

## 8. Integración (sesión coordinadora)

1. Revisar el resultado de cada frente.
2. Agregar los controles de temporada en Preferencias y montar el atajo de silencio.
3. Compilar y ejecutar pruebas.
4. Revisar con capturas en claro, oscuro, móvil, reducción de movimiento y gama baja.
5. Encender `SONIDO_ACTIVO` y fijar las fechas finales.
6. Desplegar **solo con autorización explícita**, previa etiqueta de retorno.

## 9. Reglas para todas las sesiones

- Trabajar en `/var/www/produccion/frontend/TesoroApp` (o la app del frente), sin cambiar de rama, sin stash ni reset. Las bases están sin commit: un worktree no las tendría.
- Sin commit, push, deploy ni escritura en BD.
- No usar `git add -A`.
- Compilar con cerrojo y sin tocar `dist/`: `flock /var/tmp/tuapo-trabajo-pesado.lock nice -n 10 docker run --rm -u 1001:1001 -e HOME=/tmp -v "$PWD":/app -v /tmp/salida-<frente>:/tmp/out -w /app node:22-bookworm-slim npx ng build --configuration production --output-path=/tmp/out`.
- Revisar con capturas: Playwright en Docker con la API simulada.
- Si se necesita un archivo de otro frente, se avisa a la coordinadora y no se edita.
