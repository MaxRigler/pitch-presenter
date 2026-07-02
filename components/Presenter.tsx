'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { loadPdfFromUrl } from '@/lib/pdf';
import HeadOverlay, { CamState } from './HeadOverlay';

type Phase = 'loading' | 'ready' | 'error';

const DPR_CAP = 2;

export default function Presenter({ deckId }: { deckId: string }) {
  const router = useRouter();

  const [phase, setPhase] = useState<Phase>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [numPages, setNumPages] = useState(0);
  const [page, setPage] = useState(1);
  const [headHidden, setHeadHidden] = useState(false);
  const [trayVisible, setTrayVisible] = useState(false);
  const [camMessage, setCamMessage] = useState('');
  const [camKind, setCamKind] = useState<'blocked' | 'error' | 'fallback' | ''>('');

  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const docRef = useRef<PDFDocumentProxy | null>(null);
  const pageRef = useRef(1);
  pageRef.current = page;

  // Cache of rendered pages keyed by page + viewport signature.
  const cacheRef = useRef<Map<string, Promise<HTMLCanvasElement>>>(new Map());
  const sigRef = useRef('');
  const trayTimerRef = useRef<number>(0);

  // ---------- Load deck ----------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Resolve the deck's storage path (kept server-side; not in the URL).
        const listRes = await fetch('/api/decks', { cache: 'no-store' });
        if (listRes.status === 401) {
          router.replace('/login');
          return;
        }
        const listData = await listRes.json();
        if (!listRes.ok) throw new Error(listData.error || 'Could not load decks');
        const deck = (listData.decks || []).find(
          (d: { id: string }) => d.id === deckId
        );
        if (!deck) throw new Error('Deck not found.');

        // Short-lived signed download URL.
        const urlRes = await fetch('/api/decks/download-url', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path: deck.path }),
        });
        const urlData = await urlRes.json();
        if (!urlRes.ok) throw new Error(urlData.error || 'Could not open deck');

        const doc = await loadPdfFromUrl(urlData.url);
        if (cancelled) {
          doc.destroy();
          return;
        }
        docRef.current = doc;
        setNumPages(doc.numPages);
        setPhase('ready');
      } catch (err) {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : 'Failed to open deck');
        setPhase('error');
      }
    })();
    return () => {
      cancelled = true;
      docRef.current?.destroy().catch(() => {});
      docRef.current = null;
    };
  }, [deckId, router]);

  // ---------- Rendering ----------
  const viewportSig = useCallback(() => {
    const el = rootRef.current;
    const w = el?.clientWidth ?? window.innerWidth;
    const h = el?.clientHeight ?? window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    return `${Math.round(w)}x${Math.round(h)}@${dpr}`;
  }, []);

  const renderToOffscreen = useCallback(
    (pageNum: number): Promise<HTMLCanvasElement> => {
      const doc = docRef.current!;
      const el = rootRef.current!;
      const cw = el.clientWidth;
      const ch = el.clientHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
      return doc.getPage(pageNum).then(async (pdfPage) => {
        const base = pdfPage.getViewport({ scale: 1 });
        const fit = Math.min(cw / base.width, ch / base.height);
        const viewport = pdfPage.getViewport({ scale: fit * dpr });
        const off = document.createElement('canvas');
        off.width = Math.max(1, Math.floor(viewport.width));
        off.height = Math.max(1, Math.floor(viewport.height));
        const ctx = off.getContext('2d')!;
        await pdfPage.render({ canvasContext: ctx, viewport }).promise;
        // Stash the CSS size we should display at.
        (off as unknown as { _cssW: number })._cssW = fit * base.width;
        (off as unknown as { _cssH: number })._cssH = fit * base.height;
        return off;
      });
    },
    []
  );

  const getRendered = useCallback(
    (pageNum: number): Promise<HTMLCanvasElement> => {
      if (pageNum < 1 || pageNum > (docRef.current?.numPages ?? 0)) {
        return Promise.reject(new Error('out of range'));
      }
      const key = `${pageNum}:${sigRef.current}`;
      const cache = cacheRef.current;
      let p = cache.get(key);
      if (!p) {
        p = renderToOffscreen(pageNum);
        cache.set(key, p);
        // Evict entries far from the current page to bound memory.
        for (const k of cache.keys()) {
          const pn = Number(k.split(':')[0]);
          if (Math.abs(pn - pageNum) > 3) cache.delete(k);
        }
      }
      return p;
    },
    [renderToOffscreen]
  );

  const drawPage = useCallback(
    async (pageNum: number) => {
      if (!docRef.current) return;
      try {
        const off = await getRendered(pageNum);
        if (pageRef.current !== pageNum) return; // navigated away mid-render
        const canvas = canvasRef.current!;
        canvas.width = off.width;
        canvas.height = off.height;
        const cssW = (off as unknown as { _cssW: number })._cssW;
        const cssH = (off as unknown as { _cssH: number })._cssH;
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(off, 0, 0);
        // Preload neighbours for instant transitions.
        getRendered(pageNum + 1).catch(() => {});
        getRendered(pageNum - 1).catch(() => {});
      } catch {
        /* out of range or transient */
      }
    },
    [getRendered]
  );

  // Draw whenever the page changes (once ready).
  useEffect(() => {
    if (phase !== 'ready') return;
    sigRef.current = viewportSig();
    drawPage(page);
  }, [page, phase, drawPage, viewportSig]);

  // Re-render on resize / orientation change (cache is size-keyed).
  useEffect(() => {
    if (phase !== 'ready') return;
    let t = 0;
    const onResize = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => {
        const newSig = viewportSig();
        if (newSig !== sigRef.current) {
          sigRef.current = newSig;
          cacheRef.current.clear();
        }
        drawPage(pageRef.current);
      }, 120);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, [phase, drawPage, viewportSig]);

  // ---------- Navigation ----------
  const goTo = useCallback(
    (n: number) => {
      setPage((cur) => {
        const total = docRef.current?.numPages ?? cur;
        const next = Math.max(1, Math.min(total, n));
        return next;
      });
    },
    []
  );
  const next = useCallback(() => goTo(pageRef.current + 1), [goTo]);
  const prev = useCallback(() => goTo(pageRef.current - 1), [goTo]);

  // Keyboard (desktop testing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        next();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        prev();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, prev]);

  // Swipe + two-finger tap on the root (overlay stops its own events).
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    let sx = 0;
    let sy = 0;
    let st = 0;
    let multi = false;

    const onStart = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        multi = true;
        revealTray();
        return;
      }
      multi = false;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      st = performance.now();
    };
    const onEnd = (e: TouchEvent) => {
      if (multi) {
        multi = false;
        return;
      }
      const t = e.changedTouches[0];
      const dx = t.clientX - sx;
      const dy = t.clientY - sy;
      const dt = performance.now() - st;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.6 && dt < 800) {
        if (dx < 0) next();
        else prev();
      }
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchend', onEnd, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchend', onEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next, prev]);

  // ---------- Tray auto-hide ----------
  const revealTray = useCallback(() => {
    setTrayVisible(true);
    window.clearTimeout(trayTimerRef.current);
    trayTimerRef.current = window.setTimeout(() => setTrayVisible(false), 4000);
  }, []);

  useEffect(() => () => window.clearTimeout(trayTimerRef.current), []);

  // ---------- Wake lock ----------
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let released = false;
    const request = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinel> };
        };
        if (nav.wakeLock) {
          lock = await nav.wakeLock.request('screen');
        }
      } catch {
        /* ignore */
      }
    };
    request();
    const onVis = () => {
      if (document.visibilityState === 'visible' && !released) request();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      released = true;
      document.removeEventListener('visibilitychange', onVis);
      lock?.release().catch(() => {});
    };
  }, []);

  const onCamState = useCallback((s: CamState, msg?: string) => {
    if (s === 'blocked' || s === 'error' || s === 'fallback') {
      setCamKind(s);
      setCamMessage(msg || 'Camera unavailable.');
    } else {
      setCamKind('');
      setCamMessage('');
    }
  }, []);

  return (
    <div className="present-root" ref={rootRef}>
      {/* Slide */}
      <div className="slide-stage">
        <canvas ref={canvasRef} className="slide-canvas" />
      </div>

      {/* Tap navigation zones (below the head overlay). */}
      {phase === 'ready' && (
        <>
          <div className="nav-zone left" onClick={prev} />
          <div className="nav-zone right" onClick={next} />
        </>
      )}

      {/* Floating head cutout */}
      {phase === 'ready' && <HeadOverlay hidden={headHidden} onCamState={onCamState} />}

      {/* Camera status banner. Only the genuine permission block tells the user
          to check Safari camera settings; a failed cutout model now falls back
          to the plain camera feed and shows a neutral note instead. */}
      {camMessage && !headHidden && (
        <div className={`cam-banner${camKind === 'fallback' ? ' cam-banner--info' : ''}`}>
          {camKind === 'blocked'
            ? `${camMessage} Slides still work — allow camera access in Safari to show your head.`
            : camKind === 'fallback'
            ? camMessage
            : `${camMessage} Slides still work.`}
        </div>
      )}

      {/* Loading / error states */}
      {phase === 'loading' && (
        <div className="present-status">
          <div className="spinner" />
          <div>Opening deck…</div>
        </div>
      )}
      {phase === 'error' && (
        <div className="present-status">
          <div>⚠️ {errorMsg}</div>
          <button className="pill" onClick={() => router.replace('/library')}>
            Back to library
          </button>
        </div>
      )}

      {/* Minimal control tray (hidden by default) */}
      <button
        className="tray-handle"
        aria-label="Show controls"
        onClick={revealTray}
      >
        •
      </button>

      {trayVisible && phase === 'ready' && (
        <div
          className="tray"
          onMouseEnter={revealTray}
          onTouchStart={(e) => {
            e.stopPropagation();
            revealTray();
          }}
        >
          <button onClick={() => router.replace('/library')}>← Library</button>
          <button onClick={() => setHeadHidden((h) => !h)}>
            {headHidden ? 'Show head' : 'Hide head'}
          </button>
          <span className="counter">
            {page} / {numPages || '–'}
          </span>
        </div>
      )}
    </div>
  );
}
