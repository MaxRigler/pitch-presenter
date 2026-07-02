'use client';

import { useEffect, useRef } from 'react';

export type CamState =
  | 'idle'
  | 'starting'
  | 'live'
  | 'blocked'
  | 'error'
  // Camera works but the segmentation model couldn't load: we show the raw
  // (rectangular) camera feed instead of the background-removed cutout.
  | 'fallback';

type Props = {
  hidden: boolean;
  onCamState?: (state: CamState, message?: string) => void;
};

type Transform = { x: number; y: number; scale: number };

const STORAGE_KEY = 'pp_head_transform_v1';
// Self-hosted (same-origin) so the WASM version always matches the installed
// @mediapipe/tasks-vision and iOS Safari privacy/network blocks can't stop the
// load. Assets are placed in /public/mediapipe by scripts/copy-mediapipe-assets.mjs.
const MODEL_URL = '/mediapipe/selfie_segmenter.tflite';
const WASM_ROOT = '/mediapipe/wasm';

const PROC_WIDTH = 320; // downscaled segmentation input width
const TARGET_FPS = 28;

function loadTransform(): Transform {
  if (typeof window === 'undefined') return { x: 0, y: 0, scale: 1 };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const t = JSON.parse(raw);
      if (
        typeof t.x === 'number' &&
        typeof t.y === 'number' &&
        typeof t.scale === 'number'
      ) {
        return t;
      }
    }
  } catch {
    /* ignore */
  }
  // Default: lower-right-ish, reasonable size.
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  return { x: Math.round(vw * 0.58), y: Math.round(vh * 0.42), scale: 1.1 };
}

export default function HeadOverlay({ hidden, onCamState }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const transformRef = useRef<Transform>({ x: 0, y: 0, scale: 1 });
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;

  // Keep latest onCamState without re-running the heavy effect.
  const camCbRef = useRef<Props['onCamState']>(onCamState);
  camCbRef.current = onCamState;

  // ----- Set up camera + MediaPipe segmentation (runs once) -----
  useEffect(() => {
    let stopped = false;
    let raf = 0;
    let segmenter: import('@mediapipe/tasks-vision').ImageSegmenter | null = null;
    let stream: MediaStream | null = null;

    const canvas = canvasRef.current!;
    const video = videoRef.current!;
    const displayCtx = canvas.getContext('2d')!;

    // Offscreen canvases for the pipeline.
    const procCanvas = document.createElement('canvas');
    const procCtx = procCanvas.getContext('2d', { willReadFrequently: true })!;
    const maskCanvas = document.createElement('canvas');
    const maskCtx = maskCanvas.getContext('2d')!;

    let procW = PROC_WIDTH;
    let procH = Math.round((PROC_WIDTH * 3) / 4);
    let lastTs = 0;
    const interval = 1000 / TARGET_FPS;

    function sizeCanvases() {
      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 480;
      procW = PROC_WIDTH;
      procH = Math.max(2, Math.round((PROC_WIDTH * vh) / vw));
      procCanvas.width = procW;
      procCanvas.height = procH;
      maskCanvas.width = procW;
      maskCanvas.height = procH;
      canvas.width = procW;
      canvas.height = procH;
      // Base CSS size (before user pinch-scale): ~34vw wide, aspect preserved.
      const baseW = Math.min(360, Math.round(window.innerWidth * 0.34));
      canvas.style.width = `${baseW}px`;
      canvas.style.height = `${Math.round((baseW * procH) / procW)}px`;
      // Keep the raw-camera fallback video sized to the same box (native aspect).
      video.style.width = `${baseW}px`;
      video.style.height = `${Math.round((baseW * vh) / vw)}px`;
    }

    // Camera works but segmentation couldn't load: show the plain (mirrored)
    // camera feed instead of the transparent cutout, so the presenter's face
    // still appears over the slides.
    function enterFallback(err?: unknown) {
      if (err) console.error('[HeadOverlay] segmentation unavailable:', err);
      canvas.classList.add('hidden');
      video.classList.remove('visually-hidden');
      video.classList.add('cam-fallback');
      sizeCanvases();
      setState('fallback', 'Background removal unavailable — showing plain camera.');
    }

    function setState(s: CamState, msg?: string) {
      if (!stopped) camCbRef.current?.(s, msg);
    }

    async function start() {
      setState('starting');
      // 1) Camera
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
      } catch (err) {
        const name = err instanceof DOMException ? err.name : '';
        if (name === 'NotAllowedError' || name === 'SecurityError') {
          setState('blocked', 'Camera permission was blocked.');
        } else {
          setState('error', 'Could not access the camera.');
        }
        return;
      }
      if (stopped) return;
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        /* autoplay may resolve later */
      }
      await new Promise<void>((res) => {
        if (video.readyState >= 2) return res();
        video.onloadeddata = () => res();
      });
      sizeCanvases();

      // 2) MediaPipe ImageSegmenter (GPU, fall back to CPU)
      try {
        const vision = await import('@mediapipe/tasks-vision');
        const fileset = await vision.FilesetResolver.forVisionTasks(WASM_ROOT);
        const makeOpts = (
          delegate: 'GPU' | 'CPU'
        ): import('@mediapipe/tasks-vision').ImageSegmenterOptions => ({
          baseOptions: { modelAssetPath: MODEL_URL, delegate },
          runningMode: 'VIDEO',
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        });
        try {
          segmenter = await vision.ImageSegmenter.createFromOptions(
            fileset,
            makeOpts('GPU')
          );
        } catch {
          segmenter = await vision.ImageSegmenter.createFromOptions(
            fileset,
            makeOpts('CPU')
          );
        }
      } catch (err) {
        // The camera itself is fine (getUserMedia already succeeded) — only the
        // cutout model failed. Fall back to the raw feed instead of showing nothing.
        enterFallback(err);
        return;
      }
      if (stopped) return;

      setState('live');
      loop();
    }

    function composite(conf: Float32Array, w: number, h: number) {
      // Orient the mask: background usually dominates the four corners. If the
      // corner values are high, the mask is inverted → flip it.
      const c =
        conf[0] +
        conf[w - 1] +
        conf[(h - 1) * w] +
        conf[(h - 1) * w + (w - 1)];
      const invert = c / 4 > 0.5;

      const img = maskCtx.createImageData(w, h);
      const d = img.data;
      const lo = 0.35;
      const hi = 0.65;
      for (let i = 0; i < w * h; i++) {
        let v = conf[i];
        if (invert) v = 1 - v;
        // Soft threshold for a clean silhouette.
        let a = (v - lo) / (hi - lo);
        a = a < 0 ? 0 : a > 1 ? 1 : a;
        const j = i * 4;
        d[j] = 255;
        d[j + 1] = 255;
        d[j + 2] = 255;
        d[j + 3] = (a * 255) | 0;
      }
      maskCtx.putImageData(img, 0, 0);

      // Draw the (mirrored) camera frame, then keep only the person via the
      // feathered mask (destination-in + blur softens hair edges).
      displayCtx.save();
      displayCtx.setTransform(1, 0, 0, 1, 0, 0);
      displayCtx.clearRect(0, 0, w, h);
      displayCtx.globalCompositeOperation = 'source-over';
      displayCtx.filter = 'none';
      // mirror horizontally for a natural selfie view
      displayCtx.translate(w, 0);
      displayCtx.scale(-1, 1);
      displayCtx.drawImage(procCanvas, 0, 0, w, h);
      displayCtx.setTransform(1, 0, 0, 1, 0, 0);
      displayCtx.globalCompositeOperation = 'destination-in';
      displayCtx.filter = 'blur(1.5px)';
      displayCtx.drawImage(maskCanvas, 0, 0, w, h);
      displayCtx.restore();
    }

    function loop() {
      if (stopped) return;
      raf = requestAnimationFrame(loop);
      if (hiddenRef.current) return; // paused while head is hidden
      const now = performance.now();
      if (now - lastTs < interval) return;
      lastTs = now;
      if (video.readyState < 2 || !segmenter) return;

      // Downscale the current video frame into procCanvas.
      procCtx.drawImage(video, 0, 0, procW, procH);
      try {
        segmenter.segmentForVideo(procCanvas, now, (result) => {
          const mask = result.confidenceMasks?.[0];
          if (mask) {
            const arr = mask.getAsFloat32Array();
            composite(arr, mask.width, mask.height);
          }
          result.close();
        });
      } catch {
        /* transient segmentation error; try again next frame */
      }
    }

    start();

    const onResize = () => sizeCanvases();
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);

    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      try {
        segmenter?.close();
      } catch {
        /* ignore */
      }
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // ----- Draggable + pinch-scalable overlay -----
  useEffect(() => {
    const wrap = wrapRef.current!;
    transformRef.current = loadTransform();
    applyTransform();

    let saveTimer = 0;
    function persist() {
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(transformRef.current));
        } catch {
          /* ignore */
        }
      }, 250);
    }

    function applyTransform() {
      const { x, y, scale } = transformRef.current;
      wrap.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    }

    // Gesture state
    let mode: 'none' | 'drag' | 'pinch' = 'none';
    let startX = 0;
    let startY = 0;
    let startTransform: Transform = { x: 0, y: 0, scale: 1 };
    let startDist = 0;
    let startMidX = 0;
    let startMidY = 0;

    function dist(t0: Touch, t1: Touch) {
      const dx = t0.clientX - t1.clientX;
      const dy = t0.clientY - t1.clientY;
      return Math.hypot(dx, dy);
    }

    function onTouchStart(e: TouchEvent) {
      // Capture our own gestures so slide nav never sees them.
      e.stopPropagation();
      e.preventDefault();
      startTransform = { ...transformRef.current };
      if (e.touches.length === 1) {
        mode = 'drag';
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
      } else if (e.touches.length >= 2) {
        mode = 'pinch';
        startDist = dist(e.touches[0], e.touches[1]);
        startMidX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        startMidY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      }
    }

    function onTouchMove(e: TouchEvent) {
      e.stopPropagation();
      e.preventDefault();
      if (mode === 'drag' && e.touches.length === 1) {
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;
        transformRef.current = {
          ...startTransform,
          x: startTransform.x + dx,
          y: startTransform.y + dy,
        };
        applyTransform();
      } else if (mode === 'pinch' && e.touches.length >= 2) {
        const d = dist(e.touches[0], e.touches[1]);
        const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        let scale = startTransform.scale * (d / (startDist || 1));
        scale = Math.max(0.3, Math.min(4, scale));
        transformRef.current = {
          x: startTransform.x + (midX - startMidX),
          y: startTransform.y + (midY - startMidY),
          scale,
        };
        applyTransform();
      }
    }

    function onTouchEnd(e: TouchEvent) {
      e.stopPropagation();
      if (e.touches.length === 0) {
        mode = 'none';
        persist();
      } else if (e.touches.length === 1) {
        // transition from pinch to drag
        mode = 'drag';
        startTransform = { ...transformRef.current };
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
      }
    }

    // Mouse fallback for desktop testing (drag only).
    function onMouseDown(e: MouseEvent) {
      e.stopPropagation();
      e.preventDefault();
      startTransform = { ...transformRef.current };
      startX = e.clientX;
      startY = e.clientY;
      mode = 'drag';
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    }
    function onMouseMove(e: MouseEvent) {
      if (mode !== 'drag') return;
      transformRef.current = {
        ...startTransform,
        x: startTransform.x + (e.clientX - startX),
        y: startTransform.y + (e.clientY - startY),
      };
      applyTransform();
    }
    function onMouseUp() {
      mode = 'none';
      persist();
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    }

    wrap.addEventListener('touchstart', onTouchStart, { passive: false });
    wrap.addEventListener('touchmove', onTouchMove, { passive: false });
    wrap.addEventListener('touchend', onTouchEnd, { passive: false });
    wrap.addEventListener('touchcancel', onTouchEnd, { passive: false });
    wrap.addEventListener('mousedown', onMouseDown);

    const onResize = () => applyTransform();
    window.addEventListener('resize', onResize);

    return () => {
      window.clearTimeout(saveTimer);
      wrap.removeEventListener('touchstart', onTouchStart);
      wrap.removeEventListener('touchmove', onTouchMove);
      wrap.removeEventListener('touchend', onTouchEnd);
      wrap.removeEventListener('touchcancel', onTouchEnd);
      wrap.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, []);

  return (
    <div
      ref={wrapRef}
      className="head-overlay"
      style={{ display: hidden ? 'none' : 'block' }}
    >
      <canvas ref={canvasRef} />
      <video
        ref={videoRef}
        className="visually-hidden"
        playsInline
        muted
        autoPlay
      />
    </div>
  );
}
