"use client";

/**
 * Shown in the editor when the note on screen is being voice-recorded in ANOTHER tab/origin/device
 * (so this tab can't drive the mic directly). It guides the user to the recording tab — via the
 * tab's recording dot or Chrome's Tab Search — and offers the two remote controls we support:
 * stop & transcribe (keeps the recording) or discard.
 */

import React from "react";
import { Button } from "@cleartab/ui";
import { MicIcon, ChevronDownIcon, CloseIcon } from "@/components/icons";
import styles from "./remote-recording-card.module.css";

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function RemoteRecordingCard({
  title,
  duration,
  paused,
  onFinish,
  onDiscard,
}: {
  title: string | null;
  duration: number;
  paused?: boolean;
  onFinish: () => void;
  onDiscard: () => void;
}) {
  return (
    <div className={styles.card} onClick={(e) => e.stopPropagation()}>
      <div className={styles.header}>
        <span className={styles.micBadge} aria-hidden>
          <MicIcon size={16} />
        </span>
        <div className={styles.headerText}>
          <span className={styles.title}>Voice note active in another tab</span>
          <span className={styles.subtitle}>{title?.trim() || "Untitled"}</span>
        </div>
        <span className={styles.timer}>
          <span className={styles.recDot} aria-hidden />
          {paused ? "Paused" : formatTime(duration)}
        </span>
      </div>

      <p className={styles.guidance}>
        To view and transcribe it there, look for the recording symbol{" "}
        <span className={styles.callout}>1</span> on the tab, or find it in Chrome&apos;s Tab Search{" "}
        <span className={styles.callout}>2</span>.
      </p>

      {/* A small illustration of the Chrome tab: the ▾ tab-search control (2) and the tab's live
          recording dot (1). Decorative — real affordances live in the browser chrome. */}
      <div className={styles.tabStrip} aria-hidden>
        <span className={styles.tabSearch}>
          <ChevronDownIcon size={14} />
          <span className={styles.badge2}>2</span>
        </span>
        <span className={styles.tab}>
          <span className={styles.favicon} />
          <span className={styles.tabLabel}>cleartab.app</span>
          <span className={styles.tabRec}>
            <span className={styles.tabRecDot} />
            <span className={styles.badge1}>1</span>
          </span>
          <span className={styles.tabClose}>
            <CloseIcon size={12} />
          </span>
        </span>
      </div>

      <p className={styles.fallback}>
        Can&apos;t get to that tab? You can stop &amp; transcribe it from here (this keeps the
        recording), or discard it to start fresh.
      </p>

      <div className={styles.actions}>
        <Button size="sm" onClick={onFinish}>
          Stop &amp; transcribe
        </Button>
        <button type="button" className={styles.discardLink} onClick={onDiscard}>
          Cancel &amp; discard active recording
        </button>
      </div>
    </div>
  );
}
