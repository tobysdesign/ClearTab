"use client";

import React, { useMemo, useCallback } from "react";
import { ClientOnly } from "@cleartab/ui";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { format } from "@/lib/date-utils";
import { useVoiceRecording } from "@/components/providers/voice-recording-provider";
import styles from './note-list-item.module.css';

function formatRecTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

/** Shown in place of the date while this note is the one being recorded: a red dot + live timer.
 *  Isolated so only it re-renders each second (not the whole list row). Uses the local timer when
 *  this tab records, or the mirrored timer when the recording is running in another tab. */
function ActiveRecordingBadge() {
  const { duration, remoteRecording, isActive } = useVoiceRecording();
  const seconds = !isActive && remoteRecording ? remoteRecording.duration : duration;
  return (
    <span className={styles.itemRecording}>
      <span className={styles.recDot} aria-hidden />
      {formatRecTime(seconds)}
    </span>
  );
}


interface NoteListItemProps {
  note: {
    id: string;
    title: string;
    content: any;
    userId: string;
    createdAt: Date;
    updatedAt: Date;
  };
  isSelected: boolean;
  onClick: () => void;
  onDelete: () => void;
  collapsed?: boolean;
  isRecentlyUpdated?: boolean;
  /** Briefly flash the row: it was just changed in another tab / on another device. */
  remoteUpdated?: boolean;
  isEditing?: boolean;
  isDeleting?: boolean;
  /** Skip the mount/entrance animation (used by the live draft, which is present from
   *  the first paint and must never animate or push the list when you start typing). */
  suppressEntrance?: boolean;
  /** Render the row with the SAME fixed two-line layout (title + preview) that every
   *  saved note uses, even when the draft is still empty. The live draft uses this so its
   *  height never changes — not on the first keystroke, and not when it saves and becomes
   *  an "Untitled Note" with a preview. Without it the draft is one line (44px) and grows
   *  to two lines (59px), shifting the whole list. */
  reservePreview?: boolean;
  /** This note is the one currently being recorded — show a red dot + live timer in place
   *  of the date. */
  isActiveRecording?: boolean;
}

export const NoteListItem = React.memo(function NoteListItem({
  note,
  isSelected,
  onClick,
  onDelete,
  collapsed = false,
  isRecentlyUpdated = false,
  remoteUpdated = false,
  isEditing = false,
  isDeleting = false,
  suppressEntrance = false,
  reservePreview = false,
  isActiveRecording = false,
}: NoteListItemProps) {
  // Memoized function to get a preview from Block[] content
  const preview = useMemo(() => {
    function getContentPreview(content: any): string {
      if (!content) return "Empty note";

      try {
        // If content is a string, try to parse it
        let parsedContent;
        if (typeof content === "string") {
          parsedContent = JSON.parse(content);
        } else {
          parsedContent = content;
        }

        // Handle Quill delta format
        if (parsedContent.ops && Array.isArray(parsedContent.ops)) {
          if (parsedContent.status === "transcribing") {
            return "Transcribing voice note...";
          }
          if (parsedContent.status === "out_of_credits") {
            return "Out of transcription credits";
          }
          if (parsedContent.status === "transcription_failed") {
            return "Transcription failed";
          }
          // Preview only the FIRST non-empty text block (up to the first line break). Later
          // blocks are noise in a one/two-line preview — and while a voice note records, the
          // text around the live recording would otherwise show here and get rewritten by the
          // transcript when it lands.
          const previewText =
            parsedContent.ops
              .map((op: any) => (typeof op.insert === "string" ? op.insert : ""))
              .join("")
              .split("\n")
              .map((line: string) => line.trim())
              .find((line: string) => line !== "") ?? "";
          return previewText === ""
            ? "Empty note"
            : previewText.substring(0, 200) +
                (previewText.length > 200 ? "…" : "");
        }


        return "Empty note";
      } catch (error) {
        console.error("Error generating preview:", error);
        return "Error generating preview";
      }
    }

    return getContentPreview(note.content);
  }, [note.content]);

  const createdLabel = useMemo(
    () => format(note.createdAt, "d/M"),
    [note.createdAt],
  );

  // Memoized function to get initials
  const initials = useMemo(() => {
    function getInitials(title: string) {
      const words = title.split(" ").filter((w) => w.length > 0);
      if (words.length > 1) {
        return (words[0][0] + words[1][0]).toUpperCase();
      } else if (words.length === 1) {
        return words[0][0].toUpperCase();
      }
      return "N"; // Default for empty title
    }

    return getInitials(note.title || "Untitled Note");
  }, [note.title]);

  // Memoized check if title is empty or just "Untitled note"
  const isPlaceholderTitle = useMemo(() => {
    return (
      !note.title ||
      note.title === "Untitled note" ||
      note.title === "Untitled Note"
    );
  }, [note.title]);

  // Determine what to show in the list - title or content
  const displayText = useMemo(() => {
    if (note.title && note.title.trim() !== "") {
      return note.title;
    }
    // A draft (reservePreview) keeps a fixed two-line layout, so its title line always
    // falls back to the placeholder — the content lives on the reserved preview line
    // below, never promoted up into the title (which would collapse it to one line).
    if (!reservePreview && preview && preview !== "Empty note") {
      return preview;
    }
    // Otherwise show placeholder
    return "Untitled note";
  }, [note.title, preview, reservePreview]);

  const shouldShowAsPlaceholder = useMemo(() => {
    return displayText === "Untitled note";
  }, [displayText]);

  // Memoized event handlers to prevent re-creation on every render
  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      // Prevent clicks while deleting
      if (isDeleting) return;
      e.stopPropagation();
      onClick();
    },
    [onClick, isDeleting],
  );

  const handleDelete = useCallback(
    (e: React.MouseEvent) => {
      // Prevent double delete
      if (isDeleting) return;
      e.stopPropagation();
      onDelete();
    },
    [onDelete, isDeleting],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        onClick();
      }
    },
    [onClick],
  );

  if (collapsed) {
    return (
      <ClientOnly>
        <motion.div
          layout
          initial={suppressEntrance ? false : { scale: 0.8, opacity: 0 }}
          animate={{
            scale: 1,
            opacity: 1,
            y: isRecentlyUpdated ? [0, -20, 0] : 0,
          }}
          exit={{ scale: 0.8, opacity: 0 }}
          transition={{
            type: "spring",
            stiffness: 500,
            damping: 30,
            duration: isRecentlyUpdated ? 0.5 : 0.3,
            // The y "bounce" is a 3-keyframe array, which a spring can't animate
            // (motion supports only 2 keyframes for spring) — tween it instead.
            ...(isRecentlyUpdated
              ? { y: { type: "tween", duration: 0.5, ease: "easeOut" } }
              : {}),
          }}
          className={cn(
            styles.collapsedItem,
            isSelected
              ? styles.collapsedItemSelected
              : styles.collapsedItemDefault,
            isRecentlyUpdated && "animate-promote",
            isDeleting && styles.itemDeleting,
          )}
          onClick={handleClick}
          onKeyDown={handleKeyDown}
          tabIndex={0}
          title={displayText}
        >
          {isDeleting ? (
            <span className={styles.deletingSpinner}>×</span>
          ) : (
            <>
              <span className={styles.collapsedInitials}>{initials}</span>
              <span className={styles.collapsedTitle}>{displayText}</span>
            </>
          )}
        </motion.div>
      </ClientOnly>
    );
  }

  return (
    <ClientOnly>
      <motion.div
        layout
        initial={suppressEntrance ? false : { y: 20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: -20, opacity: 0 }}
        whileHover={{ x: 2 }}
        transition={{ duration: 0.2, ease: "easeOut" }}
        className={cn(
          "widget-list-item widget-list-item--notes",
          styles.expandedItem,
          isSelected && "widget-list-item--active",
          isRecentlyUpdated && styles.itemHighlighted,
          remoteUpdated && styles.remoteFlash,
          isDeleting && styles.itemDeleting,
        )}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        tabIndex={0}
      >
        {isDeleting && (
          <div className={styles.deletingOverlay}>
            <div className={styles.deletingMessage}>
              <span className={styles.deletingSpinner}>×</span>
              Saying goodbye...
            </div>
          </div>
        )}
        <div className={styles.itemHeader}>
          <div className={styles.itemContent}>
            <div
              className={cn(
                styles.itemTitle,
                shouldShowAsPlaceholder
                  ? styles.titlePlaceholder
                  : note.title && note.title.trim() !== ""
                    ? styles.titleActive // Title styles
                    : styles.titleContent, // Content as title styles
              )}
            >
              {displayText}
            </div>
            {isEditing && !isDeleting && (
              <div className={styles.editingIndicator}>
                <div className={styles.editingDot} />
              </div>
            )}
          </div>
          {isActiveRecording ? (
            <ActiveRecordingBadge />
          ) : createdLabel ? (
            <span className={styles.itemDate}>{createdLabel}</span>
          ) : null}
        </div>
        {/* Show the preview line when the note has a title, OR always for a draft
            (reservePreview) so its row stays a constant two-line height. An empty draft
            renders a blank reserved line rather than the "Empty note" placeholder text. */}
        {(reservePreview || (note.title && note.title.trim() !== "")) && (
          <div className={styles.itemPreview}>
            {reservePreview && (!preview || preview === "Empty note")
              ? " "
              : preview}
          </div>
        )}
      </motion.div>
    </ClientOnly>
  );
});
