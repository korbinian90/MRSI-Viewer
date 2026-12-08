// The worker of the installed @niivue/dcm2niix, see vite/dcm2niixWorker.ts.
import Dcm2niixWorker from "$dcm2niix-worker?worker&inline";
import { timedRead } from "./loadTrace";

/** Convert one DICOM series to NIfTI in the dcm2niix WASM worker. */
export function runDcm2niix(files: File[], options: { niftiOnly?: boolean } = {}): Promise<File[]> {
  const bytes = files.reduce((n, f) => n + f.size, 0);
  return timedRead("dcm2niix", bytes, () => convert(files, options));
}

async function convert(files: File[], options: { niftiOnly?: boolean }): Promise<File[]> {
  const { niftiOnly = true } = options;
  if (!files || files.length === 0) return [];

  const worker = new Dcm2niixWorker();

  return new Promise<File[]>((resolve, reject) => {
    // Timeout in case the worker hangs or doesn't initialize
    const timeout = setTimeout(() => {
      worker.terminate();
      reject(new Error("dcm2niix worker initialization timed out"));
    }, 15000);

    worker.onmessage = (event: MessageEvent) => {
      if (event.data && event.data.type === "ready") {
        clearTimeout(timeout);

        // Conform file list to format expected by worker.js
        const conformedFileList = Array.from(files).map((file) => ({
          file,
          webkitRelativePath: file.webkitRelativePath || (file as any)._webkitRelativePath || "",
        }));

        // Send work message. Command arguments are empty by default
        worker.postMessage({
          fileList: conformedFileList,
          cmd: [],
        });

        // Setup the onmessage for receiving the processing results
        worker.onmessage = (e: MessageEvent) => {
          worker.terminate();
          if (e.data.type === "error") {
            reject(new Error(e.data.message));
          } else {
            const { convertedFiles, exitCode } = e.data;
            if (exitCode === 0 || exitCode === 3) {
              const result = niftiOnly
                ? (convertedFiles as File[]).filter((f) => /\.nii(\.gz)?$/i.test(f.name))
                : (convertedFiles as File[]);
              resolve(result);
            } else {
              reject(new Error(`dcm2niix processing failed with exit code ${exitCode}`));
            }
          }
        };
      }
    };

    worker.onerror = (error: ErrorEvent) => {
      clearTimeout(timeout);
      worker.terminate();
      reject(new Error(`Worker failed to load: ${error.message}`));
    };
  });
}
