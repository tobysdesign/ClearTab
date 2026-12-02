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
 * It drives the same Quill instance the bubble would, so no editor logic changes
 * — it just re-houses the commands. Buttons preventDefault their pointerdown so
 * tapping one never blurs the editor or drops the selection.
 */
interface MobileFormatBarProps {
  quill: Quill | null;
  selectedText: string;
  onAskAi?: (selectedText: string) => void;
  onCreateTask?: (selectedText: string) => void;
}

const MOBILE_QUERY = "(max-width: 767px)";

type Formats = Record<string, unknown>;

export function MobileFormatBar({ quill, selectedText, onAskAi, onCreateTask }: MobileFormatBarProps) {
  const [isMobile, setIsMobile] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const [formats, setFormats] = useState<Formats>({});
  const [bottom, setBottom] = useState(0);
  const [headingOpen, setHeadingOpen] = useState(false);

  useEffect(() => setMounted(true), []);

  // Only on phone-width screens (matches the app's stacked/mobile breakpoint).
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
      if (!range) setHeadingOpen(false);
    };
    quill.on("selection-change", sync);
    quill.on("text-change", sync);
    sync();
    return () => {
      quill.off("selection-change", sync);
      quill.off("text-change", sync);
    };
  }, [quill]);

  // Keep the bar sitting just above the on-screen keyboard.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      // Keyboard height = layout viewport height - visible viewport height - its top offset.
      const keyboard = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setBottom(keyboard);
    };
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    update();
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);

  if (!mounted || !isMobile || !quill || !visible || typeof document === "undefined") return null;

  // Apply a format while keeping focus/selection in the editor.
  const toggle = (name: string, value: unknown = true) => {
    const next = formats[name] === value ? false : value;
    quill.format(name, next);
    setFormats(quill.getFormat());
  };

  const setHeader = (value: 1 | 2 | false) => {
    quill.format("header", value);
    setFormats(quill.getFormat());
    setHeadingOpen(false);
  };

  const headerValue = formats.header as 1 | 2 | undefined;
  const headingLabel = headerValue === 1 ? "H1" : headerValue === 2 ? "H2" : "P";

  // preventDefault on pointerdown so the tap never blurs the editor.
  const hold = (e: React.PointerEvent) => e.preventDefault();

  const btn = (
    key: string,
    label: React.ReactNode,
    onClick: () => void,
    active = false,
    extraClass?: string,
  ) => (
    <button
      key={key}
      type="button"
      className={cx(styles.btn, active && styles.active, extraClass)}
      onPointerDown={hold}
      onClick={onClick}
      aria-pressed={active}
    >
      {label}
    </button>
  );

  const bar = (
    <div className={styles.bar} style={{ bottom }} role="toolbar" aria-label="Formatting">
      <div className={styles.scroll}>
        {onAskAi &&
          btn(
            "askai",
            "Ask AI",
            () => selectedText && onAskAi(selectedText),
            false,
            styles.askAi,
          )}

        <div className={styles.headingWrap}>
          {btn("aa", headingLabel === "P" ? "Aa" : headingLabel, () => setHeadingOpen((o) => !o), headingOpen, styles.aa)}
          {headingOpen && (
            <div className={styles.headingMenu} role="menu">
              {btn("h1", "Heading 1", () => setHeader(headerValue === 1 ? false : 1), headerValue === 1, styles.headingItem)}
              {btn("h2", "Heading 2", () => setHeader(headerValue === 2 ? false : 2), headerValue === 2, styles.headingItem)}
              {btn("p", "Paragraph", () => setHeader(false), !headerValue, styles.headingItem)}
            </div>
          )}
        </div>

        <span className={styles.sep} aria-hidden />
        {btn("bold", <b>B</b>, () => toggle("bold"), !!formats.bold)}
        {btn("italic", <i>I</i>, () => toggle("italic"), !!formats.italic)}
        {btn("underline", <u>U</u>, () => toggle("underline"), !!formats.underline)}
        {btn("strike", <s>S</s>, () => toggle("strike"), !!formats.strike)}

        <span className={styles.sep} aria-hidden />
        {btn("bullet", "•", () => toggle("list", "bullet"), formats.list === "bullet")}
        {btn("ordered", "1.", () => toggle("list", "ordered"), formats.list === "ordered")}
        {btn("quote", "”", () => toggle("blockquote"), !!formats.blockquote)}
        {btn("code", "</>", () => toggle("code-block"), !!formats["code-block"])}

        <span className={styles.sep} aria-hidden />
        {btn("clean", "Clear", () => {
          const range = quill.getSelection();
          if (range) quill.removeFormat(range.index, range.length);
          setFormats(quill.getFormat());
        })}

        {onCreateTask &&
          btn("task", "+ Task", () => selectedText && onCreateTask(selectedText), false, styles.task)}
      </div>
    </div>
  );

  return createPortal(bar, document.body);
}

function cx(...parts: Array<string | false | undefined>) {
  return parts.filter(Boolean).join(" ");
}
