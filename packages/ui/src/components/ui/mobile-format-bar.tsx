"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type Quill from "quill";
import styles from "./mobile-format-bar.module.css";

/**
 * Fixed formatting bar for the mobile note/task editors. Coexists with the OS
 * native text-selection bar (clipboard + Android AI actions): the auto Quill
 * bubble is hidden on mobile (quill-custom.css) and this bar is pinned just
 * above the keyboard while the editor is focused.
 *
 * Main tray is four grouped buttons, each opening a menu upward:
 *   Aa  → Heading 1 / Heading 2 / Paragraph
 *   B   → Bold / Italic / Underline / Strikethrough / Clear formatting
 *   ☰   → Bullet list / Numbered list / Quote / Code block
 *   AI  → (heading "Selected text") Ask AI / Create task
 *
 * Buttons preventDefault on mousedown (not pointerdown — that eats the tap on
 * Android) so a tap never blurs the editor or drops the selection.
 */
interface MobileFormatBarProps {
  quill: Quill | null;
  selectedText: string;
  onAskAi?: (selectedText: string) => void;
  onCreateTask?: (selectedText: string) => void;
}

const MOBILE_QUERY = "(max-width: 767px)";
type Formats = Record<string, unknown>;
type OpenMenu = "heading" | "text" | "blocks" | "ai" | null;

export function MobileFormatBar({ quill, selectedText, onAskAi, onCreateTask }: MobileFormatBarProps) {
  const [isMobile, setIsMobile] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const [formats, setFormats] = useState<Formats>({});
  const [bottom, setBottom] = useState(0);
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const savedRange = useRef<{ index: number; length: number } | null>(null);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia(MOBILE_QUERY);
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!quill) return;
    const sync = () => {
      const range = quill.getSelection();
      setVisible(!!range);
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

  if (!mounted || !isMobile || !quill || !visible || typeof document === "undefined") return null;

  const withSelection = (fn: () => void) => {
    const r = quill.getSelection() || savedRange.current;
    if (r) quill.setSelection(r.index, r.length, "silent");
    fn();
    setFormats(quill.getFormat());
    setOpenMenu(null);
  };
  const toggle = (name: string, value: unknown = true) =>
    withSelection(() => quill.format(name, formats[name] === value ? false : value, "user"));
  const setHeader = (value: 1 | 2 | false) => withSelection(() => quill.format("header", value, "user"));
  const clearFmt = () =>
    withSelection(() => {
      const r = quill.getSelection();
      if (r && r.length) quill.removeFormat(r.index, r.length, "user");
    });

  const headerValue = formats.header as 1 | 2 | undefined;
  const aaLabel = headerValue === 1 ? "H1" : headerValue === 2 ? "H2" : "Aa";
  const textActive = !!(formats.bold || formats.italic || formats.underline || formats.strike);
  const blocksActive = !!(formats.list || formats.blockquote || formats["code-block"]);

  const keepFocus = (e: React.MouseEvent) => e.preventDefault();
  const openOrClose = (m: Exclude<OpenMenu, null>) => setOpenMenu((cur) => (cur === m ? null : m));

  const item = (
    key: string,
    label: React.ReactNode,
    onClick: () => void,
    active = false,
    className?: string,
  ) => (
    <button
      key={key}
      type="button"
      className={cx(styles.item, active && styles.itemActive, className)}
      onMouseDown={keepFocus}
      onClick={onClick}
      aria-pressed={active}
      role="menuitem"
    >
      {label}
      {active && <span className={styles.check} aria-hidden>✓</span>}
    </button>
  );

  const trigger = (m: Exclude<OpenMenu, null>, label: React.ReactNode, active: boolean, className?: string) => (
    <button
      type="button"
      className={cx(styles.trigger, (openMenu === m || active) && styles.triggerActive, className)}
      onMouseDown={keepFocus}
      onClick={() => openOrClose(m)}
      aria-haspopup="menu"
      aria-expanded={openMenu === m}
    >
      {label}
    </button>
  );

  const bar = (
    <div className={styles.bar} style={{ bottom }} role="toolbar" aria-label="Formatting">
      <div className={styles.row}>
        {/* Headings */}
        <div className={styles.group}>
          {trigger("heading", aaLabel, !!headerValue, styles.aa)}
          {openMenu === "heading" && (
            <div className={styles.menu} role="menu">
              {item("h1", "Heading 1", () => setHeader(headerValue === 1 ? false : 1), headerValue === 1, styles.h1)}
              {item("h2", "Heading 2", () => setHeader(headerValue === 2 ? false : 2), headerValue === 2, styles.h2)}
              {item("p", "Paragraph", () => setHeader(false), !headerValue)}
            </div>
          )}
        </div>

        {/* Text styles */}
        <div className={styles.group}>
          {trigger("text", <b>B</b>, textActive)}
          {openMenu === "text" && (
            <div className={styles.menu} role="menu">
              {item("bold", <span><b>B</b>old</span>, () => toggle("bold"), !!formats.bold)}
              {item("italic", <span><i>I</i>talic</span>, () => toggle("italic"), !!formats.italic)}
              {item("underline", <span><u>U</u>nderline</span>, () => toggle("underline"), !!formats.underline)}
              {item("strike", <span><s>S</s>trikethrough</span>, () => toggle("strike"), !!formats.strike)}
              <span className={styles.divider} aria-hidden />
              {item("clean", "Clear formatting", clearFmt)}
            </div>
          )}
        </div>

        {/* Lists & blocks */}
        <div className={styles.group}>
          {trigger("blocks", "☰", blocksActive)}
          {openMenu === "blocks" && (
            <div className={cx(styles.menu, styles.menuRight)} role="menu">
              {item("bullet", "Bulleted list", () => toggle("list", "bullet"), formats.list === "bullet")}
              {item("ordered", "Numbered list", () => toggle("list", "ordered"), formats.list === "ordered")}
              {item("quote", "Quote", () => toggle("blockquote"), !!formats.blockquote)}
              {item("code", "Code block", () => toggle("code-block"), !!formats["code-block"])}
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
