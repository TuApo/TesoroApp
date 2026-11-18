import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '@/environments/environment';

/**
 * Género de una persona a partir de su nombre, para concordar los comentarios de las
 * referencias de la ficha técnica (2026-11-04): el Excel viejo guardaba el parentesco como
 * "HERMAN@", "PRIM@", "TI@"… y salía así impreso.
 *
 * Lo decide la IA de la plataforma (ms-ai, chat estándar con el JWT de quien opera, temperatura
 * 0), una sola llamada por ficha con todos los nombres y recordada en la sesión del navegador.
 * Si la IA no responde, cae a la terminación del primer nombre (…A = F), que acierta la gran
 * mayoría de nombres colombianos; nunca bloquea la ficha.
 */
export type Genero = 'F' | 'M';

const CACHE_KEY = 'tuapo.generoNombres.v1';
const cache = new Map<string, Genero>();
try {
  const guardado = JSON.parse(sessionStorage.getItem(CACHE_KEY) ?? '{}') as Record<string, Genero>;
  for (const [k, v] of Object.entries(guardado)) if (v === 'F' || v === 'M') cache.set(k, v);
} catch { /* sin sessionStorage: solo memoria */ }

/** Clave comparable: mayúsculas, sin tildes ni dobles espacios. */
export function claveNombre(nombre: string): string {
  return (nombre ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/[^A-ZÑ ]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Nombres masculinos frecuentes que terminan en A y femeninos que no (respaldo sin IA). */
const MASCULINOS_EN_A = new Set(['JOSUA', 'NICOLA', 'LUCA', 'ISAIA', 'JEREMIA', 'BAUTISTA', 'ZACARIA']);
const FEMENINOS = new Set([
  'MARIA', 'LUZ', 'CARMEN', 'ISABEL', 'RAQUEL', 'ROCIO', 'BEATRIZ', 'INES', 'MERCEDES', 'DOLORES', 'SOL', 'NIEVES',
  'ESTHER', 'RUTH', 'MIRIAM', 'YANETH', 'JANETH', 'LIZETH', 'YAMILE', 'YUDITH', 'JUDITH', 'NANCY', 'LEIDY', 'LADY',
  'DEISY', 'DAISY', 'KELLY', 'SHIRLEY', 'YULI', 'YURI', 'ARELIS', 'MARLENE', 'MARLEN', 'ARACELI', 'ROSALBA',
  'CONSUELO', 'AMPARO', 'ROSARIO', 'SOCORRO', 'PILAR', 'ELIZABETH', 'LIZ', 'YENNY', 'JENNY', 'KAREN', 'YOLIMAR',
  'MARIBEL', 'ANABEL', 'NOHEMI', 'NOEMI', 'ZULEIMA', 'YAZMIN', 'JAZMIN', 'YASMIN', 'ROSMERY', 'MARY', 'LUCY',
  'EDITH', 'YUDY', 'LEYDI', 'DIANEY', 'ERIKA', 'MAYERLI', 'MAYERLY', 'YORLEY', 'YURLEY', 'YULIETH', 'LIBETH',
]);

/** Respaldo sin IA: por el primer nombre. "MARIA JOSE" = F, "JOSE MARIA" = M. */
export function generoPorTerminacion(nombre: string): Genero {
  const primero = claveNombre(nombre).split(' ')[0] ?? '';
  if (FEMENINOS.has(primero)) return 'F';
  if (MASCULINOS_EN_A.has(primero)) return 'M';
  return /A$/.test(primero) ? 'F' : 'M';
}

/** Género recordado (IA) o, si no lo hay, el de la terminación. */
export function generoDe(nombre: string): Genero {
  return cache.get(claveNombre(nombre)) ?? generoPorTerminacion(nombre);
}

const SYSTEM = 'Clasificas el genero de personas colombianas a partir de su nombre completo, para concordar '
  + 'palabras como HERMANO/HERMANA o PRIMO/PRIMA en un documento laboral. Si el texto es una empresa o no es '
  + 'un nombre de persona, usa el genero mas probable del primer nombre. Respondes SOLO un objeto JSON '
  + '{"<nombre tal cual>": "F" | "M"} con TODOS los nombres recibidos, sin texto antes ni despues.';

@Injectable({ providedIn: 'root' })
export class GeneroNombresService {
  private readonly http = inject(HttpClient);

  /**
   * Pregunta a la IA los nombres que aún no se conocen y los recuerda. Nunca falla: si la IA
   * no responde (o tarda más de 8 s), `generoDe` sigue respondiendo por la terminación.
   */
  async resolver(nombres: Iterable<string>): Promise<void> {
    const faltan = [...new Set([...nombres].map(claveNombre).filter((n) => n && !cache.has(n)))].slice(0, 40);
    if (!faltan.length) return;
    try {
      const r = await firstValueFrom(this.http.post<{ choices?: { message?: { content?: string } }[] }>(
        `${environment.apiUrl}/api/v1/ai/chat`,
        {
          messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: JSON.stringify(faltan) },
          ],
          temperature: 0,
          max_tokens: 40 + faltan.length * 20,
        },
      ).pipe(timeout(8000)));
      const texto = r?.choices?.[0]?.message?.content ?? '';
      const json = texto.slice(texto.indexOf('{'), texto.lastIndexOf('}') + 1);
      const mapa = JSON.parse(json || '{}') as Record<string, string>;
      for (const [k, v] of Object.entries(mapa)) {
        const g = String(v).trim().toUpperCase().charAt(0);
        if (g === 'F' || g === 'M') cache.set(claveNombre(k), g);
      }
      try {
        sessionStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(cache)));
      } catch { /* lleno o bloqueado: queda en memoria */ }
    } catch {
      /* IA no disponible: respaldo por terminación */
    }
  }
}
