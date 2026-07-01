// Deck objects live flat in the private bucket under `decks/`. The storage key
// encodes both a stable id and the display name so we don't need a separate DB:
//
//   decks/<id>__<base64url(name)>.pdf
//
// - id:   random uuid, used for download/delete
// - name: original display name (base64url so it is key-safe)

export const DECK_PREFIX = 'decks';

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4));
  const bin = atob(padded + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function buildDeckPath(id: string, name: string): string {
  const clean = name.replace(/\.pdf$/i, '').trim() || 'Untitled deck';
  return `${DECK_PREFIX}/${id}__${toBase64Url(clean)}.pdf`;
}

export type ParsedDeck = { id: string; name: string; path: string };

export function parseDeckObject(objectName: string): ParsedDeck | null {
  // objectName is relative to the bucket, e.g. "decks/<id>__<b64>.pdf" OR,
  // depending on the list call, just "<id>__<b64>.pdf".
  const base = objectName.replace(/^decks\//, '').replace(/\.pdf$/i, '');
  const sep = base.indexOf('__');
  if (sep === -1) return null;
  const id = base.slice(0, sep);
  const encoded = base.slice(sep + 2);
  if (!id) return null;
  let name = 'Untitled deck';
  try {
    name = fromBase64Url(encoded);
  } catch {
    name = 'Untitled deck';
  }
  return { id, name, path: `${DECK_PREFIX}/${base}.pdf` };
}

export function isValidId(id: string): boolean {
  return /^[a-zA-Z0-9-]{8,64}$/.test(id);
}
