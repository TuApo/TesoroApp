# Campo de fecha de tesorería (`<app-tes-campo-fecha>`)

Casilla **DD/MM/AAAA** con calendario en español (datepicker estándar de Material de TesoroApp, `es-CO`). Sustituye al
`<input type="date">` del navegador, que cambia de formato según el idioma del equipo (en inglés, 11/01/2026 = 1 de noviembre).
Dueño: **tes-front-inicio**. Pedido del coordinador (12-nov): usarlo en todas las fechas de tesorería.

```ts
import { CampoFecha } from '<ruta relativa>/compartido/campo-fecha/campo-fecha';   // y añádelo a `imports`
```
```html
<label for="cal-desde">Desde</label>
<app-tes-campo-fecha idCampo="cal-desde" [valor]="desde()" (cambio)="ponerDesde($event)" />
```

| Nombre | Tipo | Qué es |
|---|---|---|
| `valor` | `string \| null` | Día **`YYYY-MM-DD`** ('' o null = vacío). |
| `idCampo` | `string \| null` | `id` del `<input>` interno (para `<label for>` y las pruebas). |
| `min` / `max` | `string \| null` | Límites del calendario, `YYYY-MM-DD`. |
| `etiqueta` | `string \| null` | `aria-label` cuando no hay `<label for>`. |
| `(cambio)` | `string` | Emite **`YYYY-MM-DD`**, o `''` si se borró o lo escrito no es una fecha. |

- Lee lo tecleado a la colombiana: `5/11/26`, `05-11-2026`, `05.11.2026`, `2026-11-05`. Rechaza fechas que no existen (31/02).
- Inválido: borde rojo, `aria-invalid="true"` y la propiedad pública `invalida = true`; `(cambio)` emite `''`.
- Trae su propio `DateAdapter` (`fecha-dmy.ts`): no hay que proveer nada en la pantalla.
- Pruebas: `input.value` del campo es `'DD/MM/AAAA'`. Para simular que escriben: `input.value = '5/11/26'` y luego disparar
  `input` y `change` → `(cambio)` emite `'2026-11-05'`. Ejemplos en `campo-fecha.spec.ts`.
