/**
 * Block-level three-way merge for Quill note content (used by live sync).
 *
 * A note is treated as a list of blocks (Quill lines: the text + its trailing "\n", which carries
 * the block's list/indent attributes). Given the version both sides last agreed on (`base`), this
 * tab's version (`local`) and an incoming version (`remote`):
 *  - a block only the remote side changed takes the remote version,
 *  - a block only this tab changed keeps the local version,
 *  - a block both sides changed keeps the LOCAL version (the user's own typing always wins).
 * So an update from another tab flows into every block except the ones being edited here.
 */

export type DeltaOp = { insert?: unknown; attributes?: Record<string, unknown>; [key: string]: unknown };
export type DeltaLike = { ops?: DeltaOp[] } | null | undefined;

type Block = { ops: DeltaOp[]; key: string };

/** Split a document delta into blocks (one per line, newline op included). */
export function splitBlocks(delta: DeltaLike): Block[] {
  const blocks: Block[] = [];
  let current: DeltaOp[] = [];
  // Coalesce adjacent same-format text so equal blocks always compare equal, however the
  // source delta happened to chunk them ("ab" vs "a" + "b").
  const push = (op: DeltaOp) => {
    const last = current[current.length - 1];
    if (
      last &&
      typeof last.insert === "string" &&
      typeof op.insert === "string" &&
      last.insert !== "\n" &&
      op.insert !== "\n" &&
      JSON.stringify(last.attributes ?? null) === JSON.stringify(op.attributes ?? null)
    ) {
      current[current.length - 1] = { ...last, insert: last.insert + op.insert };
      return;
    }
    current.push(op);
  };
  for (const op of delta?.ops ?? []) {
    if (typeof op.insert !== "string") {
      push(op); // embeds (images, etc.) live inside their line
      continue;
    }
    const parts = op.insert.split("\n");
    parts.forEach((text, i) => {
      if (text) push(op.attributes ? { insert: text, attributes: op.attributes } : { insert: text });
      if (i < parts.length - 1) {
        // A newline ends the block; its attributes are the block's format
        push(op.attributes ? { insert: "\n", attributes: op.attributes } : { insert: "\n" });
        blocks.push({ ops: current, key: JSON.stringify(current) });
        current = [];
      }
    });
  }
  if (current.length) blocks.push({ ops: current, key: JSON.stringify(current) });
  return blocks;
}

function joinBlocks(blocks: Block[]): { ops: DeltaOp[] } {
  return { ops: blocks.flatMap((b) => b.ops) };
}

/** For each index of `a`, the index in `b` it's matched to by an LCS alignment (or -1). */
function lcsMatch(a: string[], b: string[]): number[] {
  const n = a.length;
  const m = b.length;
  // dp[i][j] = LCS length of a[i..], b[j..]
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const match = new Array<number>(n).fill(-1);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      match[i] = j;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  return match;
}

const sameKeys = (x: Block[], y: Block[]) =>
  x.length === y.length && x.every((b, i) => b.key === y[i].key);

type Hunk = { bStart: number; bEnd: number; blocks: Block[] };

/** The remote side's changes as hunks: base[bStart, bEnd) was replaced by `blocks`. */
function remoteHunks(B: Block[], R: Block[], toR: number[]): Hunk[] {
  const hunks: Hunk[] = [];
  let i = 0; // base
  let k = 0; // remote
  for (let b = 0; b <= B.length; b++) {
    const isEnd = b === B.length;
    if (!isEnd && toR[b] === -1) continue; // changed/removed on the remote side
    const r = isEnd ? R.length : toR[b];
    if (b > i || r > k) hunks.push({ bStart: i, bEnd: b, blocks: R.slice(k, r) });
    i = b + 1;
    k = r + 1;
  }
  return hunks;
}

const MAX_CELLS = 4_000_000; // LCS table guard (~2000 × 2000 blocks)

export function mergeNoteContent(
  base: DeltaLike,
  local: DeltaLike,
  remote: DeltaLike,
): { ops: DeltaOp[] } {
  const B = splitBlocks(base);
  const L = splitBlocks(local);
  const R = splitBlocks(remote);

  if (sameKeys(L, B)) return joinBlocks(R); // nothing local to keep
  if (sameKeys(R, B) || sameKeys(R, L)) return joinBlocks(L); // nothing new from remote
  if (B.length * Math.max(L.length, R.length) > MAX_CELLS) return joinBlocks(L);

  const bKeys = B.map((b) => b.key);
  const toL = lcsMatch(bKeys, L.map((b) => b.key));
  const toR = lcsMatch(bKeys, R.map((b) => b.key));

  // Replay each remote change onto the local version — unless it touches a block that was
  // changed locally, in which case the local version of that region stays (local wins).
  const edits: { at: number; remove: number; blocks: Block[] }[] = [];
  for (const h of remoteHunks(B, R, toR)) {
    if (h.bEnd > h.bStart) {
      // Replacement / deletion: every base block in the range must be untouched locally and
      // still contiguous in the local version.
      let ok = true;
      for (let b = h.bStart; b < h.bEnd; b++) {
        if (toL[b] === -1 || (b > h.bStart && toL[b] !== toL[b - 1] + 1)) {
          ok = false;
          break;
        }
      }
      if (ok) edits.push({ at: toL[h.bStart], remove: h.bEnd - h.bStart, blocks: h.blocks });
    } else {
      // Pure insertion: anchor after the previous base block (or before the next one).
      const prev = h.bStart > 0 ? toL[h.bStart - 1] : -2;
      const next = h.bStart < B.length ? toL[h.bStart] : L.length;
      const at = prev >= 0 ? prev + 1 : h.bStart === 0 ? 0 : next >= 0 ? next : -1;
      if (at >= 0) edits.push({ at, remove: 0, blocks: h.blocks });
    }
  }

  const out = [...L];
  edits
    .sort((a, b) => b.at - a.at || b.remove - a.remove)
    .forEach((e) => out.splice(e.at, e.remove, ...e.blocks));
  return joinBlocks(out);
}
