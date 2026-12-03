"use client";

import React, { useEffect, useRef, useState } from "react";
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

  const showBar = titleFocused || bodyVisible;
  if (!mounted || !isMobile || !quill || !showBar || typeof document === "undefined") return null;

  const keepFocus = (e: React.MouseEvent) => e.preventDefault();

  // ── Title mode: minimal "Whole note: Ask AI" ──
  if (titleFocused) {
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
  const setSize = (v: string | false) => applyInline("size", v);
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
    <div className={styles.bar} style={{ bottom }} role="toolbar" aria-label="Formatting">
      <div className={styles.row}>
        {/* Font size */}
        <div className={styles.group}>
          {trigger("size", "Aa", !!size, styles.aa)}
          {openMenu === "size" && (
            <div className={styles.menu} role="menu">
              {item("larger", "Larger", () => setSize("16px"), size === "16px", styles.sLarger)}
              {item("normal", "Normal", () => setSize(false), !size)}
              {item("smaller", "Smaller", () => setSize("11px"), size === "11px", styles.sSmaller)}
            </div>
          )}
        </div>

        {/* Text styles */}
        <div className={styles.group}>
          {trigger("text", <b>B</b>, textActive)}
          {openMenu === "text" && (
            <div className={styles.menu} role="menu">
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
            <div className={cx(styles.menu, styles.menuRight)} role="menu">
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
            <div className={cx(styles.menu, styles.menuRight)} role="menu">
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
