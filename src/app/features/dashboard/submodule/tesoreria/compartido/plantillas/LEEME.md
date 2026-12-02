# Plantillas de carga de tesorería (Excel + tabla en la página) — REQUISITOS §F8

Un único componente para TODOS los «descargar / subir plantilla» de tesorería. Dueño: tes-front-consulta.
Lo usan hoy: Cargas masivas (saldos y retirados) y Consulta › Desprendibles (plantilla de desprendibles).
`PLANTILLA_ESTADOS` sigue en el catálogo, pero su pantalla («Actualizar estados») ya no se usa desde el 20-nov.
El cambio masivo de correos NO está (ms-hr no tiene su endpoint; lo decide el usuario).

## Qué da

| Pieza | Archivo | Para qué |
|---|---|---|
| Definición | `definicion.ts` | Tipos (`DefinicionPlantilla`, `ColumnaPlantilla`) y la validación por celda (`validarValor`). |
| Catálogo | `catalogo.ts` | `PLANTILLA_SALDOS`, `PLANTILLA_RETIRADOS`, `PLANTILLA_ESTADOS`, `PLANTILLA_DESPRENDIBLES`. |
| Núcleo | `nucleo.ts` | Lógica pura: pegado desde Excel, títulos y sinónimos, lectura de una hoja, revisión del lote (`analizar`), `filasListas`. |
| Excel | `plantilla-excel.ts` | `generarPlantilla(def)`, `generarLibro(def, filas)`, `leerLibro(archivo)`, `nombreDeArchivo(def)`. |
| Tabla | `captura-plantilla.{ts,html,css}` | `<app-tes-captura-plantilla>`: tabla editable con scroll virtual. |
| Carga con revisión | `carga-plantilla.{ts,html,css}` | `<app-tes-carga-plantilla [definicion] [enviar] textoEnviar [advertencia] [conPlantilla]>`: tabla → «Revisar» (lo que se envía y lo que no) → confirmar; `enviar(filas)` devuelve `{ tono, titulo, lineas }`. |

### El Excel que se descarga
- Hoja 1 = datos (`def.hoja`): títulos EXACTOS en la fila 1 (los que lee el servidor), color por uso
  (verde obligatoria · azul opcional · gris informativa), nota de ayuda con ejemplo en cada título, fila fija,
  filtro, ancho y formato (cédula como TEXTO para que Excel no la vuelva `1,0E+9`; dinero con miles),
  validación de datos por columna y la persona repetida pintada de rojo. **Va vacía: el ejemplo no viaja.**
- Hoja 2 = «Instrucciones»: pasos, qué va en cada columna, ejemplo y leyenda de colores.
- El servidor lee la PRIMERA hoja; `leerLibro` lee la primera que no sea de ayuda.

### La tabla de la página
- Pegar desde Excel en cualquier casilla (un bloque se reparte; con la fila de títulos se ordena por títulos)
  o en el cuadro «Pegar desde Excel». Regla de seguridad (ROJO E2, motivo 2): desde la primera fila REEMPLAZA
  la tabla; desde otra fila reescribe ENTERA cada fila tocada; un bloque sin títulos que no empiece en la
  primera columna no se pega. Nunca quedan datos de otra persona en una fila.
- Abrir un Excel ya lleno EN la tabla para revisarlo antes de enviar.
- Validación en vivo por casilla (borde rojo/ámbar, motivo al enfocar y en el título, lista «Por corregir»
  con «ir a la fila»), repetidas (iguales = aviso y va una vez; distintas = error en todas), filtros
  «con error» / «con aviso», Enter/flechas como en Excel.
- Miles de filas: scroll virtual (CDK) y cada fila se valida una sola vez mientras no cambie
  (20.000 filas se revisan en < 1 s). Máximo de filas = `def.maxFilas`.
- «Excel con lo digitado»: lo de la tabla en el formato de la plantilla.

## Cómo se usa

```ts
import { CapturaPlantilla, CambioCaptura } from '../../compartido/plantillas/captura-plantilla';
import { PLANTILLA_SALDOS } from '../../compartido/plantillas/catalogo';
import { filasListas } from '../../compartido/plantillas/nucleo';

@Component({ imports: [CapturaPlantilla], … })
export class MiPantalla {
  readonly plantilla = PLANTILLA_SALDOS;
  private readonly tabla = viewChild(CapturaPlantilla);

  alCambiar(c: CambioCaptura) { /* p. ej. invalidar una previsualización anterior */ }

  enviar() {
    const t = this.tabla()!;
    // Solo filas con datos y sin errores; una repetida idéntica va una vez.
    const filas = filasListas(this.plantilla, t.filas(), t.analisis());
    // Armar el MISMO JSON (o archivo, con generarLibro) y mandarlo al MISMO endpoint que el Excel.
  }
}
```
```html
<app-tes-captura-plantilla [definicion]="plantilla" (cambio)="alCambiar($event)" />
```
Entradas: `definicion` (obligatoria), `deshabilitada`, `conAbrirExcel` (true), `conPlantilla` (true).
Salida: `cambio` → `{ filas, analisis }`. Métodos públicos: `filas()`, `analisis()`, `cargarFilas(filas)`, `vaciar()`, `pegar(texto)`.
Para solo el botón de plantilla (sin tabla): `generarPlantilla(def)` + `nombreDeArchivo(def)` + `descargarBlob`.

## Definir una plantilla nueva
```ts
export const PLANTILLA_X: DefinicionPlantilla = {
  id: 'x', titulo: 'Envíos a oficinas', descripcion: '…', archivo: 'plantilla_envios', hoja: 'Envios',
  unica: 'codigo', maxFilas: 5000,
  columnas: [
    { clave: 'codigo', titulo: 'CODIGO', tipo: 'texto', obligatoria: true, maximo: 40, ayuda: '…', ejemplo: 'COMBO-01' },
    { clave: 'valor', titulo: 'VALOR', tipo: 'dinero', obligatoria: true, ayuda: '…', ejemplo: '35000' },
    { clave: 'oficina', titulo: 'OFICINA', tipo: 'lista', opciones: ['SOACHA', 'SUBA'], ayuda: '…', ejemplo: 'SUBA' },
  ],
  instrucciones: ['…'], ejemplos: [{ codigo: 'COMBO-01', valor: '35000', oficina: 'SUBA' }],
};
```
- `titulo` = el título que lee el destino (no lo cambies sin cambiar el lector). `sinonimos` = otros nombres aceptados.
- Tipos: `texto`, `cedula` (estricta: cifras o X+cifras), `dinero` (misma lectura que el servidor de saldos:
  `150000`, `150.000`, `1.234,56`; ambiguo = error; negativos solo con `negativos: true`), `entero`, `correo`,
  `enlace` (https), `fecha` (dd/mm/aaaa), `lista` (`opciones`). `vacioComo: '-'` si en la fuente «-» es vacío.
- `validar(valor, fila)` para una regla propia. La validación de aquí es AYUDA: el servidor decide.

## Pruebas
`nucleo.spec.ts`, `plantilla-excel.spec.ts` (genera y vuelve a leer el libro con ExcelJS y SheetJS),
`captura-plantilla.spec.ts` (pegado, filtros, archivo, scroll virtual con 5.000 filas).
