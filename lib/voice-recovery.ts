/**
 * Best-effort persistence of an in-progress voice recording, so it survives a refresh / crash
 * / accidental close. Audio chunks stream into IndexedDB as they're captured; on reload the
 * provider can reconstruct the blob and offer to transcribe it into its note.
 *
 * One session at a time. IndexedDB is origin-scoped, so this works for both the website and the
 * extension's new-tab page. Every operation degrades silently on failure (private mode, blocked
 * storage, …) — recording itself never depends on it.
 */

const DB_NAME = "cleartab-voice-recovery";
const DB_VERSION = 1;
const META_STORE = "meta";
const CHUNK_STORE = "chunks";
const META_KEY = "current";

interface SessionMeta {
  noteId: string;
  mimeType: string;
  startedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

// ── Liveness lock ───────────────────────────────────────────────────────────
// A recording tab holds this Web Lock for the whole recording. The browser frees
// it automatically when the tab closes or crashes, so a *held* lock means a
// recording is genuinely live (here or in another tab), while a *free* lock with
// a pending IndexedDB session means that session was interrupted and is
// recoverable. Without this, a second tab opened mid-recording can't tell the two
// apart and wrongly offers to "recover" a recording that is still running.
const LIVE_LOCK = "cleartab-voice-recording-live";
let releaseLiveLock: (() => void) | null = null;

function acquireLiveLock(): void {
  try {
    if (typeof navigator === "undefined" || !navigator.locks) return;
    // Drop any lock this tab is already holding before taking a fresh one.
    releaseLiveLock?.();
    releaseLiveLock = null;
    void navigator.locks
      .request(
        LIVE_LOCK,
        { mode: "exclusive" },
        () => new Promise<void>((resolve) => { releaseLiveLock = resolve; }),
      )
      .catch(() => {});
  } catch {
    /* best-effort */
  }
}

function releaseLiveLock_(): void {
  try {
    releaseLiveLock?.();
  } catch {
    /* ignore */
  } finally {
    releaseLiveLock = null;
  }
}

/**
 * True when a voice recording is actively in progress in this tab or any other
 * tab of this origin. Used to suppress the "recovered recording" prompt for a
 * session that isn't interrupted — it's still being recorded elsewhere.
 * Degrades to false where the Web Locks API is unavailable (prompt behaves as before).
 */
export async function isRecordingLive(): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.locks?.query) return false;
    const snapshot = await navigator.locks.query();
    return (snapshot.held ?? []).some((l) => l.name === LIVE_LOCK);
  } catch {
    return false;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no-indexeddb"));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
      if (!db.objectStoreNames.contains(CHUNK_STORE)) db.createObjectStore(CHUNK_STORE, { autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("indexeddb-open-failed"));
  });
}

function getDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = openDb().catch((e) => {
      dbPromise = null; // allow a later retry
      throw e;
    });
  }
  return dbPromise;
}

function run(db: IDBDatabase, stores: string | string[], mode: IDBTransactionMode, work: (t: IDBTransaction) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
    work(t);
  });
}

/** Lightweight read of the current session's note + start time (no audio reconstruction),
 *  so a tab that opens mid-recording can show which note is recording and roughly how long. */
export async function getSessionMeta(): Promise<{ noteId: string; startedAt: number } | null> {
  try {
    const db = await getDb();
    const meta = await new Promise<SessionMeta | undefined>((resolve, reject) => {
      const t = db.transaction(META_STORE, "readonly");
      const r = t.objectStore(META_STORE).get(META_KEY);
      r.onsuccess = () => resolve(r.result as SessionMeta | undefined);
      r.onerror = () => reject(r.error);
    });
    return meta?.noteId ? { noteId: meta.noteId, startedAt: meta.startedAt } : null;
  } catch {
    return null;
  }
}

// ── Cross-tab recording telemetry ────────────────────────────────────────────
// The recording tab posts its live state (note, elapsed, paused) so OTHER tabs of this origin
// can mirror it (sidebar row, in-note banner, toast) and block a second recording. A
// BroadcastChannel never delivers to its own sender, so only other tabs receive these.
const BROADCAST_NAME = "cleartab-voice-crosstab";
let channel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  try {
    if (typeof BroadcastChannel === "undefined") return null;
    if (!channel) channel = new BroadcastChannel(BROADCAST_NAME);
    return channel;
  } catch {
    return null;
  }
}

export type VoiceBroadcast =
  | {
      type: "state";
      noteId: string;
      title: string | null;
      duration: number;
      paused: boolean;
      insertIndex: number | null;
    }
  | { type: "stopped" }
  | { type: "discard"; noteId: string }
  | { type: "finish"; noteId: string };

export function broadcastVoice(msg: VoiceBroadcast): void {
  try {
    getChannel()?.postMessage(msg);
  } catch {
    /* best-effort */
  }
}

export function onVoiceBroadcast(cb: (msg: VoiceBroadcast) => void): () => void {
  const ch = getChannel();
  if (!ch) return () => {};
  const handler = (e: MessageEvent) => {
    try {
      cb(e.data as VoiceBroadcast);
    } catch {
      /* ignore malformed */
    }
  };
  ch.addEventListener("message", handler);
  return () => ch.removeEventListener("message", handler);
}

/** Start a fresh session: drop any previous one, then record which note it belongs to. */
export async function beginSession(noteId: string, mimeType: string): Promise<void> {
  // Mark this tab as actively recording for the whole session (held until endSession
  // or tab close/crash) so other tabs don't mistake a live recording for a crashed one.
  acquireLiveLock();
  try {
    const db = await getDb();
    await run(db, [META_STORE, CHUNK_STORE], "readwrite", (t) => {
      t.objectStore(META_STORE).clear();
      t.objectStore(CHUNK_STORE).clear();
      t.objectStore(META_STORE).put({ noteId, mimeType, startedAt: Date.now() } as SessionMeta, META_KEY);
    });
  } catch {
    /* best-effort */
  }
}

/** Append one captured chunk. */
export async function appendChunk(blob: Blob): Promise<void> {
  try {
    const db = await getDb();
    await run(db, CHUNK_STORE, "readwrite", (t) => {
      t.objectStore(CHUNK_STORE).add(blob);
    });
  } catch {
    /* best-effort */
  }
}

/** Clear the session — the recording completed normally (transcribed) or was discarded. */
export async function endSession(): Promise<void> {
  // Recording is over (completed or discarded): release the liveness lock so a
  // genuinely-interrupted session later can be detected as recoverable.
  releaseLiveLock_();
  try {
    const db = await getDb();
    await run(db, [META_STORE, CHUNK_STORE], "readwrite", (t) => {
      t.objectStore(META_STORE).clear();
      t.objectStore(CHUNK_STORE).clear();
    });
  } catch {
    /* best-effort */
  }
}

/** If a session was interrupted (never ended), reconstruct its audio for recovery. */
export async function getPendingSession(): Promise<{ noteId: string; blob: Blob } | null> {
  try {
    const db = await getDb();
    const meta = await new Promise<SessionMeta | undefined>((resolve, reject) => {
      const t = db.transaction(META_STORE, "readonly");
      const r = t.objectStore(META_STORE).get(META_KEY);
      r.onsuccess = () => resolve(r.result as SessionMeta | undefined);
      r.onerror = () => reject(r.error);
    });
    if (!meta?.noteId) return null;
    const chunks = await new Promise<Blob[]>((resolve, reject) => {
      const t = db.transaction(CHUNK_STORE, "readonly");
      const r = t.objectStore(CHUNK_STORE).getAll();
      r.onsuccess = () => resolve((r.result as Blob[]) ?? []);
      r.onerror = () => reject(r.error);
    });
    if (chunks.length === 0) return null;
    return { noteId: meta.noteId, blob: new Blob(chunks, { type: meta.mimeType }) };
  } catch {
    return null;
  }
}
