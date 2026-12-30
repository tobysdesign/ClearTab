"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Quill from "quill";
import "quill/dist/quill.bubble.css";
import { cn } from "@/lib/utils";
import { MobileFormatBar } from "./mobile-format-bar";

// Register the font-size format as a BLOCK-level CLASS attributor. Two departures
// from Quill's default inline `style` size:
//   1) BLOCK scope — changing the size re-tags the WHOLE paragraph/line
//      (`<p class="ql-size-16px">`), never a `<span>` around part of it. Size is a
//      per-block choice (Larger / Normal / Smaller); bold / italic / underline /
//      strikethrough stay inline.
//   2) CLASS not style — no inline `style="font-size:…"`; the sizes and their
//      line-heights live in quill-custom.css.
// This overrides Quill's default `formats/size`. (Size now rides the block's
// newline in the delta rather than the text run — old inline-sized notes aren't
// preserved, which the owner confirmed is fine.)
const Parchment = Quill.import("parchment") as unknown as {
  Scope: { BLOCK: number };
  ClassAttributor: new (
    attrName: string,
    keyName: string,
    options: { scope: number; whitelist: string[] },
  ) => unknown;
};
const SizeBlock = new Parchment.ClassAttributor("size", "ql-size", {
  scope: Parchment.Scope.BLOCK,
  whitelist: ["11px", "16px"],
});
Quill.register(SizeBlock as never, true);

// A block-level placeholder that reserves its own line in the note while a voice recording is in
// progress. The React recording UI is portaled into its node; it's stripped from saved content
// (see stripVoicePill) so it never persists, and is replaced by the transcript when done.
const VOICE_PILL = "voicepill";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const BlockEmbed = Quill.import("blots/block/embed") as any;
class VoicePillBlot extends BlockEmbed {
  static blotName = VOICE_PILL;
  static tagName = "div";
  static className = "ql-voice-pill";
  static create() {
    const node = super.create();
    node.setAttribute("contenteditable", "false");
    return node;
  }
  static value() {
    return true;
  }
}
Quill.register(VoicePillBlot as never, true);

// Soft line break (Shift+Enter) — a <br> inside the current block, not a new block. Quill 2's
// `blots/embed` appends a cursor-guard node that a void <br> can't hold (it throws), so this
// extends Parchment's atomic EmbedBlot instead. Serialized as { insert: { softbreak: true } }.
const SOFT_BREAK = "softbreak";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const EmbedBlot = (Quill.import("parchment") as any).EmbedBlot;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
class SoftBreakBlot extends (EmbedBlot as any) {
  static blotName = SOFT_BREAK;
  static tagName = "br";
  static value() {
    return true;
  }
}
Quill.register(SoftBreakBlot as never, true);

/** Drop any voice-pill embed from a Delta, so the transient recording UI never gets saved. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function stripVoicePill(content: any) {
  if (!content?.ops) return content;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ops = content.ops.filter(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (op: any) => !(op.insert && typeof op.insert === "object" && VOICE_PILL in op.insert),
  );
  return { ...content, ops };
}

/** The live index of the voice-pill embed in a Quill doc, or -1 if absent. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function findVoicePillIndex(quill: any): number {
  const ops = quill.getContents().ops as Array<{ insert?: unknown }>;
  let index = 0;
  for (const op of ops) {
    if (op.insert && typeof op.insert === "object" && VOICE_PILL in (op.insert as object)) {
      return index;
    }
    index += typeof op.insert === "string" ? op.insert.length : 1;
  }
  return -1;
}

/** An action offered in the editor's "/" menu. */
export interface SlashCommand {
  id: string;
  label: string;
  /** Short hint shown under the label. */
  hint?: string;
  /** Leading glyph (e.g. the same mic icon the header uses). */
  icon?: React.ReactNode;
  /** Invoked with the caret index where the "/" was typed, so actions can target that spot. */
  onSelect: (index?: number) => void;
}

interface QuillEditorProps {
  value?: any;
  onChange?: (content: any) => void;
  className?: string;
  placeholder?: string;
  editable?: boolean;
  onOpenAiChat?: (selectedText: string) => void;
  onCreateTask?: (selectedText: string) => void;
  onBlur?: () => void;
  readOnly?: boolean;
  tabIndex?: number;
  /** Commands offered when the user types "/" at the start of a line. */
  slashCommands?: SlashCommand[];
  /** Reports the caret index as it moves, so callers can remember where to insert later. */
  onCaretChange?: (index: number) => void;
  /** When set, a block placeholder is shown on its own line at this index, hosting `voicePill`. */
  voicePillIndex?: number | null;
  /** The recording UI portaled into the in-flow placeholder (e.g. the inline RecordingPill). */
  voicePill?: React.ReactNode;
  /** Called on ArrowUp from the top editable line (above it only the voice-note UI, or nothing).
   *  Return true to say it was handled (e.g. focus moved to the title) and stop the caret move. */
  onArrowUpAtTop?: () => boolean;
  /** Content merged in from another tab/device (live sync). Unlike `value`, this is applied even
   *  while the user is typing — as a minimal change, so the caret and the block being edited stay
   *  put. Bump `version` to apply a new one. */
  externalContent?: { version: number; content: any } | null;
}

export function QuillEditor({
  value,
  onChange,
  className,
  placeholder = "Enter note details",
  editable = true,
  onOpenAiChat,
  onCreateTask,
  onBlur,
  readOnly = false,
  tabIndex,
  slashCommands,
  onCaretChange,
  voicePillIndex,
  voicePill,
  onArrowUpAtTop,
  externalContent,
}: QuillEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const quillRef = useRef<Quill | null>(null);
  const onArrowUpAtTopRef = useRef(onArrowUpAtTop);
  useEffect(() => {
    onArrowUpAtTopRef.current = onArrowUpAtTop;
  }, [onArrowUpAtTop]);
  // The placeholder blot's DOM node, once inserted — the recording UI portals into it.
  const [pillNode, setPillNode] = useState<HTMLElement | null>(null);
  // Read in the value-sync effect to avoid a setContents that would wipe the live blot.
  const pillActiveRef = useRef(false);
  useEffect(() => {
    pillActiveRef.current = voicePillIndex != null;
  }, [voicePillIndex]);
  // The bubble toolbar is moved into a wrapper on document.body (see init), so
  // React won't remove it with the editor — track it and clean it up ourselves.
  const tooltipRootRef = useRef<HTMLElement | null>(null);
  const [selectedText, setSelectedText] = useState<string>("");
  // Exposed so the mobile formatting bar can drive this same instance.
  const [quillInstance, setQuillInstance] = useState<Quill | null>(null);

  // "/" command menu. `slash` is set to the trigger's position (the "/" index), the typed
  // query after it, and the pixel anchor; null when closed. Mirrored to a ref so the Quill
  // keydown handler (bound once) always sees the latest.
  const slashCommandsRef = useRef(slashCommands);
  useEffect(() => {
    slashCommandsRef.current = slashCommands;
  }, [slashCommands]);
  const [slash, setSlash] = useState<{ index: number; query: string; left: number; top: number } | null>(null);
  const slashRef = useRef(slash);
  useEffect(() => {
    slashRef.current = slash;
  }, [slash]);
  const [slashActive, setSlashActive] = useState(0);
  const slashActiveRef = useRef(0);
  useEffect(() => {
    slashActiveRef.current = slashActive;
  }, [slashActive]);
  // Resolve the commands matching the current query, recomputed as the user types.
  const slashMatches = (slash ? slashCommands ?? [] : []).filter((c) =>
    c.label.toLowerCase().includes(slash?.query.toLowerCase() ?? ""),
  );

  // Open the menu when the current line is "/" + a no-space query, anchored at the caret.
  const detectSlash = useCallback((q: Quill) => {
    const cmds = slashCommandsRef.current;
    if (!cmds || cmds.length === 0) return setSlash(null);
    const sel = q.getSelection();
    if (!sel || sel.length > 0) return setSlash(null);
    const before = q.getText(0, sel.index);
    const lineStart = before.lastIndexOf("\n") + 1; // doc index of the current line's first char
    const lineToCursor = before.slice(lineStart);
    const m = /^\/(\S*)$/.exec(lineToCursor);
    if (!m) return setSlash(null);
    const bounds = q.getBounds(sel.index) as { left: number; bottom: number };
    setSlash({ index: lineStart, query: m[1], left: bounds.left, top: bounds.bottom });
    setSlashActive(0);
  }, []);

  // Run a command: strip the "/query" the user typed, then invoke it.
  const selectSlash = useCallback((cmd?: SlashCommand) => {
    const s = slashRef.current;
    if (!s || !cmd || !quillRef.current) return;
    quillRef.current.deleteText(s.index, 1 + s.query.length, "user");
    setSlash(null);
    cmd.onSelect(s.index);
  }, []);

  // Store callbacks in refs to avoid reinitializing Quill on every callback change
  const onChangeRef = useRef(onChange);
  const onCaretChangeRef = useRef(onCaretChange);
  useEffect(() => {
    onCaretChangeRef.current = onCaretChange;
  }, [onCaretChange]);
  const onBlurRef = useRef(onBlur);
  const onOpenAiChatRef = useRef(onOpenAiChat);
  const onCreateTaskRef = useRef(onCreateTask);
  const selectedTextRef = useRef(selectedText);

  // Keep refs up to date
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onBlurRef.current = onBlur;
  }, [onBlur]);

  useEffect(() => {
    onOpenAiChatRef.current = onOpenAiChat;
  }, [onOpenAiChat]);

  useEffect(() => {
    onCreateTaskRef.current = onCreateTask;
  }, [onCreateTask]);

  useEffect(() => {
    selectedTextRef.current = selectedText;
  }, [selectedText]);

  useEffect(() => {
    if (!editorRef.current || quillRef.current) return;

    // Initialize Quill with bubble theme
    const quill = new Quill(editorRef.current, {
      theme: "bubble",
      placeholder: placeholder,
      readOnly: readOnly || !editable,
      modules: {
        toolbar: {
          container: [
            ["askAi"], // Custom Ask AI button at start
            ["bold", "italic", "underline", "strike"],
            // "Aa" heading picker (H1 / H2 / Paragraph) — styled in quill-custom.css.
            [{ header: [1, 2, false] }],
            [{ list: "bullet" }, { list: "ordered" }],
            ["blockquote", "code-block"],
            ["clean"],
            ["createTask"], // Custom Create Task button at end
          ],
          handlers: {
            askAi: function () {
              if (onOpenAiChatRef.current && selectedTextRef.current) {
                onOpenAiChatRef.current(selectedTextRef.current);
              }
            },
            createTask: function () {
              if (onCreateTaskRef.current && selectedTextRef.current) {
                onCreateTaskRef.current(selectedTextRef.current);
              }
            },
          },
        },
      },
    });

    quillRef.current = quill;
    setQuillInstance(quill);

    // Paste keeps only basic structure and emphasis, so pasted text adopts the
    // note/task's own look. KEPT: bold, italic, and bullet / numbered lists (with
    // their nesting via `indent`). STRIPPED: highlights (background), text colour,
    // font family, font size, underline, strike, headings, quotes, code and links —
    // everything that would import another document's styling. Runs last in the
    // clipboard pipeline, so it filters whatever the built-in matchers built.
    const KEEP = ["bold", "italic", "list", "indent"];
    const Delta = Quill.import("delta") as new () => {
      insert: (text: unknown, attributes?: Record<string, unknown>) => unknown;
      ops: Array<{ insert?: unknown; attributes?: Record<string, unknown> }>;
    };
    quill.clipboard.addMatcher(
      Node.ELEMENT_NODE,
      (_node: Node, delta: { ops: Array<{ insert?: unknown; attributes?: Record<string, unknown> }> }) => {
        const cleaned = new Delta();
        delta.ops.forEach((op) => {
          if (op.insert === undefined) return;
          let kept: Record<string, unknown> | undefined;
          if (op.attributes) {
            for (const k of KEEP) {
              if (op.attributes[k] != null) {
                if (!kept) kept = {};
                kept[k] = op.attributes[k];
              }
            }
          }
          cleaned.insert(op.insert, kept);
        });
        return cleaned as never;
      },
    );

    // Add custom button labels to toolbar after initialization
    const toolbar = editorRef.current.querySelector(".ql-toolbar");
    if (toolbar) {
      // Style Ask AI button
      const askAiBtn = toolbar.querySelector(".ql-askAi");
      if (askAiBtn) {
        askAiBtn.innerHTML = "Ask AI";
        (askAiBtn as HTMLElement).style.cssText = "width: auto; padding: 0 8px; font-size: 12px; color: #a78bfa;";
      }
      // Style Create Task button
      const createTaskBtn = toolbar.querySelector(".ql-createTask");
      if (createTaskBtn) {
        createTaskBtn.innerHTML = "+ Task";
        (createTaskBtn as HTMLElement).style.cssText = "width: auto; padding: 0 8px; font-size: 12px; color: #7dd3fc;";
      }
    }

    // Float the bubble toolbar above the whole page.
    // Quill positions the bubble assuming it can stretch across document.body
    // (its default bounds), but the tooltip actually lives inside .ql-container,
    // which sits inside the note panel's overflow:auto scroll area and the
    // overflow:hidden dashboard wrappers. In a narrow note panel the full-width
    // pill is wider than the panel, so those ancestors clip it (the "Ask AI" / "B"
    // side gets chopped and "+ Task" wraps). Re-parenting the tooltip to <body>
    // and positioning it fixed removes every clipping ancestor and lets us clamp
    // it to the viewport instead.
    const tooltip: any = (quill as any)?.theme?.tooltip;
    if (tooltip?.root) {
      const root: HTMLElement = tooltip.root;
      // Every bubble style (Quill's own quill.bubble.css and our quill-custom.css)
      // is scoped under `.ql-bubble`, which normally lives on .ql-container. Moving
      // the tooltip straight onto <body> would drop it out of that scope and strip
      // all its styling (the pill, icon sizing, colours). Re-create the scope with a
      // zero-size `.ql-bubble` wrapper on <body> so every selector still matches.
      const wrapper = document.createElement("div");
      wrapper.className = "ql-bubble";
      wrapper.appendChild(root);
      document.body.appendChild(wrapper);
      tooltipRootRef.current = wrapper;
      root.style.position = "fixed";
      const arrow = root.querySelector(".ql-tooltip-arrow") as HTMLElement | null;
      const MARGIN = 10; // keep this far from the viewport edges

      tooltip.position = function (reference: {
        left: number;
        top: number;
        bottom: number;
        width: number;
      }) {
        // `reference` is relative to .ql-container; convert to viewport coords.
        const containerRect = quill.container.getBoundingClientRect();
        const rootW = root.offsetWidth;
        const rootH = root.offsetHeight;
        const anchorX = containerRect.left + reference.left + reference.width / 2;
        const selTop = containerRect.top + reference.top;
        const selBottom = containerRect.top + reference.bottom;

        // Horizontal: centre on the selection, then clamp inside the viewport.
        const centredLeft = anchorX - rootW / 2;
        const maxLeft = window.innerWidth - rootW - MARGIN;
        const left = Math.max(MARGIN, Math.min(centredLeft, maxLeft));
        const shift = left - centredLeft; // >0 pushed right, <0 pushed left
        root.style.left = `${left}px`;

        // Vertical: prefer ABOVE the selection so the pill doesn't cover the
        // text just below it; drop below only when there isn't room up top.
        // `ql-flip` makes the arrow point down (pill above); the GAP is baked
        // into `top` because the CSS neutralises Quill's translateY gap so the
        // transform is free for the show/hide spring.
        const GAP = 10;
        let top = selTop - rootH - GAP;
        const above = top >= MARGIN;
        if (!above) {
          top = selBottom + GAP;
        }
        root.classList.toggle("ql-flip", above);
        root.style.top = `${top}px`;
        root.style.marginTop = ""; // neutralise Quill's scroll-offset hack

        // Keep the arrow pointing at the selection after a horizontal clamp.
        if (arrow) {
          arrow.style.marginLeft =
            shift !== 0 ? `${-shift - arrow.offsetWidth / 2}px` : "";
        }
        return shift;
      };

      // The shared MobileFormatBar is now the only formatting toolbar — a bottom
      // bar on mobile and a bar that floats over the selection on desktop — so
      // keep Quill's own bubble permanently hidden on every screen size.
      root.style.display = "none";
      tooltip.show = function () {
        root.style.display = "none";
      };
    }

    if (tabIndex !== undefined) {
      const editableArea = editorRef.current.querySelector(".ql-editor");
      if (editableArea) {
        (editableArea as HTMLElement).tabIndex = tabIndex;
      }
    }

    // Set initial content - only if value exists and has content
    if (value) {
      if (typeof value === "string") {
        try {
          const parsed = JSON.parse(value);
          if (parsed.ops && parsed.ops.length > 0) {
            quill.setContents(parsed);
          }
        } catch {
          // If it's not JSON, treat as plain text
          quill.setText(value);
        }
      } else if (value.ops && value.ops.length > 0) {
        quill.setContents(value);
      }
    }

    // Handle changes - use ref to avoid reinitializing on callback change
    // Only report edits the user made. Loading a note calls setContents (source "api"),
    // which used to count as an edit: opening a note re-saved it and bumped its modified date.
    quill.on("text-change", (_delta, _oldDelta, source) => {
      if (source !== "user") return;
      const content = stripVoicePill(quill.getContents());
      if (onChangeRef.current) {
        onChangeRef.current(content);
      }
      // Defer: in text-change, getSelection() still reports the pre-insert caret.
      setTimeout(() => {
        detectSlash(quill);
        const sel = quill.getSelection();
        if (sel) onCaretChangeRef.current?.(sel.index);
      }, 0);
    });

    // Handle selection changes for AI features AND focus/blur
    quill.on("selection-change", (range) => {
      if (range) {
        onCaretChangeRef.current?.(range.index);
        if (range.length > 0) {
          const text = quill.getText(range.index, range.length).trim();
          setSelectedText(text);
          setSlash(null);
        } else {
          setSelectedText("");
          detectSlash(quill);
        }
      } else {
        // Range is null, meaning blur
        setSlash(null);
        if (onBlurRef.current) {
          onBlurRef.current();
        }
      }
    });

    // "/" menu keyboard: intercept nav / confirm / cancel in the capture phase so it runs
    // before Quill's own Enter / arrow bindings while the menu is open.
    const editorEl = editorRef.current.querySelector(".ql-editor") as HTMLElement | null;
    const onSlashKeyDown = (e: KeyboardEvent) => {
      if (!slashRef.current) return;
      const q = slashRef.current.query.toLowerCase();
      const cmds = (slashCommandsRef.current ?? []).filter((c) => c.label.toLowerCase().includes(q));
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setSlash(null);
        return;
      }
      if (cmds.length === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setSlashActive((i) => (i + 1) % cmds.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setSlashActive((i) => (i - 1 + cmds.length) % cmds.length);
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        selectSlash(cmds[slashActiveRef.current] ?? cmds[0]);
      }
    };
    editorEl?.addEventListener("keydown", onSlashKeyDown, true);

    // Accessibility: reserve Tab for focus navigation instead of Quill's default indent. Capture
    // phase + stopPropagation keeps Quill's keyboard module from handling it; NOT calling
    // preventDefault lets the browser move focus to the next/previous control naturally. Indenting
    // will get its own explicit control. When the "/" menu is open, onSlashKeyDown (above) owns Tab
    // (it confirms the selection), so skip then.
    const onTabFocus = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || slashRef.current) return;
      e.stopPropagation();
    };
    editorEl?.addEventListener("keydown", onTabFocus, true);

    // Return-from-title (Notion-style): the title dispatches this on the editor to drop a new
    // empty block at the very top and move the caret into it. If the first block is already an
    // empty line, just focus it instead of stacking a blank one.
    const onInsertTopBlock = () => {
      const q = quillRef.current;
      if (!q) return;
      // When the voice-recording pill is the first block, Quill drops a plain insertText("\n")
      // AFTER the block embed (so the new line lands *below* the recording UI). To put the line
      // ABOVE it, remove the pill, add the empty top line, then re-add the pill on the line below
      // it — and re-point the portal at the pill's fresh node.
      if (findVoicePillIndex(q) === 0) {
        q.deleteText(0, 1, "api");
        q.insertText(0, "\n", "user");
        q.insertEmbed(1, VOICE_PILL, true, "api");
        const node = editorRef.current?.querySelector(".ql-voice-pill") as HTMLElement | null;
        setPillNode(node ?? null);
        q.setSelection(0, 0, "user");
        q.focus();
        return;
      }
      const firstOp = q.getContents().ops?.[0];
      const firstBlockEmpty =
        !!firstOp && typeof firstOp.insert === "string" && firstOp.insert[0] === "\n";
      if (!firstBlockEmpty) q.insertText(0, "\n", "user"); // new empty block above existing content
      q.setSelection(0, 0, "user");
      q.focus();
    };
    editorEl?.addEventListener("notes:insert-top-block", onInsertTopBlock);

    // ArrowDown from the title moves the caret into the body — the first editable line, skipping
    // any leading voice-note UI block. Pure navigation (no block inserted).
    const onFocusBodyStart = () => {
      const q = quillRef.current;
      if (!q) return;
      let index = 0;
      for (const op of q.getContents().ops || []) {
        if (op.insert && typeof op.insert === "object" && VOICE_PILL in (op.insert as object)) {
          index += 1; // skip a leading voice-pill block
        } else {
          break; // first editable (text) line
        }
      }
      q.setSelection(index, 0, "user");
      q.focus();
    };
    editorEl?.addEventListener("notes:focus-body-start", onFocusBodyStart);

    // ArrowUp from the top editable line leaves the editor for the title (Notion-style). The
    // voice-note UI is a non-editable block, so a line sitting right under it still counts as
    // "the top" — Up skips the UI and jumps to the title.
    const onNavKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "ArrowUp" || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
      const q = quillRef.current;
      if (!q) return;
      const sel = q.getSelection();
      if (!sel || sel.length > 0) return;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const [line] = q.getLine(sel.index) as any;
      if (!line) return;
      // Walk up past any voice-pill blocks; if there's a real editable block above, let Quill
      // handle the move normally.
      let prev = line.prev;
      while (prev && prev.statics?.blotName === VOICE_PILL) prev = prev.prev;
      if (prev) return;
      if (onArrowUpAtTopRef.current?.()) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    editorEl?.addEventListener("keydown", onNavKeyDown, true);

    // Shift+Enter inserts a soft line break (<br>) inside the current block instead of making a
    // new block. Handled in capture so it beats Quill's default Enter binding. Guarded: if the
    // soft-break blot ever misbehaves, we DON'T preventDefault, so it falls back to a new block.
    const onShiftEnter = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
      const q = quillRef.current;
      if (!q) return;
      const sel = q.getSelection();
      if (!sel) return;
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const [currentLeaf] = q.getLeaf(sel.index) as any;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const [nextLeaf] = q.getLeaf(sel.index + 1) as any;
        q.insertEmbed(sel.index, SOFT_BREAK, true, "user");
        // At the end of a block a lone <br> is collapsed by the browser, so the caret wouldn't
        // visibly move — insert a second break in that case.
        if (!nextLeaf || (currentLeaf && nextLeaf && currentLeaf.parent !== nextLeaf.parent)) {
          q.insertEmbed(sel.index, SOFT_BREAK, true, "user");
        }
        q.setSelection(sel.index + 1, 0, "silent");
        e.preventDefault();
        e.stopPropagation();
      } catch (err) {
        console.error("Soft line break failed; falling back to a new block:", err);
      }
    };
    editorEl?.addEventListener("keydown", onShiftEnter, true);

    // Backspace must never delete the voice-pill block. Normal Backspace on an empty line deletes
    // that (empty) block and merges up; but when the block above is the non-editable pill, Quill's
    // default deletes the PILL instead. So when the caret is at the start of a block right under the
    // pill, keep the normal "empty line → delete that block, caret moves up" behaviour but SKIP the
    // pill: remove this empty block and land the caret on the editable line above the pill. A
    // non-empty line just protects the pill (no-op). A trailing empty line can't be removed (Quill
    // needs a final newline), so we only move the caret up past the pill.
    const onBackspace = (e: KeyboardEvent) => {
      if (e.key !== "Backspace" || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
      const q = quillRef.current;
      if (!q) return;
      const sel = q.getSelection();
      if (!sel || sel.length > 0) return;
      const pillIdx = findVoicePillIndex(q);
      // Only act when a backward delete would land on the pill (the char before the caret IS the
      // pill). Index-based, since getLine() at a position right after a block embed is ambiguous.
      if (pillIdx < 0 || sel.index - 1 !== pillIdx) return;
      e.preventDefault();
      e.stopPropagation();
      const lineIsEmpty = q.getText(sel.index, 1) === "\n"; // the line right after the pill
      // Normal empty-line backspace deletes that block and merges up; mirror that but SKIP the
      // non-editable pill — land the caret on the editable line above it.
      let caretAbove = -1;
      if (pillIdx > 0) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const [above] = q.getLine(pillIdx - 1) as any;
        if (above) caretAbove = q.getIndex(above) + Math.max(0, above.length() - 1);
      }
      // Remove this empty block (unless it's the document's trailing line, which must stay).
      if (lineIsEmpty && sel.index + 1 < q.getLength()) q.deleteText(sel.index, 1, "user");
      if (caretAbove >= 0) q.setSelection(caretAbove, 0, "silent");
    };
    editorEl?.addEventListener("keydown", onBackspace, true);

    // Clicking the voice-note UI (a non-editable block embed) otherwise lands a dead caret on the
    // embed, so typing is swallowed. Redirect such clicks to the editable line right after it, so
    // you can click the voice UI and start typing in the block below it.
    const onPillMouseDown = (e: MouseEvent) => {
      const q = quillRef.current;
      if (!q) return;
      const t = e.target;
      if (!(t instanceof Element)) return;
      if (t.closest("button") || t.closest('[role="menu"]') || t.closest('[role="menuitem"]')) {
        return; // let the pill's own controls handle their clicks
      }
      if (!t.closest(".ql-voice-pill")) return; // normal clicks fall through to Quill
      const pillIndex = findVoicePillIndex(q);
      if (pillIndex < 0) return;
      e.preventDefault();
      e.stopPropagation();
      const target = pillIndex + 1;
      if (target >= q.getLength()) q.insertText(target, "\n", "user"); // ensure a line exists below
      q.setSelection(target, 0, "user");
      q.focus();
    };
    editorEl?.addEventListener("mousedown", onPillMouseDown, true);

    return () => {
      editorEl?.removeEventListener("keydown", onSlashKeyDown, true);
      editorEl?.removeEventListener("keydown", onTabFocus, true);
      editorEl?.removeEventListener("keydown", onNavKeyDown, true);
      editorEl?.removeEventListener("keydown", onShiftEnter, true);
      editorEl?.removeEventListener("keydown", onBackspace, true);
      editorEl?.removeEventListener("mousedown", onPillMouseDown, true);
      editorEl?.removeEventListener("notes:insert-top-block", onInsertTopBlock);
      editorEl?.removeEventListener("notes:focus-body-start", onFocusBodyStart);
      // The bubble toolbar lives in a wrapper on <body>, so it survives the editor
      // being unmounted — remove the wrapper explicitly to avoid orphaned pills.
      if (tooltipRootRef.current) {
        tooltipRootRef.current.remove();
        tooltipRootRef.current = null;
      }
      if (quillRef.current) {
        quillRef.current = null;
      }
      setQuillInstance(null);
    };
  }, [placeholder, readOnly, editable]); // ✅ Removed onChange and onBlur from dependencies

  // Update content when value changes externally
  // Live sync: apply merged content as a diff (source "api" → not reported as a user edit, and
  // Quill shifts the selection for changes before the caret). Declared before the value sync so
  // that one then finds nothing different.
  const appliedExternalRef = useRef<number | null>(null);
  useEffect(() => {
    const quill = quillRef.current;
    if (!quill || !externalContent || appliedExternalRef.current === externalContent.version) return;
    if (pillActiveRef.current) return; // a live recording owns the document
    appliedExternalRef.current = externalContent.version;
    const DeltaCtor = Quill.import("delta") as any;
    const target = new DeltaCtor(externalContent.content?.ops ?? [{ insert: "\n" }]);
    const change = quill.getContents().diff(target);
    if (change.ops.length) quill.updateContents(change, "api");
  }, [externalContent]);

  useEffect(() => {
    if (quillRef.current && value !== undefined) {
      let contentToSet;

      if (typeof value === "string") {
        try {
          const parsed = JSON.parse(value);
          if (parsed.ops) {
            contentToSet = parsed;
          }
        } catch {
          // If it's not JSON, treat as plain text
          quillRef.current.setText(value);
          return;
        }
      } else if (value && value.ops && value.ops.length > 0) {
        contentToSet = value;
      } else if (!value || (value.ops && value.ops.length === 0)) {
        // Handle empty/null value by setting empty content
        contentToSet = { ops: [{ insert: "\n" }] };
      }

      if (contentToSet) {
        const currentContent = quillRef.current.getContents();
        // More robust content comparison to prevent unnecessary updates
        const currentOps = currentContent.ops || [];
        const newOps = contentToSet.ops || [];

        // Simple comparison that avoids cursor jumping
        const isDifferent = currentOps.length !== newOps.length ||
          JSON.stringify(currentOps) !== JSON.stringify(newOps);

        // Never resync while a recording placeholder is live — getContents() always differs
        // from the saved (blot-free) value, so this would delete the pill mid-recording.
        // Skip while the user could be typing here. A tab in the background (or a window
        // without focus) keeps the editor as its activeElement, so hasFocus() alone would
        // block updates synced from another tab — but nobody is typing in it, so apply them
        // and keep the caret where it was.
        const quill = quillRef.current;
        const pageActive =
          typeof document === "undefined" ||
          (document.visibilityState === "visible" && document.hasFocus());
        const userMayBeTyping = quill.hasFocus() && pageActive;
        if (isDifferent && !userMayBeTyping && !pillActiveRef.current) {
          const selection = quill.hasFocus() ? quill.getSelection() : null;
          quill.setContents(contentToSet);
          if (selection) {
            const max = Math.max(0, quill.getLength() - 1);
            quill.setSelection(Math.min(selection.index, max), 0, "silent");
          }
        }
      }
    }
    // Depend on voicePillIndex too: the transcript lands in `value` while the pill is still live
    // (sync skipped), then the pill is removed. Re-running here when voicePillIndex clears to null
    // applies that just-arrived content immediately, instead of waiting for the next stray change.
  }, [value, voicePillIndex]);

  // Insert / move / remove the voice-pill placeholder as recording starts and stops.
  useEffect(() => {
    const quill = quillRef.current;
    if (!quill) return;
    const existing = findVoicePillIndex(quill);
    if (existing >= 0) quill.deleteText(existing, 1, "api");
    if (voicePillIndex == null) {
      setPillNode(null);
      return;
    }
    const at = Math.max(0, Math.min(voicePillIndex, Math.max(0, quill.getLength() - 1)));
    quill.insertEmbed(at, VOICE_PILL, true, "api");
    // Give the voice note the same empty "type here" line below it in EVERY tab, so the note looks
    // identical whether you're the one recording or watching from another tab (and if nothing is
    // typed, all tabs are simply left with one empty block). This is display-only — inserted as
    // "api" so it never reaches the save; when the recording ends the normal content/value sync
    // takes over. Idempotent: skip when there's already an empty line right after the pill.
    if (quill.getText(at + 1, 1) !== "\n") {
      quill.insertText(at + 1, "\n", "api");
    }
    const node = editorRef.current?.querySelector(".ql-voice-pill") as HTMLElement | null;
    setPillNode(node ?? null);
  }, [voicePillIndex]);

  return (
    <div className={cn("relative", className)}>
      {/* Global Quill overrides (font, selection, list markers, block spacing).
          Loaded here so every editor — notes AND tasks — gets them. Browsers
          de-dupe the stylesheet by URL, so rendering it per editor is fine. */}
      <link rel="stylesheet" href="/styles/quill-custom.css" />
      <div ref={editorRef} className="w-full" />
      {pillNode && voicePill ? createPortal(voicePill, pillNode) : null}
      {slash && slashMatches.length > 0 && (
        <div
          className="ql-slash-menu"
          style={{ left: slash.left, top: slash.top + 4 }}
          role="listbox"
          aria-label="Insert"
        >
          {slashMatches.map((c, i) => (
            <button
              key={c.id}
              type="button"
              role="option"
              aria-selected={i === slashActive}
              className={`ql-slash-item${i === slashActive ? " ql-slash-item-active" : ""}`}
              // mousedown (not click) + preventDefault so the editor keeps focus and doesn't blur
              // the menu away before the command runs.
              onMouseDown={(e) => {
                e.preventDefault();
                selectSlash(c);
              }}
              onMouseEnter={() => setSlashActive(i)}
            >
              {c.icon && (
                <span className="ql-slash-icon" aria-hidden>
                  {c.icon}
                </span>
              )}
              <span className="ql-slash-text">
                <span className="ql-slash-label">{c.label}</span>
                {c.hint && <span className="ql-slash-hint">{c.hint}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
      <MobileFormatBar
        quill={quillInstance}
        selectedText={selectedText}
        onAskAi={onOpenAiChat}
        onCreateTask={onCreateTask}
      />
    </div>
  );
}
