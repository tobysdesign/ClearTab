import { beforeEach, describe, expect, it, vi } from "vitest";

// Minimal browser stand-ins (vitest runs in node here).
const store = new Map<string, string>();
const nav = { onLine: true };
vi.stubGlobal("window", {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
  addEventListener: () => {},
  dispatchEvent: () => true,
});
vi.stubGlobal("navigator", nav);
vi.mock("@/lib/api-fetch", () => ({ apiFetch: vi.fn() }));
vi.mock("@/lib/live-sync", () => ({ publishSync: vi.fn() }));

const outbox = await import("./save-outbox");

describe("save outbox", () => {
  beforeEach(() => {
    store.clear();
    nav.onLine = true;
  });

  it("keeps the original base while edits pile up", () => {
    outbox.recordEdit("note", "n1", { title: "a", content: 1 }, { value: { title: "base" }, updatedAt: "t0" });
    outbox.recordEdit("note", "n1", { title: "ab", content: 2 }, { value: { title: "later" }, updatedAt: "t1" });
    const e = outbox.getPendingEntry("note", "n1")!;
    expect(e.payload).toEqual({ title: "ab", content: 2 });
    expect(e.base).toEqual({ title: "base" });
    expect(e.baseUpdatedAt).toBe("t0");
  });

  it("ack removes the entry only when it matches what was saved", () => {
    outbox.recordEdit("note", "n1", { title: "v1" });
    outbox.recordEdit("note", "n1", { title: "v2" }); // typed again while v1 was saving
    outbox.ackSaved("note", "n1", { title: "v1" });
    expect(outbox.getPendingEntry("note", "n1")?.payload).toEqual({ title: "v2" });
    outbox.ackSaved("note", "n1", { title: "v2" });
    expect(outbox.hasPending("note", "n1")).toBe(false);
  });

  it("accumulates partial task updates", () => {
    outbox.recordEdit("task", "t1", { isCompleted: true });
    outbox.recordEdit("task", "t1", { title: "x" });
    expect(outbox.getPendingEntry("task", "t1")?.payload).toEqual({ isCompleted: true, title: "x" });
  });

  it("moves a draft's entry to its real id", () => {
    outbox.recordEdit("note", "draft-1", { title: "d" });
    outbox.renameEntry("note", "draft-1", "real-1");
    expect(outbox.hasPending("note", "draft-1")).toBe(false);
    expect(outbox.getPendingEntry("note", "real-1")?.id).toBe("real-1");
  });

  it("failure keeps the edit, backs off, and reports error / offline", () => {
    vi.useFakeTimers();
    outbox.recordEdit("note", "n1", { title: "v1" });
    outbox.markFailed("note", "n1", new Error("boom"));
    const e = outbox.getPendingEntry("note", "n1")!;
    expect(e.attempts).toBe(1);
    expect(e.nextAttemptAt).toBeGreaterThan(Date.now());
    // One blip stays quiet ("saving" while the quick retry is pending)…
    expect(outbox.getSaveState("note", "n1")).toBe("saving");
    // …a repeat failure is a real error.
    outbox.markFailed("note", "n1", new Error("boom again"));
    expect(outbox.getSaveState("note", "n1")).toBe("error");
    nav.onLine = false;
    expect(outbox.getSaveState("note", "n1")).toBe("offline");
    vi.useRealTimers();
  });

  it("discard drops pending edits", () => {
    outbox.recordEdit("note", "n1", { title: "v1" });
    outbox.discardEntry("note", "n1");
    expect(outbox.hasPending("note", "n1")).toBe(false);
  });
});
