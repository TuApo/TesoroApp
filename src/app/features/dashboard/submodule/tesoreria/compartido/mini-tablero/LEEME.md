# Mini tablero de tesorería (`<app-tes-mini-tablero>`)

Franja compacta con 3–5 indicadores que va **al inicio de cada submódulo** de Tesorería (REQUISITOS §F6):
Desprendibles, Cargas masivas, Historial, Bono mercado (y su ejecución), Bono feria, Bono préstamo programado,
Bono calamidad, Informes, Condiciones de topes y Comercializadora.

Dueño: **tes-front-inicio**. Si necesitas algo que no está aquí, pídelo; no lo copies ni lo edites en tu carpeta.

```ts
import { MiniTableroTesoreria } from '../compartido/mini-tablero/mini-tablero';         // ajusta la ruta relativa
// en el componente: imports: [MiniTableroTesoreria, …]
```

## Dos modos

### 1. Tesorería (por defecto): cifras del servidor para un tipo de operación

```html
<app-tes-mini-tablero [tipoOperacion]="'MERCADO'" />
```

- **«Al día»** (sin filtro): Hoy · Pendientes por ejecutar · Este mes + barras de 7 días
  (`GET /gestion_tesoreria/v2/informes/mini?tipo_operacion=`).
- Con un **rango de fechas, una persona (cédula) o un usuario que autoriza**: Autorizado · Ejecutado (valor real) ·
  Sin ejecutar · Personas + barras por día (`GET /v2/informes/tablero`, el mismo cálculo que Informes).
- `tipoOperacion`: `'MERCADO' | 'FERIA' | 'CALAMIDAD' | 'PROGRAMADO' | 'OTRO' | null` (`null` = todos).
- Si el servidor responde 404/403, **no pinta nada** (no ocupa sitio). Si falla la red, una línea con «Reintentar».
- `recargar()` vuelve a pedir las cifras: llámalo tras autorizar/ejecutar
  (`@ViewChild(MiniTableroTesoreria)` o `viewChild(MiniTableroTesoreria)`).

### 2. Propio: la pantalla manda sus indicadores ya calculados

Para submódulos que no son un tipo de operación (cargas masivas, desprendibles, comercializadora, condiciones…):

```ts
readonly indicadores = computed<IndicadorMini[]>(() => {
  const r = this.resumen();             // lo que te dio TU endpoint
  if (!r) return [];                    // ¡[] mientras carga, NUNCA null! (null = modo tesorería: pediría /informes/mini)
  return [
    { etiqueta: 'Cargas este mes', valor: conMiles(r.cargas) || '0', nota: 'Excel y página', icono: 'upload_file' },
    { etiqueta: 'Filas con error', valor: conMiles(r.errores) || '0', tono: r.errores ? 'aviso' : 'normal' },
  ];
});
```

```html
<app-tes-mini-tablero titulo="Cargas masivas" [indicadores]="indicadores()" [ocupado]="cargando()"
                      [filtros]="['fechas']" (filtrosCambio)="alFiltrar($event)" />
```

- `IndicadorMini = { etiqueta, valor (ya con formato), nota?, tono?: 'normal'|'bueno'|'aviso'|'malo', icono? }`.
  Hasta 5 caben en una fila de escritorio; en teléfono van uno por renglón.
- **Las cifras las calcula el servidor**: el mini tablero no suma ni calcula cupos; solo pinta lo que le pasas.
- En modo propio el componente no pide nada: si hay filtros, solo los emite y tu pantalla vuelve a pedir sus cifras.
- Mientras `[ocupado]="true"` y aún no hay indicadores, pinta el esqueleto de carga.
- **Pasa siempre una lista** (vacía mientras cargas). `null` significa «modo tesorería» y el componente pediría
  `/v2/informes/mini` con cifras que no son las de tu pantalla.

## Entradas y salida

| Nombre | Tipo | Por defecto | Para qué |
|---|---|---|---|
| `tipoOperacion` | `TipoOperacionTesoreria \| null` | `null` | Modo tesorería: qué resume. **Contrato: no cambia.** |
| `titulo` | `string \| null` | nombre del tipo | Texto grande de la izquierda («Bono mercado», «Cargas masivas»). |
| `indicadores` | `IndicadorMini[] \| null` | `null` | `null` = modo tesorería; una lista = modo propio. |
| `filtros` | `('fechas' \| 'persona' \| 'usuario')[]` | los tres | Qué filtros ofrece el botón «Filtrar». `[]` = sin botón. |
| `usuarios` | `string[]` | `[]` | Lista para autocompletar el filtro de usuario (p. ej. `opciones.autorizadores` de `/v2/historial/filtros`). |
| `ocupado` | `boolean` | `false` | Modo propio: tus cifras se están cargando. |
| `(filtrosCambio)` | `FiltrosMini` | — | `{ atajo, desde, hasta, documento, usuario }` cada vez que se aplica o quita un filtro. |

`FiltrosMini.atajo`: `'resumen'` (Al día, sin fechas) · `'hoy'` · `'semana'` (7 días) · `'mes'` · `'fechas'` (calendario).
`desde`/`hasta` son días de Bogotá `YYYY-MM-DD` inclusivos (lo que esperan los filtros de la API v2), o `null`.

## Ejemplos por submódulo

| Submódulo | Uso sugerido |
|---|---|
| Bono mercado / Ejecución | `[tipoOperacion]="'MERCADO'"` (+ `recargar()` tras autorizar/ejecutar) |
| Bono feria | `[tipoOperacion]="'FERIA'"` |
| Calamidad / Giros | `[tipoOperacion]="'CALAMIDAD'"` |
| Programado | `[tipoOperacion]="'PROGRAMADO'"` |
| Historial / Informes | sin tipo (todos) y `(filtrosCambio)` para aplicar lo mismo a la tabla |
| Cargas masivas, Desprendibles, Comercializadora, Condiciones | modo propio con `[indicadores]` de tu endpoint y `[filtros]` que apliquen |

## Pruebas (Karma)

En la spec de TU pantalla cambia el real por el doble (mismo selector, mismas entradas y salida, no pide nada):

```ts
TestBed.overrideComponent(MiPantalla, {
  remove: { imports: [MiniTableroTesoreria] },
  add: { imports: [MiniTableroTesoreriaDoble] },
});
```

`mini-tablero.doble.ts` está junto a este archivo. El comportamiento real se prueba en `mini-tablero.spec.ts`.

## Responsive

Escritorio: una fila (título · cifras · barras). ≤1100 px: sin barras. ≤760 px: título arriba y cifras en rejilla.
≤480 px (teléfono): una cifra por renglón, etiqueta y valor enfrentados; los filtros se apilan.
Claro y oscuro con los tokens de `src/theme`.
