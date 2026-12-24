"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type Quill from "quill";
import styles from "./mobile-format-bar.module.css";

/**
 * Fixed formatting bar for the mobile note/task editors. Coexists with the OS
 * native text-selection bar: the auto Quill bubble is hidden on mobile
 * (quill-custom.css) and this bar is pinned just above the keyboard.
 *
 * Body editor focused → grouped formatting menus:
 *   Aa → font size (Larger 16px / Normal / Smaller 11px)
 *   B  → Bold / Italic / Underline / Strikethrough / Clear formatting
 *   ☰  → Bulleted / Numbered list / Quote / Code block / Clear formatting
 *   AI → (heading "Selected text") Ask AI / Create task
 * Title field focused → a minimal bar: "Whole note:" + Ask AI.
 *
 * Inline formats (bold/italic/underline/strike/size) apply to the SELECTION only
 * via formatText; block formats (list/quote/code) apply to the line. Buttons
 * preventDefault on mousedown (not pointerdown — that eats the tap on Android),
 * which also keeps the title/editor focused while the bar is tapped.
 */
interface MobileFormatBarProps {
  quill: Quill | null;
  selectedText: string;
  onAskAi?: (selectedText: string) => void;
  onCreateTask?: (selectedText: string) => void;
}

const MOBILE_QUERY = "(max-width: 767px)";
type Formats = Record<string, unknown>;
type OpenMenu = "size" | "text" | "blocks" | "ai" | null;

// ── Text-size trigger icon: two Ts (normal weight) that swap between small and
// large and loop, mirroring the Figma spec (node 280-33). ──
const TT_SMALL = 10;
const TT_LARGE = 15;

function SizeTtIcon() {
  const [target, setTarget] = useState(0);
  const [progress, setProgress] = useState(0);
  const current = useRef(0);

  useEffect(() => {
    const from = current.current;
    const startedAt = performance.now();
    let raf = 0;
    let pause = 0;
    const animate = (time: number) => {
      const p = Math.min((time - startedAt) / MORPH_DURATION, 1);
      const next = from + (target - from) * morphEase(p);
      current.current = next;
      setProgress(next);
      if (p < 1) {
        raf = window.requestAnimationFrame(animate);
        return;
      }
      pause = window.setTimeout(() => setTarget((c) => (c === 0 ? 1 : 0)), MORPH_PAUSE);
    };
    raf = window.requestAnimationFrame(animate);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(pause);
    };
  }, [target]);

  const span = TT_LARGE - TT_SMALL;
  const first = TT_SMALL + progress * span; // small → large
  const second = TT_LARGE - progress * span; // large → small
  return (
    <span className={styles.ttIcon} aria-hidden>
      <span className={styles.ttLetter} style={{ fontSize: `${first}px` }}>T</span>
      <span className={styles.ttLetter} style={{ fontSize: `${second}px` }}>T</span>
    </span>
  );
}

// ── Text-styles trigger icon: an "Abc" sample that morphs through the styles it
// controls — normal → bold → italic → underline → strikethrough — then loops.
// Ported from the TobyDS Figma spec (node 280-33). ──
type MorphState = { weight: number; slant: number; underline: number; strike: number };
const MORPH_STATES: MorphState[] = [
  { weight: 400, slant: 0, underline: 0, strike: 0 },
  { weight: 700, slant: 0, underline: 0, strike: 0 },
  { weight: 400, slant: -12, underline: 0, strike: 0 },
  { weight: 400, slant: 0, underline: 1, strike: 0 },
  { weight: 400, slant: 0, underline: 0, strike: 1 },
];
const MORPH_DURATION = 800;
const MORPH_PAUSE = 1600;
const morphEase = (p: number) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);

function AbcMorphIcon() {
  const [stateIndex, setStateIndex] = useState(0);
  const [visual, setVisual] = useState<MorphState>(MORPH_STATES[0]);
  const currentVisual = useRef<MorphState>(MORPH_STATES[0]);

  useEffect(() => {
    const from = { ...currentVisual.current };
    const target = MORPH_STATES[stateIndex];
    const startedAt = performance.now();
    let raf = 0;
    let pause = 0;
    const animate = (time: number) => {
      const p = Math.min((time - startedAt) / MORPH_DURATION, 1);
      const e = morphEase(p);
      const next: MorphState = {
        weight: from.weight + (target.weight - from.weight) * e,
        slant: from.slant + (target.slant - from.slant) * e,
        underline: from.underline + (target.underline - from.underline) * e,
        strike: from.strike + (target.strike - from.strike) * e,
      };
      currentVisual.current = next;
      setVisual(next);
      if (p < 1) {
        raf = window.requestAnimationFrame(animate);
        return;
      }
      pause = window.setTimeout(() => setStateIndex((c) => (c + 1) % MORPH_STATES.length), MORPH_PAUSE);
    };
    raf = window.requestAnimationFrame(animate);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(pause);
    };
  }, [stateIndex]);

  const boldProgress = Math.max(0, Math.min(1, (visual.weight - 400) / 300));
  return (
    <span
      className={styles.abcIcon}
      style={{
        fontWeight: Math.round(visual.weight),
        fontVariationSettings: `"wght" ${visual.weight}`,
        transform: `skewX(${visual.slant}deg)`,
        WebkitTextStrokeWidth: `${boldProgress * 0.4}px`,
      }}
      aria-hidden
    >
      Abc
      <span className={styles.abcUnderline} style={{ transform: `scaleX(${visual.underline})` }} />
      <span className={styles.abcStrike} style={{ transform: `scaleX(${visual.strike})` }} />
    </span>
  );
}

export function MobileFormatBar({ quill, selectedText, onAskAi, onCreateTask }: MobileFormatBarProps) {
  const [isMobile, setIsMobile] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [bodyVisible, setBodyVisible] = useState(false);
  const [titleFocused, setTitleFocused] = useState(false);
  const [formats, setFormats] = useState<Formats>({});
  const [bottom, setBottom] = useState(0);
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const savedRange = useRef<{ index: number; length: number } | null>(null);
  const titleElRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia(MOBILE_QUERY);
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // Body editor focus + active formats.
  useEffect(() => {
    if (!quill) return;
    const sync = () => {
      const range = quill.getSelection();
      setBodyVisible(!!range);
      setFormats(range ? quill.getFormat() : {});
      if (range) savedRange.current = range;
      else setOpenMenu(null);
    };
    quill.on("selection-change", sync);
    quill.on("text-change", sync);
    sync();
    return () => {
      quill.off("selection-change", sync);
      quill.off("text-change", sync);
    };
  }, [quill]);

  // Title-field focus (note/task title textareas carry data-note-title).
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.hasAttribute?.("data-note-title")) {
        titleElRef.current = el as HTMLTextAreaElement;
        setTitleFocused(true);
        setOpenMenu(null);
      }
    };
    const onFocusOut = (e: FocusEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.hasAttribute?.("data-note-title")) {
        // Let focus settle, then hide unless it moved to another title.
        setTimeout(() => {
          const active = document.activeElement as HTMLElement | null;
          if (!active?.hasAttribute?.("data-note-title")) setTitleFocused(false);
        }, 0);
      }
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  // Keep the bar just above the keyboard.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setBottom(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    update();
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);

  // Desktop (> 767px): float the bar over the current selection instead of
  // pinning it to the bottom, only while there's actual selected text. We track
  // the selection geometry here; the clamped position + tail are computed from
  // the real bar size in a layout effect below. Mobile keeps the bottom bar.
  const barRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<{ cx: number; top: number; bottom: number } | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean; tailLeft: number } | null>(null);

  useEffect(() => {
    if (isMobile || !quill || typeof window === "undefined") {
      setAnchor(null);
      return;
    }
    const measure = () => {
      const r = quill.getSelection() || savedRange.current;
      if (!r || r.length === 0) {
        setAnchor(null);
        return;
      }
      let bounds: { left: number; top: number; bottom: number; width: number } | null = null;
      try {
        bounds = quill.getBounds(r.index, r.length) as typeof bounds;
      } catch {
        bounds = null;
      }
      if (!bounds) {
        setAnchor(null);
        return;
      }
      const cRect = quill.container.getBoundingClientRect();
      setAnchor({
        cx: cRect.left + bounds.left + bounds.width / 2,
        top: cRect.top + bounds.top,
        bottom: cRect.top + bounds.bottom,
      });
    };
    measure();
    quill.on("selection-change", measure);
    quill.on("text-change", measure);
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      quill.off("selection-change", measure);
      quill.off("text-change", measure);
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [isMobile, quill]);

  // Clamp the bar inside the viewport, flip it below the selection when there's
  // no room above, and point the tail at the selection — computed before paint
  // from the real bar size so there's no visible jump.
  useLayoutEffect(() => {
    if (isMobile || !anchor || !barRef.current) {
      setPos(null);
      return;
    }
    const barW = barRef.current.offsetWidth;
    const barH = barRef.current.offsetHeight;
    const M = 10;
    const GAP = 12;
    const left = Math.max(M, Math.min(anchor.cx - barW / 2, window.innerWidth - barW - M));
    let top = anchor.top - barH - GAP;
    let below = false;
    if (top < M) {
      top = anchor.bottom + GAP;
      below = true;
    }
    const tailLeft = Math.max(14, Math.min(anchor.cx - left, barW - 14)); // keep the tail on the bar
    setPos({ left, top, below, tailLeft });
  }, [isMobile, anchor]);

  // Keep an open submenu inside the viewport.
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuDown, setMenuDown] = useState(false);
  const [menuShift, setMenuShift] = useState(0);

  // Vertical: menus open upward by default; flip them below the trigger when the
  // bar is too close to the top for an upward menu (~tallest menu height).
  useLayoutEffect(() => {
    setMenuDown(!isMobile && !!pos && pos.top < 190);
  }, [isMobile, pos]);

  // Horizontal: nudge an open menu off the left/right edge. We back out the
  // currently-applied shift so repeated opens don't compound.
  useLayoutEffect(() => {
    if (!openMenu || !menuRef.current) {
      setMenuShift(0);
      return;
    }
    const M = 8;
    const r = menuRef.current.getBoundingClientRect();
    const naturalLeft = r.left - menuShift;
    const naturalRight = r.right - menuShift;
    if (naturalRight > window.innerWidth - M) setMenuShift(window.innerWidth - M - naturalRight);
    else if (naturalLeft < M) setMenuShift(M - naturalLeft);
    else setMenuShift(0);
    // menuShift is intentionally read (not a dep) to back out the applied shift.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openMenu, pos, menuDown, bottom, isMobile]);

  const showBar = titleFocused || bodyVisible;
  if (!mounted || !quill || typeof document === "undefined") return null;
  // Mobile shows on any editor/title focus; desktop shows only with a selection.
  if (isMobile ? !showBar : !anchor) return null;

  // Props shared by every open submenu so it stays on-screen.
  const menuProps = {
    ref: menuRef,
    style: menuShift ? { transform: `translateX(${menuShift}px)` } : undefined,
  };

  const keepFocus = (e: React.MouseEvent) => e.preventDefault();

  // ── Title mode: minimal "Whole note: Ask AI" (mobile only) ──
  if (titleFocused && isMobile) {
    const askWholeNote = () => {
      const title = titleElRef.current?.value?.trim() || "";
      const body = quill.getText().trim();
      const whole = [title, body].filter(Boolean).join("\n");
      if (onAskAi && whole) onAskAi(whole);
    };
    const titleBar = (
      <div className={styles.bar} style={{ bottom }} role="toolbar" aria-label="Note actions">
        <div className={styles.row}>
          <span className={styles.wholeLabel}>Whole note:</span>
          <button type="button" className={cx(styles.trigger, styles.ai)} onMouseDown={keepFocus} onClick={askWholeNote}>
            Ask AI
          </button>
        </div>
      </div>
    );
    return createPortal(titleBar, document.body);
  }

  // ── Body mode: grouped formatting menus ──
  // Inline formats (bold/italic/underline/strike/size) → selection only.
  const applyInline = (name: string, value: unknown) => {
    const r = quill.getSelection() || savedRange.current;
    if (!r) return;
    if (r.length > 0) quill.formatText(r.index, r.length, name, value, "user");
    else quill.format(name, value, "user"); // collapsed cursor: pending format
    setFormats(quill.getFormat());
    setOpenMenu(null);
  };
  const toggleInline = (name: string) => applyInline(name, !formats[name]);
  // Size is a BLOCK format (see quill-editor.tsx): it re-tags the whole line(s) the
  // selection touches, so it's applied with formatLine, not formatText. A collapsed
  // cursor still formats its current line.
  const setSize = (v: string | false) => {
    const r = quill.getSelection() || savedRange.current;
    if (!r) return;
    quill.formatLine(r.index, r.length, "size", v, "user");
    setFormats(quill.getFormat());
    setOpenMenu(null);
  };
  // Block formats (list/quote/code) → the whole line, via the current selection.
  const toggleBlock = (name: string, value: unknown = true) => {
    const r = quill.getSelection() || savedRange.current;
    if (r) quill.setSelection(r.index, r.length, "silent");
    quill.format(name, formats[name] === value ? false : value, "user");
    setFormats(quill.getFormat());
    setOpenMenu(null);
  };
  const clearFmt = () => {
    const r = quill.getSelection() || savedRange.current;
    if (r && r.length) quill.removeFormat(r.index, r.length, "user");
    setFormats(quill.getFormat());
    setOpenMenu(null);
  };

  const size = formats.size as string | undefined;
  const textActive = !!(formats.bold || formats.italic || formats.underline || formats.strike);
  const blocksActive = !!(formats.list || formats.blockquote || formats["code-block"]);
  const openOrClose = (m: Exclude<OpenMenu, null>) => setOpenMenu((cur) => (cur === m ? null : m));

  const item = (key: string, label: React.ReactNode, onClick: () => void, active = false, className?: string) => (
    <button key={key} type="button" className={cx(styles.item, active && styles.itemActive, className)} onMouseDown={keepFocus} onClick={onClick} aria-pressed={active} role="menuitem">
      {label}
      {active && <span className={styles.check} aria-hidden>✓</span>}
    </button>
  );
  const trigger = (m: Exclude<OpenMenu, null>, label: React.ReactNode, active: boolean, className?: string) => (
    <button type="button" className={cx(styles.trigger, (openMenu === m || active) && styles.triggerActive, className)} onMouseDown={keepFocus} onClick={() => openOrClose(m)} aria-haspopup="menu" aria-expanded={openMenu === m}>
      {label}
    </button>
  );
  const clearItem = (key: string) => (
    <>
      <span key={`${key}-div`} className={styles.divider} aria-hidden />
      {item(`${key}-clear`, "Clear formatting", clearFmt)}
    </>
  );

  const bar = (
    <div
      ref={barRef}
      className={cx(styles.bar, !isMobile && styles.barFloating)}
      style={isMobile ? { bottom } : pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999 }}
      role="toolbar"
      aria-label="Formatting"
    >
      {!isMobile && pos && (
        <>
          {/* Stroke tail behind + fill tail in front, so the tail picks up the
              panel's 1px border on its slanted edges. */}
          <span
            className={cx(styles.tailStroke, pos.below && styles.tailUp)}
            style={{ left: pos.tailLeft }}
            aria-hidden
          />
          <span
            className={cx(styles.tail, pos.below && styles.tailUp)}
            style={{ left: pos.tailLeft }}
            aria-hidden
          />
        </>
      )}
      <div className={styles.row}>
        {/* Font size */}
        <div className={styles.group}>
          {trigger("size", <SizeTtIcon />, !!size, styles.aa)}
          {openMenu === "size" && (
            <div className={cx(styles.menu, menuDown && styles.menuDown)} role="menu" {...menuProps}>
              {item("larger", "Larger", () => setSize("16px"), size === "16px", styles.sLarger)}
              {item("normal", "Normal", () => setSize(false), !size)}
              {item("smaller", "Smaller", () => setSize("11px"), size === "11px", styles.sSmaller)}
            </div>
          )}
        </div>

        {/* Text styles */}
        <div className={styles.group}>
          {trigger("text", <AbcMorphIcon />, textActive)}
          {openMenu === "text" && (
            <div className={cx(styles.menu, menuDown && styles.menuDown)} role="menu" {...menuProps}>
              {item("bold", <span><b>B</b>old</span>, () => toggleInline("bold"), !!formats.bold)}
              {item("italic", <span><i>I</i>talic</span>, () => toggleInline("italic"), !!formats.italic)}
              {item("underline", <span><u>U</u>nderline</span>, () => toggleInline("underline"), !!formats.underline)}
              {item("strike", <span><s>S</s>trikethrough</span>, () => toggleInline("strike"), !!formats.strike)}
              {clearItem("text")}
            </div>
          )}
        </div>

        {/* Lists & blocks */}
        <div className={styles.group}>
          {trigger("blocks", "☰", blocksActive)}
          {openMenu === "blocks" && (
            <div className={cx(styles.menu, styles.menuRight, menuDown && styles.menuDown)} role="menu" {...menuProps}>
              {item("bullet", "Bulleted list", () => toggleBlock("list", "bullet"), formats.list === "bullet")}
              {item("ordered", "Numbered list", () => toggleBlock("list", "ordered"), formats.list === "ordered")}
              {item("quote", "Quote", () => toggleBlock("blockquote"), !!formats.blockquote)}
              {item("code", "Code block", () => toggleBlock("code-block"), !!formats["code-block"])}
              {clearItem("blocks")}
            </div>
          )}
        </div>

        {/* AI */}
        <div className={styles.group}>
          {trigger("ai", "AI", false, styles.ai)}
          {openMenu === "ai" && (
            <div className={cx(styles.menu, styles.menuRight, menuDown && styles.menuDown)} role="menu" {...menuProps}>
              <div className={styles.menuHeading}>Selected text</div>
              {onAskAi && item("askai", "Ask AI", () => { setOpenMenu(null); selectedText && onAskAi(selectedText); })}
              {onCreateTask && item("task", "Create task", () => { setOpenMenu(null); selectedText && onCreateTask(selectedText); })}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(bar, document.body);
}

function cx(...parts: Array<string | false | undefined>) {
  return parts.filter(Boolean).join(" ");
}
