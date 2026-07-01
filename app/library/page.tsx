'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

type Deck = {
  id: string;
  name: string;
  path: string;
  size: number | null;
  createdAt: string | null;
};

function formatSize(bytes: number | null): string {
  if (!bytes && bytes !== 0) return '';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function LibraryPage() {
  const router = useRouter();
  const [decks, setDecks] = useState<Deck[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [toast, setToast] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await fetch('/api/decks', { cache: 'no-store' });
      if (res.status === 401) {
        router.replace('/login');
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load decks');
      setDecks(data.decks || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load decks');
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    load();
  }, [load]);

  async function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-selecting same file later
    if (!file) return;

    if (file.type && file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      showToast('Please choose a PDF file.');
      return;
    }

    const name = file.name.replace(/\.pdf$/i, '');
    setUploadPct(0);
    try {
      // 1) Ask our server for a signed upload URL (keeps service key server-side).
      const urlRes = await fetch('/api/decks/upload-url', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const urlData = await urlRes.json();
      if (!urlRes.ok) throw new Error(urlData.error || 'Could not start upload');

      // 2) Upload the PDF directly to Supabase (bypasses Vercel body limit).
      await putWithProgress(urlData.signedUrl, file, (pct) => setUploadPct(pct));

      showToast('Deck uploaded.');
      setUploadPct(null);
      await load();
    } catch (err) {
      setUploadPct(null);
      showToast(err instanceof Error ? err.message : 'Upload failed');
    }
  }

  async function onDelete(deck: Deck) {
    if (!confirm(`Delete “${deck.name}”? This cannot be undone.`)) return;
    try {
      const res = await fetch('/api/decks/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: deck.path }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Delete failed');
      setDecks((d) => d.filter((x) => x.id !== deck.id));
      showToast('Deleted.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  async function onLogout() {
    await fetch('/api/logout', { method: 'POST' });
    router.replace('/login');
  }

  function openDeck(deck: Deck) {
    router.push(`/present/${deck.id}`);
  }

  return (
    <div className="library">
      <div className="library-header">
        <h1>Your decks</h1>
        <div className="library-actions">
          <button
            className="pill pill-accent"
            onClick={() => fileRef.current?.click()}
            disabled={uploadPct !== null}
          >
            {uploadPct !== null ? `Uploading ${uploadPct}%` : '＋ Upload PDF'}
          </button>
          <button className="pill" onClick={onLogout}>
            Log out
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf,.pdf"
            className="visually-hidden"
            onChange={onPickFile}
          />
        </div>
      </div>

      {uploadPct !== null && (
        <div className="upload-progress" style={{ marginBottom: 18 }}>
          <div style={{ width: `${uploadPct}%` }} />
        </div>
      )}

      {loading ? (
        <div className="empty">Loading…</div>
      ) : error ? (
        <div className="empty">{error}</div>
      ) : decks.length === 0 ? (
        <div className="empty">
          No decks yet. Tap <strong>Upload PDF</strong> to add one (10–30&nbsp;MB is fine).
        </div>
      ) : (
        <div className="grid">
          {decks.map((deck) => (
            <div key={deck.id} className="deck-card">
              <div className="deck-thumb" onClick={() => openDeck(deck)} role="button">
                <span className="doc-icon">📄</span>
              </div>
              <div className="deck-body">
                <div className="deck-name">{deck.name}</div>
                <div className="deck-meta">{formatSize(deck.size)}</div>
                <div className="deck-actions">
                  <button className="pill pill-accent" onClick={() => openDeck(deck)}>
                    Present
                  </button>
                  <button className="pill btn-danger" onClick={() => onDelete(deck)}>
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

// PUT the file to a Supabase signed upload URL with progress reporting.
function putWithProgress(
  signedUrl: string,
  file: File,
  onProgress: (pct: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', signedUrl, true);
    xhr.setRequestHeader('content-type', 'application/pdf');
    xhr.setRequestHeader('x-upsert', 'true');
    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Upload failed (${xhr.status}): ${xhr.responseText || 'error'}`));
    };
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.send(file);
  });
}
