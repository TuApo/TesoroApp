# Contabilidad dentro de TuApo: informe (2026-11-09)

## Ramas (locales, sin push ni despliegue)
- Front unido: `feat/fincore-ui-tuapo` (punta actual), worktree `wt-fc-ui-tuapo-front`, desde `feat/fincore-i3-union` `b646b913`.
- Front para producción: `feat/fincore-ui-tuapo-prod` (`8b1df7b9`), worktree `wt-fc-ui-tuapo-prod-front`, desde `4a3f64de`.
- Backend: `feat/fincore-ui-tuapo` (`bbde0a01`), worktree `wt-fc-ui-tuapo`: solo el texto del error 403 común.

Las dos ramas de front compilan con `ng build --configuration development` (solo avisos).

## Qué cambió
- **Una campana**: `CampanaModulosService` (punto de extensión nuevo). «Mis pendientes» sale en la campana de TuApo con contador en el globo, severidad, enlace a cada pendiente y «Ver todos». Se registra al entrar a Contabilidad y se retira al salir.
- **Un buscador y un Ctrl K**: `BuscadorModulosService`. El buscador de la plataforma suma pantallas, cuentas, NIT y comprobantes (más documentos en la rama unida) mientras el módulo está abierto. Se eliminó `app-fin-buscador`.
- **Sin marca propia**: fuera logo y «FinCore / Contabilidad y finanzas»; 46 textos del módulo dicen «Contabilidad».
- **Riel y barra con el lenguaje de TuApo**: selección verde en claro y azul en oscuro, barra opaca, sin sombra propia. El riel se pliega solo en ancho ≤ 1180 px, deja libre la pestaña ≡ y la de Turnos.
- **Recorte a la izquierda (causa)**: márgenes negativos del shell dentro de un contenedor con `overflow:auto`; medido: 16 px recortados y 16 px de scroll horizontal. Ahora `styles.css` le quita el relleno al wrapper con `:has(> app-contabilidad-shell)`.
- CSS transversal: rejillas `minmax(0, …)`, tablas sueltas con desplazamiento propio, contraste de contadores, tokens en Facturación DIAN.
- La campana de la plataforma ahora se empuja dentro de la pantalla en móvil (antes se salía 36 px por la izquierda); afecta a todos los módulos, solo para bien.
- Arreglo de compilación: `feat/fincore-i3-union` no compilaba por un `@if` sin cerrar en Estados financieros (`297a8519`).

## Rutas: resultado
Reportes por ruta y ancho en `recorrido-union.md` (82 rutas, 92 pestañas) y `recorrido-rama-prod.md` (75 rutas), anchos 1920/1440/1280/1024/768/390, claro y oscuro.
- Antes (front desplegado, medido en 6 rutas a 1920): recorte de 16 px en el riel y 16 px de scroll horizontal en todas ellas. No se midió el resto de rutas ni otros anchos en esa versión.
- Ahora: 0 rutas con scroll horizontal de página o del contenido y 0 recortes. Antes del arreglo final fallaban `nomina/pila` (390) y la bandeja de `parametros` (390).
- Datos: 0 errores 5xx y 0 errores de consola en la unión y en V151. Los únicos 4xx son correctos: 422 de cierre anual y deterioro cuando falta el parámetro, y 403 por rol con TESORERIA (`/estado`, TRM, exportes). Los mensajes «No hay conexión» solo salen con status 0.

## Tablas
21 pantallas ya usan `<app-tabla-estandar>`. No se migró ninguna más: ver `tablas.md`.

## Qué no se verificó
- Producción real, sesión real, permisos reales ni la pestaña de Turnos activa con turnos: el recorrido simula la plataforma y bloquea escrituras (no se probó guardar).
- Solo la plantilla de datos DEMO y Apoyo Laboral del clon; con otras empresas puede haber vacíos distintos.
- Menús de empresa/período en oscuro y estados de la campana con error o 99+ no se abrieron en navegador.
- Regresión fuera de Contabilidad: comprobada en `/dashboard` (1440 y 390).
- Quedan iconos con `--primary` poco contrastados en oscuro (2,1-3,1) y unos 25 textos del backend que dicen «FinCore» (lista en el código: Habilitación, Cruce DIAN, Migración…): no se cambiaron.

## Desplegar `feat/fincore-ui-tuapo-prod` (cuando se autorice)
La imagen se construye con el árbol `frontend/TesoroApp` (rama `main`, sucia). En ese árbol solo dos archivos difieren de `4a3f64de`: `src/styles.css` y `notification-bell.component.ts` (otra sesión le añadió sonido hoy). Esos dos se mezclan a tres bandas para no perder ese trabajo; el resto se copia. Probado sin escribir: `styles.css` sin conflictos; la campana da 2 conflictos en líneas vecinas (`import` e `inject`): hay que resolverlos a mano conservando ambos lados y comprobar que no queden marcas `<<<<<<<` antes de compilar. Antes de ejecutar, repetir la comparación: el árbol cambia.

```bash
docker tag tuapo/tuapo-tesoro:1.0.0 tuapo/tuapo-tesoro:prev-ui-tuapo-$(date +%Y%m%d)
```
```bash
cd /var/www/produccion/wt-fc-ui-tuapo-prod-front
A=/var/www/produccion/frontend/TesoroApp
B=src/app/features/dashboard/components/notification-bell/notification-bell.component.ts
git diff --name-only --diff-filter=d 4a3f64de HEAD | grep -v -e '^src/styles.css$' -e "^$B$" | xargs -I{} cp --parents {} "$A/"
for f in src/styles.css "$B"; do git show 4a3f64de:"$f" > /tmp/base.$$; git show HEAD:"$f" > /tmp/rama.$$; git merge-file "$A/$f" /tmp/base.$$ /tmp/rama.$$; done
rm -r "$A/src/app/features/dashboard/submodule/contabilidad/components/buscador-global"
```
```bash
flock /var/tmp/tuapo-trabajo-pesado.lock nice -n 10 /var/www/produccion/deploy-tesoro.sh web
```
Vuelta atrás: `docker tag tuapo/tuapo-tesoro:prev-ui-tuapo-AAAAMMDD tuapo/tuapo-tesoro:1.0.0` y `docker compose up -d --no-deps tuapo-tesoro` desde `microservices/`.
Tras desplegar: recargar con la caché limpia, porque el service worker puede servir el `main.js` anterior.
