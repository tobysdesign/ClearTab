"use client";

/**
 * Shown in the editor when the note on screen is being voice-recorded in ANOTHER tab/origin/device
 * (so this tab can't drive the mic directly). It guides the user to the recording tab — via the
 * tab's recording dot or Chrome's Tab Search — and offers the two remote controls we support:
 * stop & transcribe (keeps the recording) or discard.
 */

import React from "react";
import { Button, Tooltip, TooltipTrigger, TooltipContent } from "@cleartab/ui";
import { MicIcon, ChevronDownIcon, CloseIcon, ArrowUpRightIcon } from "@/components/icons";
import styles from "./remote-recording-card.module.css";

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** The away toast shown when a recording is live in another tab and its note isn't on screen.
 *  The whole toast is a link that opens the note here (where the full card + controls live). */
export function RemoteRecordingToast({
  title,
  duration,
  paused,
  onView,
}: {
  title: string | null;
  duration: number;
  paused?: boolean;
  onView: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className={styles.toast} onClick={onView} aria-label="View note">
          <span className={styles.toastText}>
            <span className={styles.toastTitle}>Voice note active in another tab</span>
            <span className={styles.toastMeta}>
              <span className={styles.recDot} aria-hidden />
              {paused ? "Paused" : formatTime(duration)}
              <span className={styles.toastNote}>{title?.trim() || "Untitled"}</span>
            </span>
          </span>
          <span className={styles.toastArrow} aria-hidden>
            <ArrowUpRightIcon size={18} />
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent>View note</TooltipContent>
    </Tooltip>
  );
}

/** The app's recording glyph (public/out icons/recording.svg) — the symbol Chrome shows on a
 *  tab that's capturing audio. Inlined so it can be colored via currentColor. */
function RecordingGlyph({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M8 0C9.104 3.16859e-08 10.1441 0.210503 11.1201 0.631836C12.0961 1.05317 12.9416 1.62376 13.6562 2.34375C14.3762 3.06374 14.9468 3.90923 15.3682 4.87988C15.7895 5.85055 16 6.89067 16 8C16 9.10933 15.7895 10.1495 15.3682 11.1201C14.9468 12.0908 14.3762 12.9363 13.6562 13.6562C12.9363 14.3762 12.0908 14.9468 11.1201 15.3682C10.1495 15.7895 9.10933 16 8 16C6.896 16 5.85588 15.7895 4.87988 15.3682C3.90923 14.9468 3.06374 14.3762 2.34375 13.6562C1.62376 12.9416 1.05317 12.0961 0.631836 11.1201C0.210503 10.1441 3.16862e-08 9.104 0 8C0 6.89067 0.210503 5.85055 0.631836 4.87988C1.05317 3.9039 1.62376 3.05841 2.34375 2.34375C3.06374 1.61843 3.90923 1.04783 4.87988 0.631836C5.85588 0.210503 6.896 0 8 0ZM8 1.59961C6.20267 1.59961 4.69053 2.21872 3.46387 3.45605C2.23726 4.69337 1.61561 6.20805 1.59961 8C1.58361 9.79195 2.20526 11.3066 3.46387 12.5439C4.72253 13.7813 6.23467 14.4004 8 14.4004C9.78667 14.4004 11.3013 13.7813 12.5439 12.5439C13.7866 11.3066 14.4057 9.792 14.4004 8C14.3951 6.208 13.7759 4.69339 12.5439 3.45605C11.3119 2.21872 9.79733 1.59961 8 1.59961ZM8 3C8.69 3 9.3402 3.1312 9.9502 3.39453C10.5602 3.65786 11.0885 4.01484 11.5352 4.46484C11.9852 4.91484 12.3421 5.44314 12.6055 6.0498C12.8688 6.65647 13 7.30667 13 8C13 8.69333 12.8688 9.34353 12.6055 9.9502C12.3421 10.5569 11.9852 11.0852 11.5352 11.5352C11.0852 11.9852 10.5569 12.3421 9.9502 12.6055C9.34353 12.8688 8.69333 13 8 13C7.31 13 6.6598 12.8688 6.0498 12.6055C5.44314 12.3421 4.91484 11.9852 4.46484 11.5352C4.01484 11.0885 3.65786 10.5602 3.39453 9.9502C3.1312 9.3402 3 8.69 3 8C3 7.30667 3.1312 6.65647 3.39453 6.0498C3.65786 5.43981 4.01484 4.91151 4.46484 4.46484C4.91484 4.01151 5.44314 3.65453 6.0498 3.39453C6.6598 3.1312 7.31 3 8 3Z"
        fill="currentColor"
      />
    </svg>
  );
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
          {/* The note title isn't repeated here — it's already shown in the editor title above
              and in the sidebar list. */}
          <span className={styles.title}>Voice note active in another tab</span>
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
          <ChevronDownIcon size={16} />
          <span className={styles.badge2}>2</span>
        </span>
        <span className={styles.tab}>
          <span className={styles.favicon} />
          <span className={styles.tabLabel}>cleartab.app/tab</span>
          <span className={styles.tabRec}>
            <RecordingGlyph size={18} />
            <span className={styles.badge1}>1</span>
          </span>
          <span className={styles.tabClose}>
            <CloseIcon size={14} />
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
