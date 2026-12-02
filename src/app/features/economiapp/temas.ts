/**
 * Lo que cambia con la temporada dentro de EconomiAPP y no se puede resolver con CSS (íconos,
 * textos, lienzos de canvas). Los colores de las hojas de estilo van en `economiapp.css`.
 * Una temporada sin entrada aquí usa el tema base: se ve como la tienda de todos los días.
 *
 * <p>Nada de esto lleva contenido religioso: ni pesebre ni ángeles ni la Estrella de Belén.
 * Así no depende del interruptor religioso de la persona.
 */
export interface TemaEco {
  /** Fondo del banner de temporada en el carrusel, mientras carga la imagen. */
  fondoBanner: string;
  /** Texto de la cinta de la ruleta y adorno del botón GIRAR. */
  ruleta: { rotulo: string; adorno: string; sectores?: readonly string[] };
  atrapa: { buenos: readonly string[]; peligro: string; vida: string; canasta: string; fondo: readonly [string, string] };
  memoria: { caras: readonly string[]; dorso: string };
  /** Nombre del adorno que cuelga de la guirnalda de la barra. */
  colgante: string;
}

const BASE: TemaEco = {
  fondoBanner: 'linear-gradient(120deg, #0B3B2E, #0E9F6E)',
  ruleta: { rotulo: 'Ruleta del día', adorno: '' },
  atrapa: {
    buenos: ['🍎', '🥖', '🥛', '🧀', '🥚', '🍌', '🥑', '🍅', '🥕', '☕', '🍗', '🌭', '🍞', '🍇'],
    peligro: '💣', vida: '❤️', canasta: '🧺', fondo: ['#0B3B2E', '#0E9F6E'],
  },
  memoria: {
    caras: ['🍎', '🥖', '🥛', '🧀', '🥚', '🍌', '🥑', '🍅', '🥕', '☕', '🍗', '🌭', '🍇', '🧃', '🍫', '🧴', '🧼', '🪥', '🧻', '🍯'],
    dorso: '🛒',
  },
  colgante: '',
};

const TEMAS: Record<string, TemaEco> = {
  halloween: {
    fondoBanner: 'linear-gradient(120deg, #1B0A36, #5B21B6)',
    ruleta: { rotulo: 'Ruleta embrujada', adorno: '🎃' },
    atrapa: {
      buenos: ['🎃', '🍬', '🍭', '🍫', '🍎', '🧁', '🌭', '🍪'],
      peligro: '👻', vida: '🧡', canasta: '🪣', fondo: ['#1B0A36', '#5B21B6'],
    },
    memoria: { caras: ['🎃', '👻', '🦇', '🕷️', '🍬', '🍭', '🧙', '🕸️', '🍫', '💀', '🌙', '🧛'], dorso: '🦇' },
    colgante: '¡Bu!',
  },
  navidad: {
    fondoBanner: 'linear-gradient(120deg, #082419, #146C43)',
    // El rojo cereza solo va en casillas (adorno), nunca en botones.
    ruleta: { rotulo: 'Ruleta navideña', adorno: '🎁', sectores: ['#146C43', '#B3202C', '#8A6318', '#0E3B2C'] },
    atrapa: {
      // La pólvora es lo que hay que esquivar: en diciembre tampoco se juega con ella.
      buenos: ['🎁', '🍪', '🍬', '🍫', '🧁', '🍮', '🧦', '🎀', '🔔', '☕'],
      peligro: '🧨', vida: '💚', canasta: '🧺', fondo: ['#082419', '#146C43'],
    },
    memoria: { caras: ['🎁', '🎄', '🔔', '🎀', '🧦', '🍪', '🍬', '🧁', '☕', '🦌', '🥁', '🍮', '⭐'], dorso: '🎄' },
    colgante: 'Campanita',
  },
};

export function temaEco(clave: string | null | undefined): TemaEco {
  return (clave && TEMAS[clave]) || BASE;
}
