// Client-side pdfjs helpers. The worker is served from /public/pdf.worker.min.mjs
// (copied there on install by scripts/copy-pdf-worker.mjs) so its version always
// matches the installed pdfjs-dist.
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';

let workerConfigured = false;

function ensureWorker() {
  if (workerConfigured) return;
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  workerConfigured = true;
}

export async function loadPdfFromUrl(url: string): Promise<PDFDocumentProxy> {
  ensureWorker();
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Failed to download PDF (${resp.status})`);
  }
  const data = await resp.arrayBuffer();
  const task = pdfjsLib.getDocument({ data });
  return task.promise;
}

export type { PDFDocumentProxy };
