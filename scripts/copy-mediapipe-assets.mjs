// Self-hosts the MediaPipe Tasks Vision assets so the head-cutout works on iPad
// Safari without depending on third-party CDNs at runtime.
//
// 1. Copies the WASM runtime from the installed @mediapipe/tasks-vision package
//    into /public/mediapipe/wasm. Copying from node_modules guarantees the WASM
//    version always matches the installed JS loader (a version skew silently
//    breaks FilesetResolver/createFromOptions).
// 2. Ensures the selfie segmentation model exists at
//    /public/mediapipe/selfie_segmenter.tflite, downloading it once if missing.
//    The model is committed to the repo, so builds never depend on Google's CDN.
//
// HeadOverlay.tsx points WASM_ROOT at /mediapipe/wasm and MODEL_URL at
// /mediapipe/selfie_segmenter.tflite — same-origin, version-matched.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const root = join(__dirname, '..');
const outDir = join(root, 'public', 'mediapipe');
const wasmOutDir = join(outDir, 'wasm');
const modelDest = join(outDir, 'selfie_segmenter.tflite');

const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

function resolveWasmDir() {
  // The package.json subpath isn't exported, so resolve the main entry and use
  // its directory as the package root; the WASM files live in ./wasm.
  const entry = require.resolve('@mediapipe/tasks-vision');
  const pkgDir = dirname(entry);
  const wasmDir = join(pkgDir, 'wasm');
  return existsSync(wasmDir) ? wasmDir : null;
}

function copyWasm() {
  const wasmDir = resolveWasmDir();
  if (!wasmDir) {
    console.warn(
      '[copy-mediapipe-assets] Could not locate @mediapipe/tasks-vision/wasm; skipping WASM copy.'
    );
    return;
  }
  mkdirSync(wasmOutDir, { recursive: true });
  let count = 0;
  for (const name of readdirSync(wasmDir)) {
    if (name.endsWith('.js') || name.endsWith('.wasm')) {
      copyFileSync(join(wasmDir, name), join(wasmOutDir, name));
      count++;
    }
  }
  console.log(
    `[copy-mediapipe-assets] Copied ${count} WASM file(s) ${wasmDir} -> ${wasmOutDir}`
  );
}

async function ensureModel() {
  if (existsSync(modelDest)) {
    console.log('[copy-mediapipe-assets] Model already present; skipping download.');
    return;
  }
  mkdirSync(outDir, { recursive: true });
  console.log(`[copy-mediapipe-assets] Downloading model ${MODEL_URL}`);
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(modelDest, buf);
  console.log(
    `[copy-mediapipe-assets] Saved model (${buf.length} bytes) -> ${modelDest}`
  );
}

try {
  copyWasm();
  await ensureModel();
} catch (err) {
  // Never fail install/build; the app falls back to the raw camera feed if the
  // model can't load at runtime.
  console.warn('[copy-mediapipe-assets] Failed:', err.message);
}
