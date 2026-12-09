// Discrete Fourier transform of one complex vector, in place.

type Floats = Float32Array | Float64Array;

const twiddleCache = new Map<number, [Float64Array, Float64Array]>();

/** cos / sin of the butterfly angles of an n-point forward FFT, stage by stage:
 *  the stage of half-size h holds angle -2 pi k / 2h at index h - 1 + k. */
function twiddles(n: number): [Float64Array, Float64Array] {
  let t = twiddleCache.get(n);
  if (!t) {
    const cos = new Float64Array(Math.max(1, n - 1));
    const sin = new Float64Array(Math.max(1, n - 1));
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      for (let k = 0; k < half; k++) {
        cos[half - 1 + k] = Math.cos((-2 * Math.PI * k) / size);
        sin[half - 1 + k] = Math.sin((-2 * Math.PI * k) / size);
      }
    }
    t = [cos, sin];
    twiddleCache.set(n, t);
  }
  return t;
}

/**
 * Unnormalised DFT in place, kernel exp(sign i 2π k m / n): sign -1 is numpy's
 * fft, +1 its ifft without the 1/n. Radix-2 for a power-of-two length,
 * Bluestein's chirp-z transform otherwise.
 */
export function fftInPlace(re: Floats, im: Floats, sign: 1 | -1 = -1): void {
  const n = re.length;
  if (n < 2) return;
  if ((n & (n - 1)) !== 0) {
    bluestein(re, im, sign);
    return;
  }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  const [cos, sin] = twiddles(n);
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[half - 1 + k];
        // The table holds the forward (sign -1) angles.
        const wi = -sign * sin[half - 1 + k];
        const li = start + k;
        const ti = li + half;
        const tr = wr * re[ti] - wi * im[ti];
        const tj = wr * im[ti] + wi * re[ti];
        re[ti] = re[li] - tr;
        im[ti] = im[li] - tj;
        re[li] += tr;
        im[li] += tj;
      }
    }
  }
}

interface Chirp {
  /** exp(sign i pi k^2 / n) for k < n. */
  wr: Float64Array;
  wi: Float64Array;
  /** The radix-2 transform of the conjugate chirp, wrapped to length m. */
  br: Float64Array;
  bi: Float64Array;
  /** Scratch of length m. */
  ar: Float64Array;
  ai: Float64Array;
}

const chirpCache = new Map<string, Chirp>();

function chirp(n: number, m: number, sign: 1 | -1): Chirp {
  const key = `${n}|${sign}`;
  let c = chirpCache.get(key);
  if (!c) {
    const wr = new Float64Array(n);
    const wi = new Float64Array(n);
    const br = new Float64Array(m);
    const bi = new Float64Array(m);
    for (let k = 0; k < n; k++) {
      // k^2 mod 2n keeps the angle exact for long transforms.
      const a = (sign * Math.PI * ((k * k) % (2 * n))) / n;
      wr[k] = Math.cos(a);
      wi[k] = Math.sin(a);
      br[k] = wr[k];
      bi[k] = -wi[k];
      if (k > 0) {
        br[m - k] = wr[k];
        bi[m - k] = -wi[k];
      }
    }
    fftInPlace(br, bi, -1);
    c = { wr, wi, br, bi, ar: new Float64Array(m), ai: new Float64Array(m) };
    chirpCache.set(key, c);
  }
  return c;
}

/** Any-length DFT as a circular convolution of power-of-two length:
 *  X[k] = w[k] * sum_j (x[j] w[j]) conj(w[k - j]), w[k] = exp(sign i pi k^2 / n). */
function bluestein(re: Floats, im: Floats, sign: 1 | -1): void {
  const n = re.length;
  let m = 1;
  while (m < 2 * n - 1) m <<= 1;
  const { wr, wi, br, bi, ar, ai } = chirp(n, m, sign);
  ar.fill(0);
  ai.fill(0);
  for (let k = 0; k < n; k++) {
    ar[k] = re[k] * wr[k] - im[k] * wi[k];
    ai[k] = re[k] * wi[k] + im[k] * wr[k];
  }
  fftInPlace(ar, ai, -1);
  for (let k = 0; k < m; k++) {
    const r = ar[k] * br[k] - ai[k] * bi[k];
    ai[k] = ar[k] * bi[k] + ai[k] * br[k];
    ar[k] = r;
  }
  fftInPlace(ar, ai, 1);
  for (let k = 0; k < n; k++) {
    const r = ar[k] / m;
    const i = ai[k] / m;
    re[k] = r * wr[k] - i * wi[k];
    im[k] = r * wi[k] + i * wr[k];
  }
}

/** numpy's fftshift of any length: the DC bin from index 0 to floor(n / 2). */
export function fftshift(a: Floats): void {
  const n = a.length;
  const h = n >> 1;
  if (n % 2 === 0) {
    fftshiftInPlace(a);
    return;
  }
  const head = a.slice(0, n - h);
  a.copyWithin(0, n - h);
  a.set(head, h);
}

/** Swap the halves of an even-length array: the DC bin from index 0 to n/2. */
export function fftshiftInPlace(a: Floats): void {
  const h = a.length >> 1;
  for (let i = 0; i < h; i++) {
    const t = a[i];
    a[i] = a[i + h];
    a[i + h] = t;
  }
}
