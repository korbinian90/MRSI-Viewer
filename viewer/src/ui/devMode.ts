// Developer mode: whether the controls for checking a pipeline are shown, kept between visits.

const KEY = "voxelspectrum.devMode";

type Store = Pick<Storage, "getItem" | "setItem">;

function defaultStore(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // storage blocked, e.g. for a file:// page in some browsers
  }
}

/** The stored choice; off when nothing is stored or storage is unavailable. */
export function loadDevMode(store: Store | null = defaultStore()): boolean {
  try {
    return store?.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function saveDevMode(on: boolean, store: Store | null = defaultStore()): void {
  try {
    store?.setItem(KEY, on ? "1" : "0");
  } catch {
    // Not kept; the page still works.
  }
}
