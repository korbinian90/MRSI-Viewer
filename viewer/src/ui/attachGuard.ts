// Ties the teardown of a view to its asynchronous start: a view torn down while
// it still starts is released once the start settles, so nothing the start
// installs outlives the view, and a start that fails after the teardown is quiet.

export interface AttachGuard {
  /** Run `release` once the start has settled; only the first call counts. */
  dispose(release: () => void): void;
}

/** Calls `onReady` when `start` resolves, `onError` when it (or `onReady`) fails, neither after `dispose`. */
export function guardAttach<T>(
  start: Promise<T>,
  onReady: (value: T) => void,
  onError: (err: unknown) => void,
): AttachGuard {
  let disposed = false;
  const settled = start
    .then((v) => {
      if (!disposed) onReady(v);
    })
    .catch((err: unknown) => {
      if (!disposed) onError(err);
    });
  return {
    dispose(release) {
      if (disposed) return;
      disposed = true;
      settled.then(release).catch((err: unknown) => console.error("releasing the view failed:", err));
    },
  };
}
