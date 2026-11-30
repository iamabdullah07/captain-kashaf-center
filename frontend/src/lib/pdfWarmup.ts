/**
 * Warms up the shared pdf.js worker so the first PDF open doesn't
 * pay the worker boot cost. Called once at app startup.
 *
 * The worker URL is served from our own origin via Vite's ?url import,
 * so there is no external CDN dependency.
 */
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

export function warmPdfjsWorker(): void {
  // Set the worker source (idempotent if already set)
  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  }
  // Boot the worker by firing a tiny no-op document load.
  // The load will fail (bad PDF bytes) but the worker process starts.
  const task = pdfjsLib.getDocument({ data: new Uint8Array([0x25, 0x50, 0x44, 0x46]) }); // %PDF
  task.promise.catch(() => {/* expected */ });
}
