// The receive channels of a spectra series: one object or NIfTI-MRS DIM_COIL
// entry per coil element. Each channel loads as a series of its own, and the
// series itself shows the channels combined.

import { seriesBase } from "./variants";
import { voxelLocation, type SpectraCube } from "./spectra";

/** The name channel `k` (from 1) of series `name` loads under: the token
 *  follows the series base, so its suppression and fitter suffixes still read. */
export function channelSeriesName(name: string, k: number): string {
  const base = seriesBase(name);
  return `${base}_ch${k}${name.slice(base.length)}`;
}

const CHANNEL = /_ch([1-9]\d*)$/;

/** The channel (from 1) a series name holds, or null. */
export function channelOf(name: string): number | null {
  const m = CHANNEL.exec(seriesBase(name));
  return m ? Number(m[1]) : null;
}

/** The series a channel series belongs to: its name without the channel; any other name as it is. */
export function channelParent(name: string): string {
  const base = seriesBase(name);
  return CHANNEL.test(base) ? base.replace(CHANNEL, "") + name.slice(base.length) : name;
}

/** The input series whose records describe `name`: itself when the study holds
 *  a series of that name, else the series a generated channel belongs to. */
export function recordSeries(name: string, inputs: { has(name: string): boolean }[]): string {
  return inputs.some((m) => m.has(name)) ? name : channelParent(name);
}

/** FID samples from the start that set each channel's weight. */
const WEIGHT_POINTS = 8;

/**
 * Combine the stored FIDs of one block of voxels, `T` complex samples each,
 * interleaved: per voxel the weighted sum `sum_c conj(w_c) s_c / sqrt(sum_c |w_c|^2)`,
 * where `w_c` is the mean of channel c's first samples. That aligns the
 * channels' phases, weights each by its signal, and keeps the noise of one
 * channel. A voxel without signal in any channel stays zero.
 */
export function combineFids(channels: Float32Array[], T: number, out: Float32Array): void {
  const V = out.length / (2 * T);
  const K = Math.min(WEIGHT_POINTS, T);
  const wr = new Float64Array(channels.length);
  const wi = new Float64Array(channels.length);
  for (let v = 0; v < V; v++) {
    const at = v * T * 2;
    let norm = 0;
    channels.forEach((s, c) => {
      let re = 0;
      let im = 0;
      for (let t = 0; t < K; t++) {
        re += s[at + 2 * t];
        im += s[at + 2 * t + 1];
      }
      wr[c] = re / K;
      wi[c] = im / K;
      norm += wr[c] * wr[c] + wi[c] * wi[c];
    });
    const scale = norm > 0 ? 1 / Math.sqrt(norm) : 0;
    for (let t = 0; t < T; t++) {
      let re = 0;
      let im = 0;
      channels.forEach((s, c) => {
        const a = s[at + 2 * t];
        const b = s[at + 2 * t + 1];
        // conj(w) * s
        re += wr[c] * a + wi[c] * b;
        im += wr[c] * b - wi[c] * a;
      });
      out[at + 2 * t] = re * scale;
      out[at + 2 * t + 1] = im * scale;
    }
  }
}

/** The stored samples of slice `z`, interleaved complex float32. */
async function storedSlice(cube: SpectraCube, z: number): Promise<Float32Array> {
  const [X, Y, , T] = cube.shape;
  const { file, start } = voxelLocation(cube, 0, 0, z);
  return new Float32Array(await file.slice(start, start + X * Y * T * 8).arrayBuffer());
}

/** The channels of a series combined into one cube held in memory (see
 *  {@link combineFids}), with its samples. The channels must be FIDs on one grid. */
export async function combineChannels(
  channels: SpectraCube[],
  name: string,
): Promise<{ cube: SpectraCube; samples: Float32Array }> {
  const first = channels[0];
  if (!first) throw new Error(`${name}: no channels to combine`);
  if (!channels.every((c) => c.isTimeDomain)) throw new Error(`${name}: channels stored as spectra do not combine`);
  if (channels.some((c) => String(c.shape) !== String(first.shape))) {
    throw new Error(`${name}: the channels differ in shape`);
  }
  const [X, Y, Z, T] = first.shape;
  const slab = X * Y * T * 2;
  const samples = new Float32Array(slab * Z);
  for (let z = 0; z < Z; z++) {
    const slices = await Promise.all(channels.map((c) => storedSlice(c, z)));
    combineFids(slices, T, samples.subarray(z * slab, (z + 1) * slab));
  }
  const cube: SpectraCube = {
    ...first,
    name,
    file: new File([samples.buffer as ArrayBuffer], `${name}.f32`),
    dataOffset: 0,
    files: undefined,
    dataOffsets: undefined,
    sources: [...new Set(channels.flatMap((c) => c.sources ?? c.files ?? [c.file]))],
  };
  return { cube, samples };
}
