// Copies the pdfjs-dist worker into /public so the version always matches the
// installed pdfjs-dist. GlobalWorkerOptions.workerSrc points at /pdf.worker.min.mjs.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const root = join(__dirname, '..');
const publicDir = join(root, 'public');

function resolveWorker() {
  // Resolve relative to the installed pdfjs-dist package.
  const pkgJson = require.resolve('pdfjs-dist/package.json');
  const pkgDir = dirname(pkgJson);
  const candidates = [
    join(pkgDir, 'build', 'pdf.worker.min.mjs'),
    join(pkgDir, 'build', 'pdf.worker.mjs'),
  ];
  return candidates.find((p) => existsSync(p));
}

try {
  const src = resolveWorker();
  if (!src) {
    console.warn('[copy-pdf-worker] Could not locate pdfjs-dist worker; skipping.');
    process.exit(0);
  }
  if (!existsSync(publicDir)) mkdirSync(publicDir, { recursive: true });
  const dest = join(publicDir, 'pdf.worker.min.mjs');
  copyFileSync(src, dest);
  console.log(`[copy-pdf-worker] Copied ${src} -> ${dest}`);
} catch (err) {
  console.warn('[copy-pdf-worker] Failed to copy worker:', err.message);
  // Do not fail the install/build; the viewer surfaces a clear error if missing.
}
