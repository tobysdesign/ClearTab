import { describe, expect, it } from "vitest";
import { mergeNoteContent, splitBlocks } from "./note-merge";

const doc = (...lines: string[]) => ({ ops: [{ insert: lines.join("\n") + "\n" }] });
const text = (d: { ops: { insert?: unknown }[] }) =>
  d.ops.map((o) => (typeof o.insert === "string" ? o.insert : "")).join("");

describe("splitBlocks", () => {
  it("splits on newlines and keeps block attributes on the newline", () => {
    const blocks = splitBlocks({
      ops: [{ insert: "a\nb" }, { insert: "\n", attributes: { list: "bullet" } }],
    });
    expect(blocks.map((b) => b.ops)).toEqual([
      [{ insert: "a" }, { insert: "\n" }],
      [{ insert: "b" }, { insert: "\n", attributes: { list: "bullet" } }],
    ]);
  });
});

describe("splitBlocks chunking", () => {
  it("treats differently chunked but equal text as the same block", () => {
    const a = splitBlocks({ ops: [{ insert: "hello world\n" }] });
    const b = splitBlocks({ ops: [{ insert: "hello " }, { insert: "world" }, { insert: "\n" }] });
    expect(a[0].key).toBe(b[0].key);
  });
});

describe("mergeNoteContent", () => {
  const base = doc("one", "two", "three", "four");

  it("takes remote when there are no local edits", () => {
    const remote = doc("one", "TWO", "three", "four");
    expect(text(mergeNoteContent(base, base, remote))).toBe(text(remote));
  });

  it("keeps local when remote has nothing new", () => {
    const local = doc("one", "two!", "three", "four");
    expect(text(mergeNoteContent(base, local, base))).toBe(text(local));
  });

  it("merges edits to different blocks", () => {
    const local = doc("one", "two (typing)", "three", "four");
    const remote = doc("one", "two", "three", "FOUR");
    expect(text(mergeNoteContent(base, local, remote))).toBe(
      text(doc("one", "two (typing)", "three", "FOUR")),
    );
  });

  it("merges edits to adjacent blocks", () => {
    const local = doc("one", "two (typing)", "three", "four");
    const remote = doc("one", "two", "THREE", "four");
    expect(text(mergeNoteContent(base, local, remote))).toBe(
      text(doc("one", "two (typing)", "THREE", "four")),
    );
  });

  it("keeps the local version of a block both sides edited", () => {
    const local = doc("one", "two local", "three", "four");
    const remote = doc("one", "two remote", "three", "FOUR");
    expect(text(mergeNoteContent(base, local, remote))).toBe(
      text(doc("one", "two local", "three", "FOUR")),
    );
  });

  it("takes remote insertions and deletions elsewhere", () => {
    const local = doc("one", "two (typing)", "three", "four");
    const remote = doc("zero", "one", "two", "four", "five");
    expect(text(mergeNoteContent(base, local, remote))).toBe(
      text(doc("zero", "one", "two (typing)", "four", "five")),
    );
  });

  it("keeps a block added locally", () => {
    const local = doc("one", "two", "new local", "three", "four");
    const remote = doc("one", "two", "three", "FOUR");
    expect(text(mergeNoteContent(base, local, remote))).toBe(
      text(doc("one", "two", "new local", "three", "FOUR")),
    );
  });

  it("treats a formatting change as a block change", () => {
    const local = doc("one", "two", "three", "four (typing)");
    const remote = {
      ops: [{ insert: "one\n" }, { insert: "two" }, { insert: "\n", attributes: { list: "bullet" } }, { insert: "three\nfour\n" }],
    };
    const merged = mergeNoteContent(base, local, remote);
    expect(text(merged)).toBe(text(doc("one", "two", "three", "four (typing)")));
    expect(merged.ops).toContainEqual({ insert: "\n", attributes: { list: "bullet" } });
  });
});
