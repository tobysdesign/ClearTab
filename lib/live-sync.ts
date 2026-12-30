/**
 * Live sync for notes and tasks between open ClearTab tabs/windows.
 *
 * Three layers, fastest first:
 *  1. Same origin (web↔web tabs, or extension↔extension new tabs): every save is broadcast on a
 *     BroadcastChannel and applied by the other tabs immediately — even background tabs.
 *  2. Any tab becoming visible / focused (switching from the extension to a web tab, or coming
 *     back from another device): an immediate refetch from the server.
 *  3. While a tab is visible: a light poll, for side-by-side windows of different origins
 *     (extension + web) and other devices.
 *
 * BroadcastChannel never delivers a message back to the tab that sent it, so a tab never
 * re-applies its own saves.
 */

export type SyncKind = "notes" | "tasks";

export type SyncMessage<T = unknown> =
  | { kind: SyncKind; op: "upsert"; item: T }
  | { kind: SyncKind; op: "delete"; id: string };

const CHANNEL_NAME = "cleartab-live-sync";
const POLL_MS = 10_000;
const MIN_RESYNC_GAP_MS = 1_000;

let channel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  if (!channel) {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return channel;
}

/** Tell the other same-origin tabs about a change this tab just saved. */
export function publishSync<T>(message: SyncMessage<T>) {
  try {
    getChannel()?.postMessage(message);
  } catch (error) {
    // e.g. an item that can't be structured-cloned — the resync layers still cover it
    console.warn("live-sync: broadcast failed", error);
  }
}

/** Receive changes saved in other same-origin tabs. Returns an unsubscribe function. */
export function onSync<T>(kind: SyncKind, handler: (message: SyncMessage<T>) => void) {
  const ch = getChannel();
  if (!ch) return () => {};
  const listener = (event: MessageEvent) => {
    const data = event.data as SyncMessage<T> | undefined;
    if (data && data.kind === kind) handler(data);
  };
  ch.addEventListener("message", listener);
  return () => ch.removeEventListener("message", listener);
}

/**
 * Call `refresh` whenever this tab may be out of date with the server: when it becomes visible
 * or focused, and periodically while it's visible. Throttled so focus + visibility firing
 * together cause one fetch. Returns an unsubscribe function.
 */
export function onResync(refresh: () => void | Promise<void>, pollMs = POLL_MS) {
  if (typeof window === "undefined") return () => {};
  let last = Date.now(); // the widget just loaded on mount
  let running = false;

  const run = () => {
    if (document.visibilityState !== "visible") return;
    const now = Date.now();
    if (running || now - last < MIN_RESYNC_GAP_MS) return;
    last = now;
    running = true;
    Promise.resolve()
      .then(refresh)
      .catch((error) => console.warn("live-sync: resync failed", error))
      .finally(() => {
        running = false;
      });
  };

  const onVisibility = () => {
    if (document.visibilityState === "visible") run();
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("focus", run);
  window.addEventListener("online", run);
  const interval = window.setInterval(run, pollMs);

  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("focus", run);
    window.removeEventListener("online", run);
    window.clearInterval(interval);
  };
}
