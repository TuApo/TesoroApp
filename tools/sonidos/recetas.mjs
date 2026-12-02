// Recetas de los sonidos de TuApo. Contrato: docs/experiencia/ESTANDAR-SONIDO.md.
// El motivo sol4–do5–mi5 es la identidad; las temporadas cambian el timbre, no el contorno.

import { midi, prng } from './sintesis.mjs';

/** false: todos los archivos van a TECHO_DB y SonidoService aplica la columna Nivel y el bus `musica`. */
export const NIVEL_EN_ARCHIVO = false;
export const TECHO_DB = -3;
/** Reserva para el rebasamiento de los códecs; INFORME.md comprueba el pico ya decodificado. */
export const MARGEN_DB = 1;
export const KBPS_WEBM = 56;
export const KBPS_M4A = 56;
export const KBPS_MUSICA_WEBM = 48;
export const KBPS_MUSICA_M4A = 56;

export const CATALOGO = {
  ingreso:          { min: 400, max: 800,  nivel: -6 },
  salida:           { min: 400, max: 800,  nivel: -6 },
  tap:              { min: 40,  max: 100,  nivel: -9 },
  navegar:          { min: 40,  max: 100,  nivel: -9 },
  abrir:            { min: 80,  max: 150,  nivel: -9 },
  confirmar:        { min: 80,  max: 150,  nivel: -6 },
  exito:            { min: 150, max: 300,  nivel: -6 },
  'exito-lote':     { min: 300, max: 500,  nivel: -3 },
  advertencia:      { min: 200, max: 350,  nivel: -3 },
  error:            { min: 250, max: 400,  nivel: -3 },
  'error-urgente':  { min: 250, max: 400,  nivel: 0 },
  notificacion:     { min: 300, max: 700,  nivel: 0 },
  'escaneo-ok':     { min: 60,  max: 120,  nivel: -3 },
  'escaneo-falla':  { min: 200, max: 300,  nivel: -3 },
  logro:            { min: 800, max: 1500, nivel: -6 },
};

export const NIVEL_MUSICA = -12;

export const TIMBRES = {
  // Familia base: redonda y cálida, parecida a una lámina suave; no imita ningún objeto concreto.
  calido: {
    ataqueMs: 3,
    parciales: [
      { r: 1, a: 1, tau: 0.3 },
      { r: 2, a: 0.22, tau: 0.13 },
      { r: 3, a: 0.06, tau: 0.07 },
      { r: 4.02, a: 0.025, tau: 0.035 },
    ],
  },
  celesta: {
    ataqueMs: 2,
    golpe: { a: 0.02, tauMs: 2 },
    parciales: [
      { r: 1, a: 1, tau: 0.42 },
      { r: 2, a: 0.32, tau: 0.22 },
      { r: 3, a: 0.05, tau: 0.1 },
      { r: 4, a: 0.14, tau: 0.08 },
    ],
  },
  campana: {
    ataqueMs: 2,
    parciales: [
      { r: 1, a: 1, tau: 0.55 },
      { r: 1.19, a: 0.22, tau: 0.42 },
      { r: 1.5, a: 0.14, tau: 0.34 },
      { r: 2, a: 0.42, tau: 0.3 },
      { r: 2.4, a: 0.1, tau: 0.2 },
      { r: 3, a: 0.14, tau: 0.13 },
      { r: 4.07, a: 0.07, tau: 0.07 },
    ],
  },
  // Sonido hueco de armónicos impares con vibrato ancho: voz espectral, no un grito.
  hueco: {
    ataqueMs: 12,
    vib: { hz: 5.6, cents: 22 },
    temblor: { hz: 7.3, prof: 0.22 },
    parciales: [
      { r: 1, a: 1, tau: 0.48 },
      { r: 1, a: 0.5, tau: 0.48, cents: 9 },
      { r: 3, a: 0.24, tau: 0.2 },
      { r: 5, a: 0.07, tau: 0.1 },
    ],
  },
  campanaOscura: {
    ataqueMs: 4,
    parciales: [
      { r: 1, a: 1, tau: 0.48 },
      { r: 1.34, a: 0.3, tau: 0.34, cents: -14 },
      { r: 2.13, a: 0.28, tau: 0.24 },
      { r: 3.23, a: 0.1, tau: 0.09 },
    ],
  },
  // Caja de música: láminas con mucha fundamental y un parcial agudo muy breve.
  caja: {
    ataqueMs: 1.5,
    golpe: { a: 0.012, tauMs: 1.6 },
    parciales: [
      { r: 1, a: 1, tau: 1.05 },
      { r: 2, a: 0.16, tau: 0.32 },
      { r: 3, a: 0.04, tau: 0.14 },
      { r: 6.27, a: 0.05, tau: 0.03 },
    ],
  },
};

const SALA = { seg: 0.16, mezcla: 0.12, corte: 3500 };
const SALON = { seg: 0.42, mezcla: 0.2, corte: 3200, predelayMs: 12 };
const CRIPTA = { seg: 0.6, mezcla: 0.28, corte: 2100, predelayMs: 22 };

const capa = (timbre, notas, extra = {}) => ({ timbre, notas, ...extra });
/** notas: [segundos, tono, velocidad, opciones?] */

export const BASE = {
  ingreso:   { dur: 0.66, reverb: SALA, capas: [capa('calido', [[0, 'G4', 0.8, { decay: 0.7 }], [0.12, 'C5', 0.85, { decay: 0.7 }], [0.24, 'E5', 1, { decay: 1 }]])] },
  salida:    { dur: 0.66, reverb: SALA, capas: [capa('calido', [[0, 'E5', 0.8, { decay: 0.7 }], [0.12, 'C5', 0.85, { decay: 0.7 }], [0.24, 'G4', 1, { decay: 1 }]])] },
  tap:       { dur: 0.07, reverb: null, capas: [capa('calido', [[0, 'A5', 1, { decay: 0.1 }]])] },
  navegar:   { dur: 0.085, reverb: null, capas: [capa('calido', [[0, 'G5', 1, { decay: 0.13, gliss: -160, glissMs: 34 }]])] },
  abrir:     { dur: 0.13, reverb: null, capas: [capa('calido', [[0, 'C5', 0.85, { decay: 0.2 }], [0.045, 'G5', 1, { decay: 0.24 }]])] },
  confirmar: { dur: 0.13, reverb: null, capas: [capa('calido', [[0, 'E5', 0.85, { decay: 0.2 }], [0.05, 'A5', 1, { decay: 0.24 }]])] },
  exito:     { dur: 0.26, reverb: SALA, capas: [capa('calido', [[0, 'C5', 0.8, { decay: 0.3 }], [0.06, 'E5', 0.9, { decay: 0.32 }], [0.12, 'G5', 1, { decay: 0.45 }]])] },
  'exito-lote': { dur: 0.46, reverb: SALA, capas: [capa('calido', [[0, 'G4', 0.7, { decay: 0.34 }], [0.06, 'C5', 0.8, { decay: 0.36 }], [0.12, 'E5', 0.85, { decay: 0.4 }], [0.18, 'G5', 0.9, { decay: 0.45 }], [0.24, 'C6', 1, { decay: 0.7 }]])] },
  advertencia: { dur: 0.3, reverb: SALA, capas: [capa('calido', [[0, 'A4', 0.95, { decay: 0.32 }], [0.13, 'A4', 1, { decay: 0.45 }]])] },
  error:     { dur: 0.36, reverb: SALA, capas: [capa('calido', [[0, 'E5', 0.9, { decay: 0.4 }], [0.13, 'Bb4', 1, { decay: 0.6 }]])] },
  'error-urgente': { dur: 0.36, reverb: null, capas: [capa('calido', [
    [0, 'B4', 0.9, { decay: 0.3 }], [0, 'F5', 0.8, { decay: 0.3 }],
    [0.14, 'B4', 1, { decay: 0.45 }], [0.14, 'F5', 0.9, { decay: 0.45 }],
  ])] },
  notificacion: { dur: 0.52, reverb: SALA, capas: [capa('calido', [[0, 'E5', 0.8, { decay: 0.45 }], [0.09, 'G5', 0.85, { decay: 0.5 }], [0.18, 'C6', 1, { decay: 0.9 }]])] },
  'escaneo-ok': { dur: 0.09, reverb: null, capas: [capa('calido', [[0, 'C6', 1, { decay: 0.16 }]])] },
  'escaneo-falla': { dur: 0.26, reverb: null, capas: [capa('calido', [
    [0, 'A4', 0.9, { decay: 0.24 }], [0, 'Bb4', 0.65, { decay: 0.24 }],
    [0.12, 'A4', 1, { decay: 0.34 }], [0.12, 'Bb4', 0.7, { decay: 0.34 }],
  ])] },
  logro: { dur: 1.25, reverb: SALA, capas: [capa('calido', [
    [0, 'G4', 0.65, { decay: 0.7 }], [0.09, 'C5', 0.72, { decay: 0.75 }], [0.18, 'E5', 0.78, { decay: 0.85 }],
    [0.3, 'G5', 0.84, { decay: 1 }], [0.42, 'C6', 0.9, { decay: 1.2 }], [0.56, 'E6', 1, { decay: 1.5 }],
  ])] },
};

export const NAVIDAD = {
  ingreso: { dur: 0.72, reverb: SALON, capas: [
    capa('celesta', [[0, 'G4', 0.82], [0.12, 'C5', 0.88], [0.24, 'E5', 1, { decay: 1.1 }]]),
    capa('campana', [[0, 'G5', 0.55, { decay: 0.45 }], [0.12, 'C6', 0.6, { decay: 0.45 }], [0.24, 'E6', 0.7, { decay: 0.6 }]], { ganancia: 0.42 }),
  ] },
  salida: { dur: 0.72, reverb: SALON, capas: [
    capa('celesta', [[0, 'E5', 0.82], [0.12, 'C5', 0.88], [0.24, 'G4', 1, { decay: 1.1 }]]),
    capa('campana', [[0.24, 'G5', 0.6, { decay: 0.5 }]], { ganancia: 0.4 }),
  ] },
  'exito-lote': { dur: 0.48, reverb: SALON, capas: [
    capa('celesta', [[0, 'G4', 0.7, { decay: 0.4 }], [0.06, 'C5', 0.8, { decay: 0.4 }], [0.12, 'E5', 0.85, { decay: 0.45 }], [0.18, 'G5', 0.9, { decay: 0.5 }], [0.24, 'C6', 1, { decay: 0.8 }]]),
    capa('campana', [[0.24, 'C6', 0.8, { decay: 0.5 }]], { ganancia: 0.42 }),
  ] },
  notificacion: { dur: 0.6, reverb: SALON, capas: [
    capa('celesta', [[0, 'E5', 0.82, { decay: 0.55 }], [0.09, 'G5', 0.88, { decay: 0.6 }], [0.18, 'C6', 1, { decay: 0.95 }]]),
    capa('campana', [[0.18, 'C6', 0.85, { decay: 0.6 }]], { ganancia: 0.45 }),
  ] },
  logro: { dur: 1.35, reverb: SALON, capas: [
    capa('celesta', [[0, 'G4', 0.65, { decay: 0.8 }], [0.09, 'C5', 0.72, { decay: 0.85 }], [0.18, 'E5', 0.78, { decay: 0.9 }], [0.3, 'G5', 0.84, { decay: 1.05 }], [0.42, 'C6', 0.9, { decay: 1.2 }], [0.56, 'E6', 1, { decay: 1.45 }]]),
    capa('campana', [[0.3, 'G5', 0.55, { decay: 0.8 }], [0.42, 'C6', 0.62, { decay: 0.9 }], [0.56, 'E6', 0.72, { decay: 1.1 }]], { ganancia: 0.42 }),
  ] },
};

const G = { gliss: -70, glissMs: 55 };

export const HALLOWEEN = {
  ingreso: { dur: 0.74, reverb: CRIPTA, capas: [
    capa('hueco', [[0, 'G4', 0.82, { ...G, decay: 0.9 }], [0.13, 'C5', 0.88, { ...G, decay: 0.9 }], [0.26, 'E5', 1, { ...G, decay: 1.2 }]]),
    capa('campanaOscura', [[0.26, 'E5', 0.65, { decay: 0.6 }]], { ganancia: 0.36 }),
  ] },
  salida: { dur: 0.74, reverb: CRIPTA, capas: [
    capa('hueco', [[0, 'E5', 0.82, { ...G, decay: 0.9 }], [0.13, 'C5', 0.88, { ...G, decay: 0.9 }], [0.26, 'G4', 1, { ...G, decay: 1.2 }]]),
    capa('campanaOscura', [[0.26, 'G4', 0.65, { decay: 0.6 }]], { ganancia: 0.36 }),
  ] },
  'exito-lote': { dur: 0.48, reverb: CRIPTA, capas: [
    capa('hueco', [[0, 'G4', 0.7, { ...G, glissMs: 30, decay: 0.45 }], [0.06, 'C5', 0.8, { ...G, glissMs: 30, decay: 0.45 }], [0.12, 'E5', 0.85, { ...G, glissMs: 30, decay: 0.45 }], [0.18, 'G5', 0.9, { ...G, glissMs: 30, decay: 0.5 }], [0.24, 'C6', 1, { ...G, glissMs: 30, decay: 0.7 }]]),
    capa('campanaOscura', [[0.24, 'C6', 0.7, { decay: 0.5 }]], { ganancia: 0.34 }),
  ] },
  notificacion: { dur: 0.62, reverb: CRIPTA, capas: [
    capa('hueco', [[0, 'E5', 0.82, { ...G, decay: 0.55 }], [0.09, 'G5', 0.88, { ...G, decay: 0.6 }], [0.18, 'C6', 1, { ...G, decay: 1 }]]),
    capa('campanaOscura', [[0.18, 'C6', 0.7, { decay: 0.6 }]], { ganancia: 0.34 }),
  ] },
  logro: { dur: 1.35, reverb: CRIPTA, capas: [
    capa('hueco', [[0, 'G4', 0.65, { ...G, decay: 0.85 }], [0.09, 'C5', 0.72, { ...G, decay: 0.9 }], [0.18, 'E5', 0.78, { ...G, decay: 0.95 }], [0.3, 'G5', 0.84, { ...G, decay: 1.1 }], [0.42, 'C6', 0.9, { ...G, decay: 1.25 }], [0.56, 'E6', 1, { ...G, decay: 1.5 }]]),
    capa('campanaOscura', [[0.42, 'C6', 0.55, { decay: 0.9 }], [0.56, 'E6', 0.7, { decay: 1.1 }]], { ganancia: 0.34 }),
  ] },
};

export const PAQUETES = { base: BASE, navidad: NAVIDAD, halloween: HALLOWEEN };

// ─── Música ──────────────────────────────────────────────────────────────────
// Arreglos propios. Solo se usa la melodía en dominio público; el contrapunto y el
// acompañamiento se escribieron aquí. Autoría y fuentes: public/sonidos/CREDITOS.md.

const ACORDES = {
  C: ['G4', 'C5', 'E5', 'G5'], F: ['A4', 'C5', 'F5', 'A5'], G7: ['G4', 'B4', 'D5', 'F5'],
  G: ['G4', 'B4', 'D5', 'G5'], D: ['A4', 'D5', 'F#5', 'A5'], Am: ['A4', 'C5', 'E5', 'A5'],
  Em: ['G4', 'B4', 'E5', 'G5'], A: ['A4', 'C#5', 'E5', 'A5'],
};

function fichas(texto) {
  return texto.trim().split(/\s+/).map((f) => {
    const [tono, u] = f.split(':');
    return { tono, u: Number(u) };
  });
}

/** Notas de la melodía a partir de compases en texto; devuelve la nota final de cada compás. */
function melodia(lineas, segPorUnidad, inicio) {
  const notas = [];
  let t = inicio;
  const inicios = [];
  for (const linea of lineas) {
    inicios.push(t);
    for (const { tono, u } of fichas(linea)) {
      if (tono !== 'R') notas.push({ t, tono });
      t += u * segPorUnidad;
    }
  }
  return { notas, fin: t, inicios };
}

function compasCaja(azar, afinacion) {
  return (lista, velBase = 1) => lista.map(({ t, tono, vel = 1 }) => {
    const m = midi(tono);
    if (!(m in afinacion)) afinacion[m] = (azar() - 0.5) * 7;
    const dt = (azar() - 0.5) * 0.012;
    const dv = 1 + (azar() - 0.5) * 0.18;
    return [Math.max(0, t + dt), tono, vel * velBase * dv, { cents: afinacion[m], semilla: Math.floor(azar() * 1e6) }];
  });
}

function nocheDePaz() {
  const azar = prng(1818);
  const humano = compasCaja(azar, {});
  const seg = 60 / 46 / 3; // corchea en 6/8, negra con puntillo = 46
  const compas = seg * 6;
  const melo = [
    'G5:3 A5:1 G5:2', 'E5:6', 'G5:3 A5:1 G5:2', 'E5:6',
    'D6:4 D6:2', 'B5:6', 'C6:4 C6:2', 'G5:6',
    'A5:4 A5:2', 'C6:3 B5:1 A5:2', 'G5:3 A5:1 G5:2', 'E5:6',
    'A5:4 A5:2', 'C6:3 B5:1 A5:2', 'G5:3 A5:1 G5:2', 'E5:6',
    'D6:4 D6:2', 'F6:3 D6:1 B5:2', 'C6:6', 'E6:6',
    'C6:3 G5:1 E5:2', 'G5:3 F5:1 D5:2', 'C5:6',
  ];
  const armonia = ['C', 'C', 'C', 'C', 'G7', 'G7', 'C', 'C', 'F', 'F', 'C', 'C', 'F', 'F', 'C', 'C', 'G7', 'G7', 'C', 'C', 'C', 'G7'];
  const compasesIntro = 2;
  const { notas: mNotas, inicios } = melodia(melo, seg, compasesIntro * compas);
  const acomp = [];
  const patron = [[0, 0, 0.36], [2, 1, 0.24], [3, 2, 0.28], [5, 1, 0.22]];
  const tocarCompas = (t0, acorde) => {
    for (const [e, i, v] of patron) acomp.push({ t: t0 + e * seg, tono: ACORDES[acorde][i], vel: v });
  };
  for (let i = 0; i < compasesIntro; i++) tocarCompas(i * compas, 'C');
  armonia.forEach((a, i) => tocarCompas(inicios[i], a));
  const tFinal = inicios[inicios.length - 1];
  ['G4', 'C5', 'E5'].forEach((tono, i) => acomp.push({ t: tFinal + i * 0.05, tono, vel: 0.3 }));

  return {
    dur: tFinal + 3.3,
    capas: [
      capa('caja', humano(mNotas, 0.9)),
      capa('caja', humano(acomp, 1), { ganancia: 0.9 }),
    ],
  };
}

function adesteFideles() {
  const azar = prng(1751);
  const humano = compasCaja(azar, {});
  const neg = 60 / 72;
  // Anacrusa de un tiempo: el archivo arranca directamente en ella.
  const melo = [
    'G5:1',
    'G5:2 D5:1 G5:1', 'A5:2 D5:2', 'B5:1 A5:1 B5:1 C6:1', 'B5:2 A5:1 G5:1',
    'G5:2 F#5:1 E5:1', 'F#5:1 G5:1 A5:1 B5:1', 'F#5:2 E5:1.5 D5:0.5', 'D5:3 R:1',
    'D6:2 C6:1 B5:1', 'C6:2 B5:2', 'A5:1 B5:1 G5:1 A5:1', 'F#5:1.5 E5:0.5 D5:1 G5:1',
    'G5:1 F#5:1 G5:1 A5:1', 'G5:2 D5:1 B5:1', 'B5:1 A5:1 B5:1 C6:1', 'B5:2 A5:1 B5:1',
    'C6:1 B5:1 A5:1 G5:1', 'F#5:2 G5:1 C6:1', 'B5:2 A5:1.5 G5:0.5', 'G5:4',
  ];
  const armonia = [
    ['G', 'G'], ['D', 'D'], ['G', 'C'], ['G', 'D'],
    ['Em', 'C'], ['D', 'G'], ['D', 'A'], ['D', 'D'],
    ['G', 'Am'], ['Am', 'G'], ['D', 'G'], ['D', 'A'],
    ['G', 'D'], ['G', 'D'], ['G', 'C'], ['G', 'D'],
    ['C', 'G'], ['D', 'G'], ['G', 'D'],
  ];
  const { notas: mNotas, inicios } = melodia(melo, neg, 0);
  const acomp = [];
  armonia.forEach(([a1, a2], i) => {
    const t0 = inicios[i + 1];
    [[0, a1, 0, 0.34], [1, a1, 1, 0.22], [2, a2, 0, 0.3], [3, a2, 2, 0.22]].forEach(([b, a, n, v]) => {
      acomp.push({ t: t0 + b * neg, tono: ACORDES[a][n], vel: v });
    });
  });
  const tFinal = inicios[inicios.length - 1];
  ['G4', 'B4', 'D5'].forEach((tono, i) => acomp.push({ t: tFinal + i * 0.05, tono, vel: 0.3 }));

  return {
    dur: tFinal + 3.3,
    capas: [
      capa('caja', humano(mNotas, 0.9)),
      capa('caja', humano(acomp, 1), { ganancia: 0.9 }),
    ],
  };
}

export const MUSICA = {
  'noche-de-paz': { ...nocheDePaz(), reverb: { seg: 1.2, mezcla: 0.16, corte: 3400, predelayMs: 14 } },
  'adeste-fideles': { ...adesteFideles(), reverb: { seg: 1.2, mezcla: 0.16, corte: 3400, predelayMs: 14 } },
};
