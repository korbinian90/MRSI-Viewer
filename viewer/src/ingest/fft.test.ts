import { describe, expect, it } from "vitest";
import { fftInPlace, fftshift, fftshiftInPlace } from "./fft";

function dft(re: number[], im: number[], sign: 1 | -1): [number[], number[]] {
  const n = re.length;
  const outR: number[] = [];
  const outI: number[] = [];
  for (let k = 0; k < n; k++) {
    let sr = 0;
    let si = 0;
    for (let m = 0; m < n; m++) {
      const a = (sign * 2 * Math.PI * k * m) / n;
      sr += re[m] * Math.cos(a) - im[m] * Math.sin(a);
      si += re[m] * Math.sin(a) + im[m] * Math.cos(a);
    }
    outR.push(sr);
    outI.push(si);
  }
  return [outR, outI];
}

describe("fftInPlace", () => {
  const re = [1, -2, 0.5, 3, 0, 1.5, -1, 2];
  const im = [0, 1, -1, 0.25, 2, 0, 0.5, -3];

  for (const sign of [-1, 1] as const) {
    it(`matches the direct sum with sign ${sign}`, () => {
      const r = Float64Array.from(re);
      const i = Float64Array.from(im);
      fftInPlace(r, i, sign);
      const [er, ei] = dft(re, im, sign);
      r.forEach((v, k) => expect(v).toBeCloseTo(er[k], 10));
      i.forEach((v, k) => expect(v).toBeCloseTo(ei[k], 10));
    });
  }

  it("transforms a length that is not a power of two", () => {
    const r = Float64Array.from(re.slice(0, 6));
    const i = Float64Array.from(im.slice(0, 6));
    fftInPlace(r, i);
    const [er, ei] = dft(re.slice(0, 6), im.slice(0, 6), -1);
    r.forEach((v, k) => expect(v).toBeCloseTo(er[k], 10));
    i.forEach((v, k) => expect(v).toBeCloseTo(ei[k], 10));
  });

  it("moves the DC bin to the middle", () => {
    const a = Float32Array.from([0, 1, 2, 3]);
    fftshiftInPlace(a);
    expect(Array.from(a)).toEqual([2, 3, 0, 1]);
  });
});

describe("fftInPlace on lengths that are not a power of two", () => {
  for (const n of [3, 271, 840]) {
    it(`matches the direct sum for n = ${n}`, () => {
      const re = Array.from({ length: n }, (_, k) => Math.sin(k * 0.37) + (k % 7) * 0.1);
      const im = Array.from({ length: n }, (_, k) => Math.cos(k * 0.11) - (k % 3) * 0.2);
      for (const sign of [-1, 1] as const) {
        const r = Float64Array.from(re);
        const i = Float64Array.from(im);
        fftInPlace(r, i, sign);
        const [er, ei] = dft(re, im, sign);
        r.forEach((v, k) => expect(Math.abs(v - er[k])).toBeLessThan(1e-9 * n));
        i.forEach((v, k) => expect(Math.abs(v - ei[k])).toBeLessThan(1e-9 * n));
      }
    });
  }
});

describe("fftshift", () => {
  it("puts the DC bin at floor(n / 2) for odd and even lengths", () => {
    const odd = Float32Array.from([0, 1, 2, 3, 4]);
    fftshift(odd);
    expect(Array.from(odd)).toEqual([3, 4, 0, 1, 2]);
    const even = Float32Array.from([0, 1, 2, 3]);
    fftshift(even);
    expect(Array.from(even)).toEqual([2, 3, 0, 1]);
  });
});
