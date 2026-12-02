/**
 * Fechas y textos de la Navidad colombiana. Sin dependencias, para que Inicio lo
 * cargue sin traer `three`.
 *
 * Citas bíblicas: Reina-Valera 1909, dominio público (plan, sección 3), con su
 * ortografía original («á Dios», «vió»). Cotejadas con ebible.org/spaRV1909.
 *
 * Fragmentos de la Novena de Aguinaldos: no se incluyen. No se pudo confirmar qué
 * edición es de dominio público; Inicio solo lleva la cuenta regresiva.
 */
export interface Versiculo {
  texto: string;
  cita: string;
}

export const VERSICULOS: readonly Versiculo[] = [
  { texto: 'El pueblo que andaba en tinieblas vió gran luz: los que moraban en tierra de sombra de muerte, luz resplandeció sobre ellos.', cita: 'Isaías 9:2' },
  { texto: 'Por tanto el mismo Señor os dará señal: He aquí que la virgen concebirá, y parirá hijo, y llamará su nombre Emmanuel.', cita: 'Isaías 7:14' },
  { texto: 'Y parió á su hijo primogénito, y le envolvió en pañales, y acostóle en un pesebre, porque no había lugar para ellos en el mesón.', cita: 'Lucas 2:7' },
  { texto: 'Gloria en las alturas á Dios, y en la tierra paz, buena voluntad para con los hombres.', cita: 'Lucas 2:14' },
  { texto: 'Y vista la estrella, se regocijaron con muy grande gozo.', cita: 'Mateo 2:10' },
  { texto: 'Y la luz en las tinieblas resplandece; mas las tinieblas no la comprendieron.', cita: 'Juan 1:5' },
];

/** El mismo versículo durante todo el día; cambia a medianoche. */
export function versiculoDe(fecha: Date): Versiculo {
  const inicioAnio = new Date(fecha.getFullYear(), 0, 0).getTime();
  const dia = Math.floor((new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate()).getTime() - inicioAnio) / 86_400_000);
  return VERSICULOS[dia % VERSICULOS.length];
}

const dia = (anio: number, mes: number, d: number) => new Date(anio, mes - 1, d).getTime();
const soloFecha = (f: Date) => new Date(f.getFullYear(), f.getMonth(), f.getDate()).getTime();
const diasEntre = (a: number, b: number) => Math.round((b - a) / 86_400_000);

export type EstadoNovena =
  | { fase: 'antes'; faltan: number }
  | { fase: 'en-curso'; dia: number }
  | { fase: 'despues'; reyesEn: number };

export const DIAS_NOVENA = [16, 17, 18, 19, 20, 21, 22, 23, 24] as const;

export function estadoNovena(fecha: Date): EstadoNovena {
  const hoy = soloFecha(fecha);
  // Del 1 al 6 de enero todavía es la Navidad del año anterior.
  const anio = fecha.getMonth() === 0 ? fecha.getFullYear() - 1 : fecha.getFullYear();
  const primero = dia(anio, 12, 16);
  const ultimo = dia(anio, 12, 24);
  if (hoy < primero) return { fase: 'antes', faltan: diasEntre(hoy, primero) };
  if (hoy <= ultimo) return { fase: 'en-curso', dia: diasEntre(primero, hoy) + 1 };
  return { fase: 'despues', reyesEn: Math.max(0, diasEntre(hoy, dia(anio + 1, 1, 6))) };
}

export function esDiaDeVelitas(fecha: Date): boolean {
  return fecha.getMonth() === 11 && (fecha.getDate() === 7 || fecha.getDate() === 8);
}

/** El Niño se pone en el pesebre la noche del 24, y ahí se queda hasta Reyes. */
export function ninoEnElPesebre(fecha: Date): boolean {
  if (fecha.getMonth() === 0) return true;
  return fecha.getMonth() === 11 && fecha.getDate() >= 24;
}

/**
 * Los Reyes se acercan al pesebre un poco cada día: 0 hasta el 16 de diciembre,
 * 1 el 6 de enero. Es como se mueven las figuras en las casas colombianas.
 */
export function avanceDeLosReyes(fecha: Date): number {
  const hoy = soloFecha(fecha);
  const anio = fecha.getMonth() === 0 ? fecha.getFullYear() - 1 : fecha.getFullYear();
  const inicio = dia(anio, 12, 16);
  const fin = dia(anio + 1, 1, 6);
  return Math.min(1, Math.max(0, (hoy - inicio) / (fin - inicio)));
}
