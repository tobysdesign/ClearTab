/**
 * Save outbox — unsaved edits never live only in a tab's memory.
 *
 * Every edit is written here (localStorage) BEFORE it is sent, and removed only once the server
 * has confirmed that exact version. Whatever is left — a failed save, being offline, a tab closed
 * before its debounced save fired, a crash — is retried:
 *   • when the connection comes back, the tab regains focus/visibility, on load,
 *   • and on an exponential backoff while failing.
 * Retries go straight to the API (no widget needed), merge against a newer server version block by
 * block (lib/note-merge.ts) so edits made elsewhere meanwhile aren't overwritten, then broadcast the
 * result to other tabs (lib/live-sync.ts) and to this tab ("cleartab:outbox-flushed").
 *
 * The status API (subscribeSaveStatus) drives the "Saving… / Saved / Couldn't save / Offline" UI.
 */

import { apiFetch } from '@/lib/api-fetch';
import { publishSync } from '@/lib/live-sync';
import { mergeNoteContent, type DeltaLike } from '@/lib/note-merge';

export type OutboxKind = 'note' | 'task';

export interface OutboxEntry {
  kind: OutboxKind;
  id: string;
  /** What to send: for notes { title, content }; for tasks the task fields. */
  payload: Record<string, unknown>;
  /** The server version this edit started from (notes: { title, content }) — merge base. */
  base?: Record<string, unknown> | null;
  baseUpdatedAt?: string | null;
  /** Last time the editing tab touched it (an entry nobody touches for a while is orphaned). */
  touchedAt: number;
  attempts: number;
  nextAttemptAt: number;
  lastError?: string;
}

export type SaveState = 'idle' | 'saving' | 'saved' | 'error' | 'offline';

const STORAGE_KEY = 'cleartab_outbox_v1';
const ORPHAN_MS = 8_000; // untouched this long → no live editor is about to save it
const MAX_BACKOFF_MS = 60_000;

const keyOf = (kind: OutboxKind, id: string) => `${kind}:${id}`;
const isBrowser = () => typeof window !== 'undefined';

function readAll(): Record<string, OutboxEntry> {
  if (!isBrowser()) return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, OutboxEntry>) : {};
  } catch {
    return {};
  }
}

function writeAll(all: Record<string, OutboxEntry>) {
  try {
    if (Object.keys(all).length === 0) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch (error) {
    // Quota exceeded etc. — the in-tab save path still works; we just lose crash safety.
    console.warn('save-outbox: could not persist', error);
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ── Status (per item + overall) ────────────────────────────────────────────────────────────
type Listener = () => void;
const listeners = new Set<Listener>();
const states = new Map<string, SaveState>();
const lastSavedAt = new Map<string, number>();
const savedTimers = new Map<string, ReturnType<typeof setTimeout>>();

function setState(key: string, state: SaveState) {
  const t = savedTimers.get(key);
  if (t) clearTimeout(t);
  savedTimers.delete(key);
  states.set(key, state);
  if (state === 'saved') lastSavedAt.set(key, Date.now());
  if (state === 'saved') {
    // "Saved" is a moment, not a state to keep showing.
    savedTimers.set(
      key,
      setTimeout(() => {
        if (states.get(key) === 'saved') {
          states.set(key, 'idle');
          listeners.forEach((l) => l());
        }
      }, 2_000),
    );
  }
  listeners.forEach((l) => l());
}

export function getSaveState(kind: OutboxKind, id: string | null | undefined): SaveState {
  if (!id) return 'idle';
  const key = keyOf(kind, id);
  const state = states.get(key) ?? 'idle';
  if ((state === 'error' || state === 'saving') && isBrowser() && !navigator.onLine) return 'offline';
  if (state === 'idle' && readAll()[key] && isBrowser() && !navigator.onLine) return 'offline';
  return state;
}

/** When this tab last saw this item confirmed by the server (ms epoch), if it has. */
export function getLastSavedAt(kind: OutboxKind, id: string | null | undefined): number | null {
  if (!id) return null;
  return lastSavedAt.get(keyOf(kind, id)) ?? null;
}

export function subscribeSaveStatus(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ── Recording edits ───────────────────────────────────────────────────────────────────────
/** Record (or update) the latest unsaved version of an item. Call on every edit. */
export function recordEdit(
  kind: OutboxKind,
  id: string,
  payload: Record<string, unknown>,
  base?: { value: Record<string, unknown> | null; updatedAt?: string | null },
) {
  if (!isBrowser() || !id) return;
  const all = readAll();
  const key = keyOf(kind, id);
  const prev = all[key];
  all[key] = {
    kind,
    id,
    // Tasks send partial updates (e.g. just isCompleted): accumulate them. Notes send the whole note.
    payload: kind === 'task' && prev ? { ...prev.payload, ...payload } : payload,
    // Keep the ORIGINAL base while edits pile up — that's what the server had when we started.
    base: prev ? prev.base : base?.value ?? null,
    baseUpdatedAt: prev ? prev.baseUpdatedAt : base?.updatedAt ?? null,
    touchedAt: Date.now(),
    attempts: prev?.attempts ?? 0,
    nextAttemptAt: prev?.nextAttemptAt ?? 0,
    lastError: prev?.lastError,
  };
  writeAll(all);
}

/** A save of this item started (status → Saving…). */
export function markSaving(kind: OutboxKind, id: string) {
  setState(keyOf(kind, id), 'saving');
}

/** The server confirmed `payload`. Drops the entry unless a newer edit was recorded since. */
export function ackSaved(kind: OutboxKind, id: string, payload: Record<string, unknown>) {
  const all = readAll();
  const key = keyOf(kind, id);
  const entry = all[key];
  if (entry && same(entry.payload, payload)) {
    delete all[key];
    writeAll(all);
  } else if (entry) {
    // Newer edits are still pending; their base is now this confirmed version.
    entry.base = payload;
    entry.baseUpdatedAt = new Date().toISOString();
    writeAll(all);
  }
  setState(key, 'saved');
}

/** A draft was created on the server: move its entry (if any) to the real id. */
export function renameEntry(kind: OutboxKind, fromId: string, toId: string) {
  const all = readAll();
  const from = all[keyOf(kind, fromId)];
  if (!from) return;
  delete all[keyOf(kind, fromId)];
  all[keyOf(kind, toId)] = { ...from, id: toId };
  writeAll(all);
}

/** The save failed: keep the entry and retry on a backoff. */
export function markFailed(kind: OutboxKind, id: string, error: unknown) {
  const all = readAll();
  const key = keyOf(kind, id);
  const entry = all[key];
  let attempts = 1;
  if (entry) {
    entry.attempts += 1;
    attempts = entry.attempts;
    // First failure: retry after a second. Then 2s, 4s, 8s … up to a minute.
    entry.nextAttemptAt =
      Date.now() + (attempts === 1 ? 1_000 : Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** Math.min(attempts - 1, 6)));
    entry.lastError = error instanceof Error ? error.message : String(error);
    writeAll(all);
  }
  const offline = isBrowser() && !navigator.onLine;
  // A single blip (e.g. a browser dialog holding the page, a dropped request) shouldn't raise an
  // alarm: stay "Saving…" through the quick first retry; only a repeat failure shows as an error.
  setState(key, offline ? 'offline' : attempts <= 1 ? 'saving' : 'error');
  scheduleFlush();
}

/** Drop an item's pending edits (e.g. it was deleted). */
export function discardEntry(kind: OutboxKind, id: string) {
  const all = readAll();
  if (all[keyOf(kind, id)]) {
    delete all[keyOf(kind, id)];
    writeAll(all);
  }
  states.delete(keyOf(kind, id));
  listeners.forEach((l) => l());
}

export function hasPending(kind: OutboxKind, id: string) {
  return !!readAll()[keyOf(kind, id)];
}

export function getPendingEntry(kind: OutboxKind, id: string): OutboxEntry | undefined {
  return readAll()[keyOf(kind, id)];
}

// ── Flushing (retry) ──────────────────────────────────────────────────────────────────────
const parseContent = (c: unknown): DeltaLike => {
  if (typeof c === 'string') {
    try {
      return JSON.parse(c);
    } catch {
      return { ops: [{ insert: c + '\n' }] };
    }
  }
  return c as DeltaLike;
};

async function sendNote(entry: OutboxEntry): Promise<Record<string, unknown>> {
  let payload = entry.payload;
  // Did the note change on the server since this edit started? Merge rather than overwrite.
  // (GET /api/notes returns the user's list; there's no by-id read.)
  const res = await apiFetch('/api/notes');
  if (res.ok) {
    const body = await res.json().catch(() => null);
    const list: Array<Record<string, any>> = Array.isArray(body?.data) ? body.data : [];
    const server = list.find((n) => n.id === entry.id);
    if (!server && body?.success) return {}; // deleted elsewhere — nothing to save into
    if (server && entry.baseUpdatedAt && server.updatedAt && new Date(server.updatedAt) > new Date(entry.baseUpdatedAt)) {
      const merged = mergeNoteContent(
        parseContent(entry.base?.content),
        parseContent(payload.content),
        parseContent(server.content),
      );
      const titleChangedHere = (entry.base?.title ?? '') !== (payload.title ?? '');
      payload = { ...payload, content: merged, title: titleChangedHere ? payload.title : server.title };
    }
  }
  const put = await apiFetch('/api/notes', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ noteId: entry.id, ...payload }),
  });
  if (!put.ok) throw new Error(`Saving note failed (${put.status})`);
  const saved = (await put.json())?.data;
  if (saved) publishSync({ kind: 'notes', op: 'upsert', item: saved });
  return saved ?? {};
}

/** A draft note that never got created (its tab closed first): create it now. */
async function createDraftNote(entry: OutboxEntry): Promise<Record<string, unknown>> {
  // Never create an empty note from a blank draft.
  const title = ((entry.payload.title as string) ?? '').trim();
  const text = ((parseContent(entry.payload.content)?.ops ?? []) as Array<{ insert?: unknown }>)
    .map((op) => (typeof op.insert === 'string' ? op.insert : ' '))
    .join('')
    .trim();
  if (!title && !text) return {};
  const res = await apiFetch('/api/notes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: (entry.payload.title as string)?.trim() || 'Untitled Note',
      content: entry.payload.content,
      // Same draft id as the editor's own create → the server returns one note, never two.
      temporaryId: entry.id,
    }),
  });
  if (!res.ok) throw new Error(`Creating note failed (${res.status})`);
  const saved = (await res.json())?.data;
  if (saved) publishSync({ kind: 'notes', op: 'upsert', item: saved });
  return saved ?? {};
}

async function sendTask(entry: OutboxEntry): Promise<Record<string, unknown>> {
  const put = await apiFetch('/api/tasks', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...entry.payload, id: entry.id }),
  });
  if (put.status === 404) return {};
  if (!put.ok) throw new Error(`Saving task failed (${put.status})`);
  const saved = (await put.json())?.data;
  if (saved) publishSync({ kind: 'tasks', op: 'upsert', item: saved });
  return saved ?? {};
}

let flushing = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleFlush(delay?: number) {
  if (!isBrowser()) return;
  if (flushTimer) clearTimeout(flushTimer);
  const all = Object.values(readAll());
  if (all.length === 0) return;
  const soonest = Math.min(
    ...all.map((e) => (e.attempts > 0 ? e.nextAttemptAt : e.touchedAt + ORPHAN_MS)),
  );
  const wait = delay ?? Math.max(500, soonest - Date.now());
  flushTimer = setTimeout(() => void flushOutbox(), wait);
}

/**
 * Send whatever is due: failed entries past their backoff, and orphaned ones (nobody has touched
 * them for a while — e.g. left by a closed tab). Entries a live editor is still working on are
 * left to that editor's own save. One tab flushes at a time (Web Lock).
 */
export async function flushOutbox(opts: { force?: boolean } = {}) {
  if (!isBrowser() || flushing || !navigator.onLine) return;
  const run = async () => {
    flushing = true;
    try {
      const now = Date.now();
      for (const entry of Object.values(readAll())) {
        const due =
          opts.force ||
          (entry.attempts > 0
            ? now >= entry.nextAttemptAt // a failed save: retry on its backoff
            : now - entry.touchedAt >= ORPHAN_MS); // never sent: only once nobody's editing it
        if (!due) continue;
        const key = keyOf(entry.kind, entry.id);
        setState(key, 'saving');
        try {
          const isDraft = entry.id.startsWith('draft-');
          const saved =
            entry.kind === 'task'
              ? await sendTask(entry)
              : isDraft
                ? await createDraftNote(entry)
                : await sendNote(entry);
          ackSaved(entry.kind, entry.id, entry.payload);
          window.dispatchEvent(
            new CustomEvent('cleartab:outbox-flushed', { detail: { kind: entry.kind, id: entry.id, saved } }),
          );
        } catch (error) {
          markFailed(entry.kind, entry.id, error);
        }
      }
    } finally {
      flushing = false;
      scheduleFlush();
    }
  };
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (locks?.request) {
    await locks.request('cleartab-outbox-flush', { ifAvailable: true }, async (lock) => {
      if (lock) await run();
    });
  } else {
    await run();
  }
}

/** Retry now (the "Retry" button). */
export function retryNow() {
  void flushOutbox({ force: true });
}

let started = false;
/** Start the retry triggers once per tab (online / focus / visible / load). */
export function startOutbox() {
  if (!isBrowser() || started) return;
  started = true;
  const kick = () => {
    listeners.forEach((l) => l()); // online/offline flips the status shown
    void flushOutbox();
  };
  window.addEventListener('online', kick);
  window.addEventListener('offline', () => listeners.forEach((l) => l()));
  window.addEventListener('focus', kick);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') kick();
  });
  // Leftovers from an earlier session: send them shortly after load.
  scheduleFlush(1_500);
}
