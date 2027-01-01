"use client";

/**
 * RecordingPill — the single voice-recording UI, rendered in two homes (chosen by the caller):
 *   - variant "inline": the first block at the top of the active voice note's editor.
 *   - variant "toast":  a persistent floating pill when that note isn't on screen.
 * It reads the shared recording session, so it self-updates (timer / bars) in either home.
 */

import React from "react";
import {
  Button,
  SimpleDropdown,
  SimpleDropdownItem,
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@cleartab/ui";
import { CheckIcon, PauseIcon, TrashIcon, MicIcon, ArrowUpRightIcon, VoiceIcon } from "@/components/icons";
import { useVoiceRecording, transcribePhaseLabel } from "@/components/providers/voice-recording-provider";
import { ctButton } from "@cleartab/ui";
import { cn } from "@/lib/utils";
import styles from "./recording-pill.module.css";

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

const BAR_COUNT = 18;

/**
 * The mic button that lives beside "Add note". Idle: a mic glyph. While a session runs: a red
 * dot (recording indicator) and disabled — one session at a time. (The reactive ring is a
 * follow-up on this same element.)
 */
export function VoiceMicButton({
  onStart,
  className,
}: {
  onStart: () => void;
  className?: string;
}) {
  const { isActive, remoteRecording } = useVoiceRecording();
  // Blocked while this tab records, or while another tab of this origin is recording.
  const blockedByOtherTab = !isActive && !!remoteRecording;
  const [popoverOpen, setPopoverOpen] = React.useState(false);

  // Another tab is recording: clicking the mic can't start one here, so it opens a popover that
  // explains why and links to the active note (where the full card + controls live).
  if (blockedByOtherTab) {
    const viewNote = () => {
      if (remoteRecording && typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("select-note", { detail: { id: remoteRecording.noteId } }),
        );
      }
      setPopoverOpen(false);
    };
    return (
      <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(ctButton({ icon: true }), styles.micButton, className)}
            aria-label="Voice note active in another tab"
          >
            <VoiceIcon size={20} />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={6} className={styles.micPopover}>
          <span className={styles.micPopoverTitle}>Voice note active in another tab</span>
          <button type="button" className={styles.micPopoverView} onClick={viewNote}>
            <ArrowUpRightIcon size={14} />
            View note
          </button>
        </PopoverContent>
      </Popover>
    );
  }

  return (
    <button
      type="button"
      className={cn(ctButton({ icon: true }), styles.micButton, className)}
      onClick={isActive ? undefined : onStart}
      disabled={isActive}
      aria-label={isActive ? "Recording voice note" : "Record a voice note"}
      title={isActive ? "Recording…" : "Record a voice note"}
    >
      <VoiceIcon size={20} />
    </button>
  );
}

export function RecordingPill({ variant = "inline" }: { variant?: "inline" | "toast" }) {
  const {
    status,
    duration,
    audioData,
    isMuted,
    activeVoiceNoteId,
    recordingNoteTitle,
    transcribePhase,
    finish,
    pause,
    resume,
    toggleMute,
    discard,
  } = useVoiceRecording();

  const transcribing = status === "processing";
  const paused = status === "paused";

  // The bar strip fills its container with thin fixed-width bars, so a wide note editor shows a
  // proper waveform (not a few stretched dashes). Count tracks the container width.
  const barsRef = React.useRef<HTMLSpanElement>(null);
  const [barCount, setBarCount] = React.useState(BAR_COUNT);
  React.useEffect(() => {
    const el = barsRef.current;
    if (!el) return;
    const update = () => {
      // ~2px bar + ~2px gap ≈ 4px per bar.
      setBarCount(Math.max(10, Math.min(160, Math.floor(el.clientWidth / 4))));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Sample the live frequency frame to `barCount` bars, interpolating so dense strips read as a
  // smooth waveform rather than repeated steps.
  const bars = React.useMemo(() => {
    const out: number[] = [];
    const n = audioData.length;
    for (let i = 0; i < barCount; i++) {
      const pos = barCount <= 1 ? 0 : (i / (barCount - 1)) * (n - 1);
      const lo = Math.floor(pos);
      const hi = Math.min(n - 1, lo + 1);
      const f = pos - lo;
      out.push((audioData[lo] ?? 0) * (1 - f) + (audioData[hi] ?? 0) * f);
    }
    return out;
  }, [audioData, barCount]);

  // Clicking the toast body (not a control) returns to the voice note. The Notes widget
  // listens for this event and opens the note, which flips this pill back to its inline home.
  const jumpToNote = () => {
    if (variant === "toast" && activeVoiceNoteId && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("select-note", { detail: { id: activeVoiceNoteId } }));
    }
  };
  const swallow = (e: React.MouseEvent) => e.stopPropagation();

  return (
    <div
      className={cn(styles.pill, variant === "toast" && styles.toast)}
      role="group"
      aria-label="Voice recording"
      onClick={variant === "toast" ? jumpToNote : undefined}
    >
      <span className={cn(styles.dot, !transcribing && styles.dotPulse)} aria-hidden />
      <span className={styles.timer}>
        {transcribing ? transcribePhaseLabel(transcribePhase) : formatTime(duration)}
      </span>

      {transcribing ? (
        <span className={styles.spinner} aria-hidden />
      ) : variant === "toast" ? (
        /* Away toast: the note title on its own line above, then the waveform + a lean control
           set — Mute, View (jump to the note, where Pause/Delete live inline), Finish. */
        <>
          <span className={styles.title}>{recordingNoteTitle || "Untitled"}</span>
          <span ref={barsRef} className={styles.bars} aria-hidden>
            {bars.map((v, i) => (
              <span
                key={i}
                className={styles.bar}
                style={{ height: `${Math.max(8, (v / 255) * 100)}%` }}
              />
            ))}
          </span>
          <div className={styles.controls} onClick={swallow}>
            {/* overlay band so the tooltips clear the toast (which sits above the ground). */}
            <Button
              size="icon"
              onClick={toggleMute}
              tooltipLabel={isMuted ? "Unmute" : "Mute"}
              tooltipBand="overlay"
            >
              <MicIcon size={16} />
            </Button>
            <Button
              size="icon"
              onClick={jumpToNote}
              tooltipLabel="Open note"
              tooltipBand="overlay"
            >
              <ArrowUpRightIcon size={16} />
            </Button>
            <Button
              size="icon"
              variant="success"
              onClick={finish}
              tooltipLabel="Finish & transcribe"
              tooltipBand="overlay"
            >
              <CheckIcon size={16} />
            </Button>
          </div>
        </>
      ) : (
        /* In-editor pill: live waveform + Mute, Pause, a drop-down actions menu (Delete),
           Finish. */
        <>
          <span ref={barsRef} className={styles.bars} aria-hidden>
            {bars.map((v, i) => (
              <span
                key={i}
                className={styles.bar}
                style={{ height: `${Math.max(8, (v / 255) * 100)}%` }}
              />
            ))}
          </span>

          <div className={styles.controls} onClick={swallow}>
            <Button size="icon" onClick={toggleMute} tooltipLabel={isMuted ? "Unmute" : "Mute"}>
              <MicIcon size={16} />
            </Button>
            <Button
              size="icon"
              onClick={paused ? resume : pause}
              tooltipLabel={paused ? "Resume" : "Pause"}
            >
              {paused ? <span className={styles.resumeDot} /> : <PauseIcon size={14} />}
            </Button>
            <SimpleDropdown
              align="right"
              direction="down"
              trigger={(open: boolean) => (
                <Button size="icon" tooltipLabel={open ? undefined : "More actions"}>
                  <span className={styles.dots}>⋮</span>
                </Button>
              )}
            >
              <SimpleDropdownItem variant="danger" onClick={discard}>
                <TrashIcon size={16} />
                Delete recording
              </SimpleDropdownItem>
            </SimpleDropdown>

            <Button
              size="icon"
              variant="success"
              onClick={finish}
              tooltipLabel="Finish & transcribe"
            >
              <CheckIcon size={16} />
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
