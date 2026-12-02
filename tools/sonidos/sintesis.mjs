// Motor de síntesis aditiva de TuApo. Sin dependencias: solo Node.
// Todo es determinista (PRNG con semilla): el mismo código genera las mismas muestras.

export const SR = 48000;

export function prng(semilla) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEMITONO = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };

export function midi(nombre) {
  const m = /^([A-G][#b]?)(\d)$/.exec(nombre);
  if (!m) throw new Error(`Nota inválida: ${nombre}`);
  return SEMITONO[m[1]] + (Number(m[2]) + 1) * 12;
}

export function hz(n) {
  return typeof n === 'number' ? n : 440 * 2 ** ((midi(n) - 69) / 12);
}

const dbALin = (db) => 10 ** (db / 20);
export const linADb = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

/**
 * Suma una nota a `out`.
 * timbre: { ataqueMs, parciales: [{ r, a, tau, cents? }], vib?: { hz, cents }, temblor?: { hz, prof }, golpe?: { a, tauMs } }
 * op: { decay, gliss (cents iniciales), glissMs, cents }
 */
export function nota(out, t0, frecuencia, vel, timbre, op = {}) {
  const { decay = 1, gliss = 0, glissMs = 40, cents = 0, semilla = 1 } = op;
  const inicio = Math.round(t0 * SR);
  if (inicio >= out.length) return;
  const nAtaque = Math.max(1, Math.round((timbre.ataqueMs * SR) / 1000));
  const nGliss = Math.max(1, Math.round((glissMs * SR) / 1000));
  const f0 = frecuencia * 2 ** (cents / 1200);
  const { vib, temblor, golpe } = timbre;

  for (const p of timbre.parciales) {
    const tau = p.tau * decay;
    const nMax = Math.min(out.length - inicio, Math.ceil(tau * 7 * SR));
    const fp = f0 * p.r * 2 ** ((p.cents ?? 0) / 1200);
    if (fp >= SR / 2) continue;
    let fase = 0;
    for (let n = 0; n < nMax; n++) {
      const t = n / SR;
      let c = 0;
      if (gliss && n < nGliss) c += gliss * (1 - n / nGliss) ** 2;
      if (vib) c += vib.cents * Math.min(1, t / 0.08) * Math.sin(2 * Math.PI * vib.hz * t);
      fase += (2 * Math.PI * fp * (c ? 2 ** (c / 1200) : 1)) / SR;
      let env = Math.exp(-t / tau);
      if (n < nAtaque) env *= Math.sin((Math.PI / 2) * (n / nAtaque)) ** 2;
      if (temblor) env *= 1 - temblor.prof * (0.5 + 0.5 * Math.sin(2 * Math.PI * temblor.hz * t));
      out[inicio + n] += p.a * vel * env * Math.sin(fase);
    }
  }

  if (golpe) {
    const azar = prng(semilla);
    const tauG = (golpe.tauMs / 1000) * SR;
    const nG = Math.min(out.length - inicio, Math.ceil(tauG * 6));
    for (let n = 0; n < nG; n++) out[inicio + n] += golpe.a * vel * Math.exp(-n / tauG) * (azar() * 2 - 1);
  }
}

function biquad(x, b0, b1, b2, a1, a2) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    x[i] = y0;
  }
}

export function pasaAltos(x, fc, q = Math.SQRT1_2) {
  const w = (2 * Math.PI * fc) / SR, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
  biquad(x, (1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, (-2 * c) / a0, (1 - al) / a0);
}

export function pasaBajos(x, fc, q = Math.SQRT1_2) {
  const w = (2 * Math.PI * fc) / SR, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
  biquad(x, (1 - c) / 2 / a0, (1 - c) / a0, (1 - c) / 2 / a0, (-2 * c) / a0, (1 - al) / a0);
}

/** FFT iterativa radix-2 en sitio. `inv` invierte y normaliza. */
export function fft(re, im, inv = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inv ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const k = i + j + len / 2;
        const tr = re[k] * cr - im[k] * ci;
        const ti = re[k] * ci + im[k] * cr;
        re[k] = re[i + j] - tr; im[k] = im[i + j] - ti;
        re[i + j] += tr; im[i + j] += ti;
        const c2 = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = c2;
      }
    }
  }
  if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/** Reverberación por convolución con ruido propio: no entra ningún impulso de terceros. */
export function reverberar(x, { seg, mezcla, corte = 4000, predelayMs = 8, semilla = 7 }) {
  if (!mezcla) return;
  const nIr = Math.round(seg * SR);
  const pre = Math.round((predelayMs * SR) / 1000);
  const ir = new Float64Array(pre + nIr);
  const azar = prng(semilla);
  const k = Math.exp((-2 * Math.PI * corte) / SR);
  let lp = 0, energia = 0;
  for (let n = 0; n < nIr; n++) {
    const e = Math.exp((-6.9 * n) / nIr) * (azar() * 2 - 1);
    lp = lp * k + e * (1 - k);
    ir[pre + n] = lp;
    energia += lp * lp;
  }
  const g = 1 / Math.sqrt(energia);
  let N = 1;
  while (N < x.length + ir.length) N <<= 1;
  const xr = new Float64Array(N), xi = new Float64Array(N), hr = new Float64Array(N), hi = new Float64Array(N);
  xr.set(x); hr.set(ir);
  fft(xr, xi); fft(hr, hi);
  for (let i = 0; i < N; i++) {
    const r = xr[i] * hr[i] - xi[i] * hi[i];
    xi[i] = xr[i] * hi[i] + xi[i] * hr[i];
    xr[i] = r;
  }
  fft(xr, xi, true);
  for (let i = 0; i < x.length; i++) x[i] += mezcla * g * xr[i];
}

/** Sobremuestreo ×4 con sinc enventanada, según el método de pico verdadero (BS.1770). */
const FASES = 4, LOBULOS = 12;
const KERNEL = (() => {
  const n = LOBULOS * 2 * FASES + 1;
  const h = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = (i - (n - 1) / 2) / FASES;
    const s = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
    h[i] = s * (0.42 + 0.5 * Math.cos((Math.PI * t) / LOBULOS) + 0.08 * Math.cos((2 * Math.PI * t) / LOBULOS));
  }
  return h;
})();

export function picoVerdadero(x) {
  let pico = 0;
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > pico) pico = Math.abs(x[i]);
  const media = LOBULOS * FASES;
  for (let i = 0; i < x.length; i++) {
    for (let f = 1; f < FASES; f++) {
      let s = 0;
      for (let k = -LOBULOS + 1; k <= LOBULOS; k++) {
        const j = i + k;
        if (j < 0 || j >= x.length) continue;
        const idx = media + (k * FASES - f);
        if (idx >= 0 && idx < KERNEL.length) s += x[j] * KERNEL[idx];
      }
      if (Math.abs(s) > pico) pico = Math.abs(s);
    }
  }
  return pico;
}

export function desvanecer(x, ms) {
  const n = Math.min(x.length, Math.round((ms * SR) / 1000));
  for (let i = 0; i < n; i++) x[x.length - n + i] *= Math.cos(((Math.PI / 2) * (i + 1)) / n) ** 2;
}

export function normalizar(x, techoDb) {
  const p = picoVerdadero(x);
  if (p === 0) return;
  const g = dbALin(techoDb) / p;
  for (let i = 0; i < x.length; i++) x[i] *= g;
}

/** WAV de punto flotante de 32 bits, mono. */
export function wav(x) {
  const datos = x.length * 4;
  const b = Buffer.alloc(44 + datos);
  b.write('RIFF', 0); b.writeUInt32LE(36 + datos, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(32, 34);
  b.write('data', 36); b.writeUInt32LE(datos, 40);
  for (let i = 0; i < x.length; i++) b.writeFloatLE(x[i], 44 + i * 4);
  return b;
}
