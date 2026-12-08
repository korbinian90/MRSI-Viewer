import { describe, expect, it, vi } from "vitest";
import { guardAttach } from "./attachGuard";

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("guardAttach", () => {
  it("starts the view, then releases it on dispose", async () => {
    const start = deferred<string>();
    const onReady = vi.fn();
    const release = vi.fn();
    const guard = guardAttach(start.promise, onReady, vi.fn());
    start.resolve("ok");
    await flush();
    expect(onReady).toHaveBeenCalledWith("ok");
    guard.dispose(release);
    await flush();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("releases a view disposed while it starts only once the start settles, without readying it", async () => {
    const start = deferred<void>();
    const onReady = vi.fn();
    const release = vi.fn();
    const guard = guardAttach(start.promise, onReady, vi.fn());
    guard.dispose(release);
    guard.dispose(release);
    await flush();
    expect(release).not.toHaveBeenCalled();
    start.resolve();
    await flush();
    expect(onReady).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("reports a failed start, but not one that fails after the dispose", async () => {
    const failed = deferred<void>();
    const onError = vi.fn();
    guardAttach(failed.promise, vi.fn(), onError);
    failed.reject(new Error("no context"));
    await flush();
    expect(onError).toHaveBeenCalledTimes(1);

    const late = deferred<void>();
    const lateError = vi.fn();
    const release = vi.fn();
    guardAttach(late.promise, vi.fn(), lateError).dispose(release);
    late.reject(new Error("context lost"));
    await flush();
    expect(lateError).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("takes an error thrown while readying as a failed start", async () => {
    const onError = vi.fn();
    guardAttach(
      Promise.resolve(),
      () => {
        throw new Error("boom");
      },
      onError,
    );
    await flush();
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
