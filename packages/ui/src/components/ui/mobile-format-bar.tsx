"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type Quill from "quill";
import styles from "./mobile-format-bar.module.css";

/**
 * Fixed formatting bar for the mobile note/task editors. It coexists with the OS
 * native text-selection bar (which keeps clipboard + the Android AI actions)
 * instead of fighting it: the auto Quill bubble is hidden on mobile (see
 * quill-custom.css) and this bar is pinned just above the on-screen keyboard
 * while the editor is focused, so formatting is always reachable and never
 * stacks on the native bar.
 *
 * Condensed to fit the narrowest phone: core formatting is always visible and
 * the rest lives under a "⋮" menu. Buttons preventDefault their *mousedown* (not
 * pointerdown — that eats the tap on Android) so a tap never blurs the editor or
 * drops the selection.
 */
interface MobileFormatBarProps {
  quill: Quill | null;
  selectedText: string;
  onAskAi?: (selectedText: string) => void;
  onCreateTask?: (selectedText: string) => void;
}

const MOBILE_QUERY = "(max-width: 767px)";
type Formats = Record<string, unknown>;
type OpenMenu = "heading" | "more" | null;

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

  // Show while the editor is focused; mirror its active formats for toggle state.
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

  // Keep the bar just above the on-screen keyboard.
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

  // Re-assert the selection Quill may have dropped, then run an edit on it.
  const withSelection = (fn: () => void) => {
    const r = quill.getSelection() || savedRange.current;
    if (r) quill.setSelection(r.index, r.length, "silent");
    fn();
    setFormats(quill.getFormat());
    setOpenMenu(null);
  };

  const toggle = (name: string, value: unknown = true) =>
    withSelection(() => quill.format(name, formats[name] === value ? false : value, "user"));

  const setHeader = (value: 1 | 2 | false) =>
    withSelection(() => quill.format("header", value, "user"));

  const clearFmt = () =>
    withSelection(() => {
      const r = quill.getSelection();
      if (r && r.length) quill.removeFormat(r.index, r.length, "user");
    });

  const headerValue = formats.header as 1 | 2 | undefined;
  const aaLabel = headerValue === 1 ? "H1" : headerValue === 2 ? "H2" : "Aa";

  // preventDefault on mousedown keeps focus/selection in the editor without
  // eating the tap (unlike pointerdown/touchstart).
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();

  const btn = (
    key: string,
    label: React.ReactNode,
    onClick: () => void,
    opts: { active?: boolean; className?: string; "aria-label"?: string } = {},
  ) => (
    <button
      key={key}
      type="button"
      className={cx(styles.btn, opts.active && styles.active, opts.className)}
      onMouseDown={keepFocus}
      onClick={onClick}
      aria-pressed={opts.active}
      aria-label={opts["aria-label"]}
    >
      {label}
    </button>
  );

  const bar = (
    <div className={styles.bar} style={{ bottom }} role="toolbar" aria-label="Formatting">
      <div className={styles.row}>
        {/* Aa heading menu */}
        <div className={styles.menuWrap}>
          {btn("aa", aaLabel, () => setOpenMenu((m) => (m === "heading" ? null : "heading")), {
            active: openMenu === "heading",
            className: styles.aa,
            "aria-label": "Text style",
          })}
          {openMenu === "heading" && (
            <div className={styles.menu} role="menu">
              {btn("h1", "Heading 1", () => setHeader(headerValue === 1 ? false : 1), { active: headerValue === 1, className: styles.menuItem })}
              {btn("h2", "Heading 2", () => setHeader(headerValue === 2 ? false : 2), { active: headerValue === 2, className: styles.menuItem })}
              {btn("p", "Paragraph", () => setHeader(false), { active: !headerValue, className: styles.menuItem })}
            </div>
          )}
        </div>

        <span className={styles.sep} aria-hidden />
        {btn("bold", <b>B</b>, () => toggle("bold"), { active: !!formats.bold, "aria-label": "Bold" })}
        {btn("italic", <i>I</i>, () => toggle("italic"), { active: !!formats.italic, "aria-label": "Italic" })}
        {btn("underline", <u>U</u>, () => toggle("underline"), { active: !!formats.underline, "aria-label": "Underline" })}
        {btn("strike", <s>S</s>, () => toggle("strike"), { active: !!formats.strike, "aria-label": "Strikethrough" })}
        {btn("bullet", "•", () => toggle("list", "bullet"), { active: formats.list === "bullet", "aria-label": "Bulleted list" })}

        <span className={styles.sep} aria-hidden />
        {/* Overflow: the rest, condensed under one menu. */}
        <div className={styles.menuWrap}>
          {btn("more", "⋯", () => setOpenMenu((m) => (m === "more" ? null : "more")), {
            active: openMenu === "more",
            "aria-label": "More formatting",
          })}
          {openMenu === "more" && (
            <div className={cx(styles.menu, styles.menuRight)} role="menu">
              {btn("ordered", "Numbered list", () => toggle("list", "ordered"), { active: formats.list === "ordered", className: styles.menuItem })}
              {btn("quote", "Quote", () => toggle("blockquote"), { active: !!formats.blockquote, className: styles.menuItem })}
              {btn("code", "Code block", () => toggle("code-block"), { active: !!formats["code-block"], className: styles.menuItem })}
              {btn("clean", "Clear formatting", clearFmt, { className: styles.menuItem })}
              {onAskAi && btn("askai", "Ask AI", () => { setOpenMenu(null); selectedText && onAskAi(selectedText); }, { className: cx(styles.menuItem, styles.askAi) })}
              {onCreateTask && btn("task", "Create task", () => { setOpenMenu(null); selectedText && onCreateTask(selectedText); }, { className: cx(styles.menuItem, styles.task) })}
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
