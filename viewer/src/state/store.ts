// Reactive app state. Svelte 5 runes used at point of use; this module
// exports plain stores so non-Svelte modules (e.g. NiiVue callbacks) can
// publish without depending on the Svelte runtime.

import type { MetaboliteMap } from "../ingest/map";
import type { SpectralCube } from "../ingest/spectra";

export interface Voxel { x: number; y: number; z: number; }

export interface StudyState {
  anatomicalName: string | null;          // e.g. "prescan_hom"
  selectedMap: string | null;             // e.g. "Glu_walinet"
  voxel: Voxel | null;
  maps: Record<string, MetaboliteMap>;
  spectra: Record<string, SpectralCube>;  // "Spectra_walinet", "Fits_walinet", ...
}

let _state: StudyState = {
  anatomicalName: null,
  selectedMap: null,
  voxel: null,
  maps: {},
  spectra: {},
};

const listeners = new Set<(s: StudyState) => void>();

export function getState(): StudyState {
  return _state;
}

export function setState(patch: Partial<StudyState>) {
  _state = { ..._state, ...patch };
  listeners.forEach((cb) => cb(_state));
}

export function subscribe(cb: (s: StudyState) => void): () => void {
  listeners.add(cb);
  cb(_state);
  return () => listeners.delete(cb);
}
