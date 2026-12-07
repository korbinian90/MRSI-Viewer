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
 * fft, +1 its ifft without the 1/n. Radix-2 for a power-of-two length, the
 * direct sum otherwise.
 */
export function fftInPlace(re: Floats, im: Floats, sign: 1 | -1 = -1): void {
  const n = re.length;
  if (n < 2) return;
  if ((n & (n - 1)) !== 0) {
    directDft(re, im, sign);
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

function directDft(re: Floats, im: Floats, sign: 1 | -1): void {
  const n = re.length;
  const r0 = Float64Array.from(re);
  const i0 = Float64Array.from(im);
  for (let k = 0; k < n; k++) {
    let sr = 0;
    let si = 0;
    for (let m = 0; m < n; m++) {
      const a = (sign * 2 * Math.PI * k * m) / n;
      const c = Math.cos(a);
      const s = Math.sin(a);
      sr += r0[m] * c - i0[m] * s;
      si += r0[m] * s + i0[m] * c;
    }
    re[k] = sr;
    im[k] = si;
  }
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
