"use client";

import React, {
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
  useLayoutEffect,
} from "react";
// import { Input } from "@/components/ui/input";

import { AddButton, Button } from "@cleartab/ui";
import { AddIcon, MicIcon } from "@/components/icons";
import { ActionButton } from "@/components/ui/action-button";
import { MobileSheet } from "../ui/mobile-sheet";
import dynamic from "next/dynamic";
import { flushSync } from "react-dom";
import type { Note } from "@/shared/schema";
import { useNotes } from "@/hooks/use-notes";
import {
  EMPTY_QUILL_CONTENT,
  deltaToPlainText,
  isDeltaEmpty,
  stringToQuillDelta,
  type QuillDelta,
} from "@/lib/quill-utils";
import {
  useVoiceRecording,
  type VoiceOutcome,
} from "@/components/providers/voice-recording-provider";
import { VoiceMicButton } from "./recording-pill";
import { VoiceNoteBlock } from "./voice-note-block";
import type { SlashCommand } from "@/components/ui/quill-editor";
import { WidgetHeader, WidgetContainer, WidgetLoader } from "@cleartab/ui";
import { AnimatePresence } from "framer-motion";

const DynamicQuillEditor = dynamic(
  () => import("@/components/ui/quill-editor").then((mod) => mod.QuillEditor),
  {
    ssr: false,
    loading: () => null,
  },
);
import { EmptyState } from "@cleartab/ui";
// import styles from "./widget.module.css";
import notesStyles from "./notes-widget.module.css";
import { NoteListItem } from "./note-list-item";
import { cn } from "@/lib/utils";
import { SimpleDropdown, SimpleDropdownItem } from "@cleartab/ui";
import { useToast } from "@cleartab/ui";
import { toast as sonnerToast } from "sonner";
import { useChatContext } from "@/hooks/use-chat-context";
import { useIsStacked } from "@/hooks/use-stacked-layout";
import { usePreferences, PREFERENCES_QUERY_KEY, type Preferences } from "@/hooks/use-preferences";
import { apiFetch } from "@/lib/api-fetch";
import { onSync, onResync } from "@/lib/live-sync";
import { mergeNoteContent } from "@/lib/note-merge";
import {
  ackSaved,
  discardEntry,
  getSaveState,
  markFailed,
  markSaving,
  recordEdit,
  renameEntry,
  startOutbox,
} from "@/lib/save-outbox";
import { SaveIndicator, SaveStatus } from "@/components/ui/save-status";
import { useQueryClient } from "@tanstack/react-query";
import { getDemoApi } from "@/lib/demo/mode";

// "Today, 4:12 am", "Yesterday, 9:03 pm", "5 Oct, 3:10 pm" (year only when it isn't this year)
function formatNoteDate(value: Date | string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return `Today, ${time}`;
  if (date.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`;
  const day = date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() !== today.getFullYear() && { year: "numeric" }),
  });
  return `${day}, ${time}`;
}
// import { useDebounce } from "@/hooks/use-debounce";
// import { api } from "@/lib/api-client";

interface ResizablePanelsProps {
  children: [React.ReactNode, React.ReactNode];
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  collapsed?: boolean;
  onToggleCollapse: () => void;
  onWidthChange?: (width: number) => void;
  /** Narrow screens: show only the list or only the editor, full width */
  stackedView?: "list" | "editor";
  /** Account-synced width from the DB (null = not set, undefined = not loaded yet). */
  syncedWidth?: number | null;
  /** Called on drag-end with the final expanded width, to persist it to the DB. */
  onWidthCommit?: (width: number) => void;
}

// Rail width the list collapses to when `collapsed` is set (under the 100px threshold
// that switches the list to its mini chip view).
const COLLAPSED_RAIL_WIDTH = 56;

// The Minimal preset starts with the notes sidebar collapsed to its mini rail. The preset
// is a dashboard-level setting; read it from the shared store and track live changes (the
// dashboard dispatches `cleartab-preset-change` when a preset is selected).
const PRESET_LAYOUT_KEY = "cleartab-preset-layout-v4";
function presetWantsCollapsedSidebar(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(PRESET_LAYOUT_KEY) === "minimal";
  } catch {
    return false;
  }
}

// Persist the user's dragged sidebar width (per-device) so it survives reloads in both the
// web app and the extension — plain localStorage works on the chrome-extension:// origin too.
// Only an expanded width (>= 100px) is stored; the collapsed rail is driven by the preset.
const NOTES_SIDEBAR_WIDTH_KEY = "ct:notes:sidebar-width";
function readSavedSidebarWidth(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(NOTES_SIDEBAR_WIDTH_KEY);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) && n >= 100 ? n : null;
  } catch {
    return null;
  }
}
function saveSidebarWidth(width: number) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(NOTES_SIDEBAR_WIDTH_KEY, String(Math.round(width)));
  } catch {
    // private mode / quota — ignore, the width just won't persist
  }
}

function ResizablePanels({
  children,
  defaultWidth = 300,
  minWidth = 50,
  maxWidth = 500,
  collapsed = false,
  onToggleCollapse,
  onWidthChange,
  stackedView,
  syncedWidth,
  onWidthCommit,
}: ResizablePanelsProps) {
  const [currentWidth, setCurrentWidth] = useState(collapsed ? COLLAPSED_RAIL_WIDTH : defaultWidth);
  const [containerWidth, setContainerWidth] = useState(0);
  const isResizing = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const collapseTriggered = useRef(false);
  // Read the latest `collapsed` from inside the ResizeObserver, whose effect doesn't
  // re-subscribe on every prop change.
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;
  // Animate width only for collapse/expand; automatic resizes (mount, window,
  // dashboard layout) snap, or every animation frame counts as a layout shift
  const [animateWidth, setAnimateWidth] = useState(false);
  // Compare with the previous value (not "first run"): StrictMode runs effects twice
  const previousCollapsed = useRef(collapsed);
  useEffect(() => {
    if (previousCollapsed.current === collapsed) return;
    previousCollapsed.current = collapsed;
    setAnimateWidth(true);
    const timer = setTimeout(() => setAnimateWidth(false), 200);
    return () => clearTimeout(timer);
  }, [collapsed]);

  // List gets 1/3 of the widget, capped at 40% so the editor keeps 60%
  const proportionalWidthFor = useCallback(
    (width: number) => Math.max(minWidth, Math.min(width / 3, Math.min(maxWidth, width * 0.4))),
    [minWidth, maxWidth],
  );

  // Saved width is read from localStorage once, then kept in a ref so later resizes (window,
  // container) don't re-hit storage on every frame. The ref is refreshed when the user drags.
  const savedWidthRef = useRef<number | null | undefined>(undefined);
  if (savedWidthRef.current === undefined) savedWidthRef.current = readSavedSidebarWidth();
  // Latest width seen during a drag, saved on release (so we store the final size, not every frame).
  const lastDragWidth = useRef<number | null>(null);

  // Width to use when expanded: the saved width (clamped to the current container so it can't
  // overflow a smaller window) if the user set one, otherwise the proportional default.
  const expandedWidthFor = useCallback(
    (containerW: number) => {
      const saved = savedWidthRef.current;
      if (saved == null) return proportionalWidthFor(containerW);
      const maxAllowed = Math.min(maxWidth, containerW * 0.4);
      return Math.max(minWidth, Math.min(saved, maxAllowed));
    },
    [proportionalWidthFor, minWidth, maxWidth],
  );

  // Account-synced width from the DB: localStorage already restored instantly on mount (no CLS);
  // when the first fresh DB value arrives it wins (another device may have changed it). Applied
  // once — later refetches just echo our own saves, so re-applying could clobber a live edit.
  const appliedSyncedRef = useRef(false);
  useEffect(() => {
    if (appliedSyncedRef.current) return;
    if (typeof syncedWidth !== "number" || syncedWidth < 100) return;
    appliedSyncedRef.current = true;
    if (syncedWidth === savedWidthRef.current) return; // already matches local
    savedWidthRef.current = syncedWidth;
    saveSidebarWidth(syncedWidth);
    if (!collapsed && containerWidth > 0 && !isResizing.current) {
      const maxAllowed = Math.min(maxWidth, containerWidth * 0.4);
      const clamped = Math.max(minWidth, Math.min(syncedWidth, maxAllowed));
      setCurrentWidth(clamped);
      onWidthChange?.(clamped);
    }
    // onWidthChange is stable; excluded to avoid resubscribe churn
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncedWidth, collapsed, containerWidth, minWidth, maxWidth]);

  // Size the list before the first paint. Waiting for the ResizeObserver painted it at
  // the 300px default first, then shrank it: the editor slid over and the header
  // re-wrapped, which was most of the dashboard's layout shift (CLS).
  useLayoutEffect(() => {
    const width = containerRef.current?.clientWidth ?? 0;
    if (width <= 0) return;
    setContainerWidth(width);
    const next = collapsed ? COLLAPSED_RAIL_WIDTH : expandedWidthFor(width);
    setCurrentWidth(next);
    onWidthChange?.(next);
    // Mount only; the ResizeObserver below handles later size changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (collapsed) {
      // Force the list to the collapsed rail (mini chip view)
      setCurrentWidth(COLLAPSED_RAIL_WIDTH);
      onWidthChange?.(COLLAPSED_RAIL_WIDTH);
      return;
    }
    // Expanded: the saved width (clamped) if the user set one, else 1/3 of the container.
    if (containerWidth > 0) {
      const next = expandedWidthFor(containerWidth);
      setCurrentWidth(next);
      onWidthChange?.(next);
    } else {
      setCurrentWidth(defaultWidth);
      onWidthChange?.(defaultWidth);
    }
    // onWidthChange is stable (setState); excluded to avoid resubscribe churn
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapsed, defaultWidth, containerWidth, minWidth, maxWidth, expandedWidthFor]);

  // Track container width changes for proportional resizing
  useEffect(() => {
    if (!containerRef.current) return;

    // ResizeObserver callbacks run after layout but before paint. flushSync renders
    // the new width in that same frame; a normal state update painted the old
    // width first (e.g. 300px when the dashboard first became visible), then shifted.
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const newContainerWidth = entry.contentRect.width;
        flushSync(() => {
          setContainerWidth(newContainerWidth);

          // Update currentWidth proportionally if not currently resizing and not
          // held collapsed (collapsed keeps the fixed rail width)
          if (!isResizing.current && !collapsedRef.current && newContainerWidth > 0) {
            const next = expandedWidthFor(newContainerWidth);
            setCurrentWidth(next);
            onWidthChange?.(next);
          }
        });
      }
    });

    resizeObserver.observe(containerRef.current);
    return () => resizeObserver.disconnect();
  }, [expandedWidthFor, onWidthChange]);

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    isResizing.current = true;
    collapseTriggered.current = false; // Reset on new drag
    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  };

  const handleMouseUp = () => {
    isResizing.current = false;
    document.removeEventListener("mousemove", handleMouseMove);
    document.removeEventListener("mouseup", handleMouseUp);
    // Persist the final expanded width (per-device). Widths under the 100px collapse
    // threshold are the mini rail, not an expanded size, so leave the saved width intact.
    const finalWidth = lastDragWidth.current;
    lastDragWidth.current = null;
    if (!collapsed && finalWidth != null && finalWidth >= 100) {
      savedWidthRef.current = finalWidth;
      saveSidebarWidth(finalWidth);
      onWidthCommit?.(finalWidth);
    }
  };

  const handleMouseMove = (e: MouseEvent) => {
    if (!isResizing.current || !containerRef.current) return;
    let newWidth =
      e.clientX - containerRef.current.getBoundingClientRect().left;

    // Constrain to min/max width and container size (right panel gets at least 60%)
    const maxAllowedWidth = Math.min(maxWidth, containerWidth * 0.4); // Max 40% of container (so right gets 60%)
    newWidth = Math.max(minWidth, Math.min(newWidth, maxAllowedWidth));
    lastDragWidth.current = newWidth;
    setCurrentWidth(newWidth);
    onWidthChange?.(newWidth);
  };

  if (stackedView) {
    // Both stay mounted (the editor keeps autosaving); CSS shows one at a time
    return (
      <div className={notesStyles.stackedPanels} data-view={stackedView} ref={containerRef}>
        <div className={notesStyles.stackedPane}>{children[0]}</div>
        <div className={notesStyles.stackedPane}>{children[1]}</div>
      </div>
    );
  }

  return (
    <div className={notesStyles.resizablePanels} ref={containerRef}>
      <div
        // Until measured, CSS sizes the list with the same formula (no 300px first paint)
        style={containerWidth > 0 ? { width: currentWidth } : undefined}
        className={`${notesStyles.resizableLeft} ${currentWidth < 100 ? "collapsed" : ""}`}
        data-animate={animateWidth}
        data-settle
      >
        {children[0]}
      </div>
      <div
        className={notesStyles.resizableHandle}
        onMouseDown={handleMouseDown}
      />
      <div className={notesStyles.resizableRight}>{children[1]}</div>
    </div>
  );
}

// Helper for deep equality check (for content)
function _isEqual(a: any, b: any): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function normalizeNoteContent(
  content: Note["content"] | string | null | undefined,
) {
  if (!content) return EMPTY_QUILL_CONTENT;
  if (typeof content === "string") {
    try {
      return JSON.parse(content);
    } catch (error) {
      // console.error("Failed to parse            :", error);
      return EMPTY_QUILL_CONTENT;
    }
  }
  return content;
}

function createSaveSnapshot(
  note: Partial<Note> | null | undefined,
): (Partial<Note> & { content: Note["content"] }) | null {
  if (!note) return null;
  const normalizedContent = normalizeNoteContent(note.content);
  let clonedContent = normalizedContent;

  try {
    clonedContent = JSON.parse(JSON.stringify(normalizedContent));
  } catch (error) {
    console.error("Failed to clone note content for saving:", error);
  }

  return {
    ...note,
    content: clonedContent ?? EMPTY_QUILL_CONTENT,
  };
}

/** The note fields the save outbox tracks — the same shape a save sends, so a confirmed save
 *  matches its outbox entry exactly. */
function outboxPayload(note: Partial<Note> | null | undefined) {
  return {
    title: note?.title ?? "",
    content: normalizeNoteContent(note?.content) as unknown as Record<string, unknown>,
  };
}

type SavedNoteSnapshot = {
  note: Note;
  index: number;
  wasActive: boolean;
};

type PendingDeleteOperation = {
  snapshot: SavedNoteSnapshot;
  toastId: string | number;
  timeout: ReturnType<typeof setTimeout>;
};

/**
 * Wraps the note editor so it renders inline on desktop, but as a full-viewport
 * modal on mobile (via MobileSheet) instead of replacing the list or anchoring a
 * popover. Module-level (stable identity) so wrapping the editor never remounts
 * the Quill instance.
 */
function NoteEditorFrame({
  asSheet,
  isOpen,
  onClose,
  children,
}: {
  asSheet: boolean;
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  if (!asSheet) return <>{children}</>;
  // hideHeader: the note's own editor header carries the Close button (next to
  // the actions menu). onClose still drives the click-outside backdrop.
  return (
    <MobileSheet isOpen={isOpen} onClose={onClose} hideHeader className={notesStyles.noteSheet} scrimClassName={notesStyles.scrimTint}>
      {children}
    </MobileSheet>
  );
}

/** Prepend transcribed text above the note's current content (the "swap" — the pill's spot
 *  becomes the transcript), keeping anything typed during recording below it. */
function prependTranscriptDelta(current: QuillDelta | null | undefined, text: string): QuillDelta {
  const transcript = stringToQuillDelta(text);
  if (!current || isDeltaEmpty(current)) return transcript;
  return { ops: [...transcript.ops, ...current.ops] };
}

/** Append transcribed text below the note's current content — used when continuing a recovered
 *  recording, so the continued speech reads after the recovered part, in order. */
function appendTranscriptDelta(current: QuillDelta | null | undefined, text: string): QuillDelta {
  const transcript = stringToQuillDelta(text);
  if (!current || isDeltaEmpty(current)) return transcript;
  return { ops: [...current.ops, ...transcript.ops] };
}

/** Insert transcribed text at a character index — where the note's voice recording was started
 *  (the caret / "/" position). Splits the op straddling the index; past the end it appends. */
function insertTranscriptDeltaAt(
  current: QuillDelta | null | undefined,
  text: string,
  index: number,
): QuillDelta {
  const transcript = stringToQuillDelta(text).ops;
  if (!current || isDeltaEmpty(current)) return { ops: transcript };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ops = (current.ops ?? []) as any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: any[] = [];
  let remaining = Math.max(0, index);
  let inserted = false;
  for (const op of ops) {
    if (inserted) {
      out.push(op);
      continue;
    }
    const len = typeof op.insert === "string" ? op.insert.length : 1; // embeds count as 1
    if (remaining >= len) {
      out.push(op);
      remaining -= len;
      continue;
    }
    if (typeof op.insert === "string") {
      const before = op.insert.slice(0, remaining);
      const after = op.insert.slice(remaining);
      if (before) out.push({ ...op, insert: before });
      out.push(...transcript);
      if (after) out.push({ ...op, insert: after });
    } else {
      out.push(...transcript);
      out.push(op);
    }
    inserted = true;
  }
  if (!inserted) out.push(...transcript); // index at/after the end → append
  return { ops: out };
}

export function NotesWidget() {
  const {
    notes,
    createNote,
    updateNote,
    deleteNote,
    isLoadingNotes,
    loadNotes,
    updateNoteOptimistic,
    removeNoteOptimistic,
    insertNoteAtIndex,
    applyRemoteNote,
    fetchNotesSilently,
    reconcileNotes,
  } = useNotes();
  const voice = useVoiceRecording();
  const { toast } = useToast();

  // Notes sidebar width syncs to the account (DB) in addition to the device-local localStorage
  // cache. Read the DB value (only once it's genuinely fresh, not the localStorage placeholder)
  // and persist new drags back to it; ResizablePanels reconciles the two.
  const { data: preferences, isPlaceholderData: prefsArePlaceholder } = usePreferences();
  const queryClient = useQueryClient();
  const syncedSidebarWidth =
    prefsArePlaceholder || typeof preferences?.notesSidebarWidth !== "number"
      ? undefined
      : preferences.notesSidebarWidth;
  const persistSidebarWidth = useCallback(
    (width: number) => {
      // Keep the shared preferences cache in step so a refetch doesn't echo back a stale width.
      queryClient.setQueryData(PREFERENCES_QUERY_KEY, (prev: Preferences | null | undefined) => ({
        ...(prev ?? {}),
        notesSidebarWidth: width,
      }));
      apiFetch("/api/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notesSidebarWidth: width }),
      }).catch((e) => console.warn("Failed to sync notes sidebar width to DB", e));
    },
    [queryClient],
  );
  // The first draft exists from the very first paint (created synchronously here, not in
  // a post-mount effect) so it is never *inserted* into an already-rendered sidebar list.
  // That late insertion is what shifted the list — on load, and again on the first
  // keystroke once we started hiding the empty draft. Present from frame one = no shift.
  const firstDraftIdRef = useRef(`draft-${Date.now()}-init`);
  const [activeNote, setActiveNote] = useState<Partial<Note> | null>(() => ({
    id: firstDraftIdRef.current,
    title: "",
    content: EMPTY_QUILL_CONTENT,
  }));
  // The persistent compose draft shown at the top of the list, decoupled from activeNote.
  // It stays rendered (keyed by its own draft id) even while a saved note is the active
  // note, so selecting a saved note never removes it → no "select" jump. On save it is
  // cleared and the just-saved note reuses the SAME key (via _clientKey), so the row
  // morphs in place at the top — no new untitled is spawned and nothing shifts.
  const [draftNote, setDraftNote] = useState<Partial<Note> | null>(() => ({
    id: firstDraftIdRef.current,
    title: "",
    content: EMPTY_QUILL_CONTENT,
  }));
  const [displayTitle, setDisplayTitle] = useState<string>("");
  // Collapsed by default under the Minimal preset; the user can still toggle/drag it.
  const [isCollapsed, setIsCollapsed] = useState(presetWantsCollapsedSidebar);
  const [panelWidth, setPanelWidth] = useState(300);
  const [isSaving, setIsSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [deletingNoteId, setDeletingNoteId] = useState<string | null>(null);
  const [highlightedNoteId, setHighlightedNoteId] = useState<string | null>(null);
  // Rows changed in another tab / device — flashed briefly so updates don't arrive unannounced.
  const [remoteFlashIds, setRemoteFlashIds] = useState<Set<string>>(new Set());
  const flashRemote = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setRemoteFlashIds((prev) => new Set([...prev, ...ids]));
    setTimeout(() => {
      setRemoteFlashIds((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
    }, 1700);
  }, []);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Follow the dashboard preset: collapse the sidebar under Minimal, expand otherwise.
  useEffect(() => {
    const onPresetChange = (e: Event) => {
      const preset = (e as CustomEvent<{ preset?: string }>).detail?.preset;
      setIsCollapsed(preset === "minimal");
    };
    window.addEventListener("cleartab-preset-change", onPresetChange);
    return () => window.removeEventListener("cleartab-preset-change", onPresetChange);
  }, []);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const lastSavedContent = useRef<string>(JSON.stringify(EMPTY_QUILL_CONTENT));
  const lastSavedTitle = useRef<string>("");

  const activeNoteIdRef = useRef<string | null>(firstDraftIdRef.current);
  const isInitializedRef = useRef(true);
  const draftCounterRef = useRef(0);

  const triggerNoteHighlight = useCallback((noteId: string | null) => {
    if (!noteId) return;
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    setHighlightedNoteId(noteId);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedNoteId(null);
    }, 7500);
  }, []);

  // Generate unique draft ID to prevent duplicate keys
  const generateDraftId = useCallback(() => {
    draftCounterRef.current += 1;
    return `draft-${Date.now()}-${draftCounterRef.current}`;
  }, []);

  // Load notes on mount (only once)
  useEffect(() => {
    loadNotes();
  }, []); // Remove loadNotes dependency to prevent refresh loops

  // Listen for delete-all events from settings
  useEffect(() => {
    const handleDeleteAll = (event: Event) => {
      const detail = (event as CustomEvent<{ domain: 'tasks' | 'notes' | 'voice' }>).detail;
      if (detail?.domain === 'notes') {
        console.log('📣 NotesWidget: Received delete-all event, refreshing...');
        loadNotes();
      }
    };

    const handleNoteCreated = (event: Event) => {
      const detail = (
        event as CustomEvent<{ data?: { id?: string }; source?: string }>
      ).detail;
      console.log('📣 NotesWidget: Received note-created event, refreshing...');
      loadNotes();
      triggerNoteHighlight(detail?.data?.id ?? null);
    };

    window.addEventListener('data-deleted-all', handleDeleteAll as EventListener);
    window.addEventListener('note-created', handleNoteCreated as EventListener);
    return () => {
      window.removeEventListener('data-deleted-all', handleDeleteAll as EventListener);
      window.removeEventListener('note-created', handleNoteCreated as EventListener);
    };
  }, [triggerNoteHighlight]); // Empty dependencies - loadNotes is stable from useNotes hook

  // Replace the active note with a fresh blank draft if it gets deleted elsewhere.
  // The first draft is created synchronously above, so there is no "initialize on load"
  // branch here anymore.
  useEffect(() => {
    if (isLoadingNotes) return;

    // Handle case where active note was deleted
    // Only check for deletion if the active note is a saved note (not a draft)
    if (
      activeNoteIdRef.current &&
      !activeNoteIdRef.current.startsWith("draft-") &&
      !notes.some((n) => n.id === activeNoteIdRef.current)
    ) {
      // If the active saved note was deleted, create a new blank note
      const newNote = {
        id: generateDraftId(),
        title: "",
        content: EMPTY_QUILL_CONTENT,
      };
      setActiveNote(newNote);
      setDraftNote(newNote);
      setDisplayTitle("");
      activeNoteIdRef.current = newNote.id;
      lastSavedContent.current = JSON.stringify(EMPTY_QUILL_CONTENT);
      lastSavedTitle.current = "";
    }
  }, [notes, isLoadingNotes, generateDraftId]);

  // Effect to sync editor content - only trigger on note ID change, not content
  useEffect(() => {
    if (!activeNote?.content) return;

    const content = activeNote.content;
    const contentStr = JSON.stringify(content);

    // Only update if content actually changed to prevent unnecessary updates
    if (contentStr === lastSavedContent.current) return;

    lastSavedContent.current = contentStr;
    lastSavedTitle.current = activeNote.title || "";

    // Sync display title with the note title when content updates (but not while user is typing)
    if (activeNote.title !== undefined && activeNote.title !== displayTitle) {
      setDisplayTitleSafe(activeNote.title);
    }
  }, [activeNote?.id]); // Only depend on ID, not content to prevent refresh loops

  const activeNoteRef = useRef<Partial<Note> | null>(null);
  const ongoingSaveRef = useRef<Promise<void> | null>(null);
  const isUserTypingRef = useRef(false); // Prevent reloads while user is typing
  const pendingDeletesRef = useRef<Map<string, PendingDeleteOperation>>(
    new Map(),
  );
  const backgroundSaveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const draftSaveInProgressRef = useRef<string | null>(null); // Track draft ID currently being saved

  // Write-ahead: every edit lands in the save outbox (localStorage) before it's sent, so it
  // survives a failed save, being offline, or the tab closing first. Throttled; flushed
  // synchronously before a save starts and on unload.
  const failureToastShownRef = useRef(false);
  const outboxWriteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordActiveNoteEditNow = useCallback(() => {
    if (outboxWriteTimerRef.current) {
      clearTimeout(outboxWriteTimerRef.current);
      outboxWriteTimerRef.current = null;
    }
    const cur = activeNoteRef.current;
    if (!cur?.id) return;
    // An empty draft isn't a note yet (saveCurrentNote won't create it either) — nothing to keep.
    if (cur.id.startsWith("draft-")) {
      const empty =
        !(cur.title ?? "").trim() &&
        _isEqual(normalizeNoteContent(cur.content), EMPTY_QUILL_CONTENT);
      if (empty) {
        discardEntry("note", cur.id);
        return;
      }
    }
    // Nothing unsaved (it matches the last version the server confirmed): nothing to keep.
    if (
      JSON.stringify(normalizeNoteContent(cur.content)) === lastSavedContent.current &&
      (cur.title ?? "") === (lastSavedTitle.current ?? "")
    ) {
      discardEntry("note", cur.id);
      return;
    }
    let baseContent: unknown = null;
    try {
      baseContent = lastSavedContent.current ? JSON.parse(lastSavedContent.current) : null;
    } catch {}
    recordEdit("note", cur.id, outboxPayload(cur), {
      value: { title: lastSavedTitle.current ?? "", content: baseContent as Record<string, unknown> },
      updatedAt: (cur.updatedAt as unknown as string) ?? null,
    });
  }, []);
  const queueActiveNoteEdit = useCallback(() => {
    if (outboxWriteTimerRef.current) return;
    outboxWriteTimerRef.current = setTimeout(recordActiveNoteEditNow, 300);
  }, [recordActiveNoteEditNow]);

  // Protected setDisplayTitle that respects typing state. Also never overwrite the title while
  // its input is focused: a background save completing mid-edit must not replace the user's
  // in-progress title with the server's value (e.g. a new draft's default "Untitled Note").
  const setDisplayTitleSafe = useCallback((title: string) => {
    const titleFocused =
      typeof document !== "undefined" && document.activeElement === titleInputRef.current;
    if (!isUserTypingRef.current && !titleFocused) {
      setDisplayTitle(title);
    }
  }, []);

  // Keep activeNoteRef in sync with activeNote — but ONLY when switching to a different
  // note. Body edits live solely in the ref (the editor's onChange updates the ref and never
  // calls setActiveNote), so a same-note state update — e.g. a title edit calling
  // setActiveNote with the stale, empty-bodied state — must not copy that content back over
  // the ref and wipe un-stated body edits. Every setActiveNote caller already updates the ref
  // directly (or changes the id, which reseeds here), so gating on id loses nothing.
  useEffect(() => {
    if (activeNoteRef.current?.id !== activeNote?.id) {
      activeNoteRef.current = activeNote;
    }
  }, [activeNote]);

  const restoreActiveNoteState = useCallback(
    (note: Note) => {
      const normalizedContent = normalizeNoteContent(note.content);
      const normalizedNote = { ...note, content: normalizedContent };
      isUserTypingRef.current = false;
      activeNoteIdRef.current = normalizedNote.id || null;
      activeNoteRef.current = normalizedNote;
      setActiveNote(normalizedNote);
      setDisplayTitle(normalizedNote.title || "");
      lastSavedContent.current = JSON.stringify(normalizedContent);
      lastSavedTitle.current = normalizedNote.title || "";
      setIsEditing(false);
    },
    [setActiveNote],
  );

  const cancelPendingDelete = useCallback(
    (noteId: string) => {
      const pending = pendingDeletesRef.current.get(noteId);
      if (!pending) return;

      clearTimeout(pending.timeout);
      sonnerToast.dismiss(pending.toastId);
      pendingDeletesRef.current.delete(noteId);

      insertNoteAtIndex(pending.snapshot.note, pending.snapshot.index);
      if (pending.snapshot.wasActive) {
        restoreActiveNoteState(pending.snapshot.note);
      }
      setDeletingNoteId(null);
      sonnerToast.info("Deletion cancelled", { duration: 2000 });
    },
    [insertNoteAtIndex, restoreActiveNoteState],
  );

  // Unified save function
  const saveCurrentNote = useCallback(
    async (noteOverride?: Partial<Note>) => {
      const snapshot = createSaveSnapshot(
        noteOverride ?? activeNoteRef.current,
      );
      if (!snapshot) return;

      const normalizedContent = snapshot.content ?? EMPTY_QUILL_CONTENT;
      const isContentEmpty = _isEqual(normalizedContent, EMPTY_QUILL_CONTENT);
      const isTitleEmpty = !snapshot.title || snapshot.title.trim() === "";

      // If it's a new note (draft) and both title and content are empty, don't save.
      if (snapshot.id?.startsWith("draft-") && isTitleEmpty && isContentEmpty) {
        return;
      }

      const runSave = async () => {
        const isDraft = snapshot.id?.startsWith("draft-");
        const currentTitle = snapshot.title?.trim() || "Untitled Note";
        const sentPayload = outboxPayload(snapshot);
        if (activeNoteRef.current?.id === snapshot.id) recordActiveNoteEditNow();
        if (snapshot.id) markSaving("note", snapshot.id);

        try {
          if (isDraft) {
            // Check if this draft is already being saved (prevent duplicate creates)
            if (draftSaveInProgressRef.current === snapshot.id) {
              console.log("Draft save already in progress, skipping:", snapshot.id);
              return;
            }

            // Mark this draft as being saved
            draftSaveInProgressRef.current = snapshot.id;

            const savedNoteRaw = await createNote.mutate({
              title: currentTitle,
              content: normalizedContent,
              temporaryId: snapshot.id,
            });

            // Clear the draft save in progress flag
            draftSaveInProgressRef.current = null;
            ackSaved("note", snapshot.id as string, sentPayload);
            renameEntry("note", snapshot.id as string, savedNoteRaw.id);

            const parsedContent = normalizeNoteContent(savedNoteRaw.content);
            const savedNote = { ...savedNoteRaw, content: parsedContent };
            const isStillActive = activeNoteIdRef.current === snapshot.id;

            if (isStillActive) {
              // Same as the update path: keep anything typed while the create was in flight.
              const cur = activeNoteRef.current;
              const editedSince =
                !!cur &&
                (JSON.stringify(cur.content) !== JSON.stringify(snapshot.content) ||
                  (cur.title ?? "") !== (snapshot.title ?? ""));
              const next = editedSince && cur
                ? { ...savedNote, title: cur.title ?? savedNote.title, content: cur.content as QuillDelta }
                : savedNote;
              activeNoteIdRef.current = savedNote.id;
              activeNoteRef.current = next;
              setActiveNote(next);
              setDisplayTitleSafe(savedNote.title || "");
              lastSavedContent.current = JSON.stringify(parsedContent);
              lastSavedTitle.current = savedNote.title || "";
            }

            // If this was the persistent top draft, clear it. Its just-saved twin reuses
            // the same list key (_clientKey === this draft id), so the top row morphs into
            // the saved note in place — no fresh untitled is generated and nothing shifts.
            setDraftNote((prev) =>
              prev && prev.id === snapshot.id ? null : prev,
            );

            console.log("Note saved (was draft):", savedNote.id);
          } else {
            const savedNoteRaw = await updateNote.mutate({
              id: snapshot.id as string,
              title: snapshot.title,
              content: normalizedContent,
            });

            if (savedNoteRaw) {
              ackSaved("note", snapshot.id as string, sentPayload);
              const parsedContent = normalizeNoteContent(savedNoteRaw.content);
              const savedNote = { ...savedNoteRaw, content: parsedContent };
              const isStillActive = activeNoteIdRef.current === savedNote.id;

              if (isStillActive) {
                // If the user kept typing while this save was in flight, the ref holds newer
                // content than what was saved — keep it (the pending save will send it) rather
                // than rolling the note back to the snapshot.
                const cur = activeNoteRef.current;
                const editedSince =
                  !!cur &&
                  (JSON.stringify(cur.content) !== JSON.stringify(snapshot.content) ||
                    (cur.title ?? "") !== (snapshot.title ?? ""));
                const next = editedSince && cur
                  ? { ...savedNote, title: cur.title, content: cur.content }
                  : savedNote;
                setActiveNote(next);
                activeNoteRef.current = next;
                setDisplayTitleSafe(next.title || "");
                lastSavedContent.current = JSON.stringify(parsedContent);
                lastSavedTitle.current = savedNote.title || "";
              }

              console.log("Note saved (existing):", savedNote.id);
            }
          }
        } catch (error) {
          // Clear draft save in progress flag on error
          if (snapshot.id?.startsWith("draft-")) {
            draftSaveInProgressRef.current = null;
          }
          console.error("Failed to save note:", error);
          // The edit is safe in the outbox and retried automatically; the status chip shows
          // "Couldn't save · Retry" / "Offline". Only toast the first failure of a streak.
          if (snapshot.id) {
            markFailed("note", snapshot.id, error);
            // Only once it's a real error (a single blip retries silently) and we're online.
            if (
              !failureToastShownRef.current &&
              navigator.onLine &&
              getSaveState("note", snapshot.id) === "error"
            ) {
              failureToastShownRef.current = true;
              toast({
                title: "Couldn't save your note",
                description: "Your changes are kept on this device and will be retried.",
                variant: "destructive",
              });
            }
          }
          throw error;
        }
      };

      const previous = ongoingSaveRef.current ?? Promise.resolve();
      const chainedSave = previous
        .catch(() => undefined) // ensure chain continues after rejection
        .then(() => runSave());

      ongoingSaveRef.current = chainedSave.finally(() => {
        if (ongoingSaveRef.current === chainedSave) {
          ongoingSaveRef.current = null;
        }
      });

      await chainedSave;
      failureToastShownRef.current = false;
    },
    [createNote, updateNote, setActiveNote, setDisplayTitleSafe, toast, recordActiveNoteEditNow],
  );

  const handleUndoDelete = useCallback(
    (snapshot: SavedNoteSnapshot) => {
      const normalizedContent = normalizeNoteContent(snapshot.note.content);
      const restoredDraft = {
        ...snapshot.note,
        id: generateDraftId(),
        content: normalizedContent,
      };

      activeNoteIdRef.current = restoredDraft.id;
      activeNoteRef.current = restoredDraft;
      setActiveNote(restoredDraft);
      isUserTypingRef.current = false;
      setDisplayTitle(restoredDraft.title || "");
      lastSavedContent.current = JSON.stringify(normalizedContent);
      lastSavedTitle.current = restoredDraft.title || "";
      setIsEditing(false);

      if (backgroundSaveTimeoutRef.current) {
        clearTimeout(backgroundSaveTimeoutRef.current);
        backgroundSaveTimeoutRef.current = null;
      }

      saveCurrentNote(restoredDraft)
        .then(() => {
          sonnerToast.success("Note restored", { duration: 2000 });
        })
        .catch((error) => {
          console.error("Failed to restore note after undo:", error);
          sonnerToast.error("Failed to restore note", {
            description: (error as Error).message || "Please try again.",
          });
        });
    },
    [generateDraftId, saveCurrentNote],
  );

  // Background save system - completely decoupled from user input

  const scheduleBackgroundSave = useCallback(() => {
    queueActiveNoteEdit(); // write-ahead to the outbox first
    // Clear any existing timeout
    if (backgroundSaveTimeoutRef.current) {
      clearTimeout(backgroundSaveTimeoutRef.current);
      backgroundSaveTimeoutRef.current = null;
    }

    // Schedule save ~2s after the last keystroke (debounce rapid typing). Longer so the
    // post-save sidebar re-render/jump doesn't fire during short pauses while you're working.
    // Don't capture snapshot here - capture it when timeout fires to get latest content
    backgroundSaveTimeoutRef.current = setTimeout(() => {
      backgroundSaveTimeoutRef.current = null; // fired: no longer "pending" (live sync reads this)
      // Create snapshot at save time to get the latest content
      const snapshot = createSaveSnapshot(activeNoteRef.current);
      if (!snapshot) return;

      saveCurrentNote(snapshot).catch((error) => {
        console.error("Background save failed:", error);
      });
    }, 2000);
  }, [saveCurrentNote, queueActiveNoteEdit]);

  // Save note function (must be defined before debouncedSave)
  const saveNote = useCallback(
    async (noteToSave: Partial<Note>, showToast = false) => {
      // Prevent saving if already saving or if note doesn't exist
      if (isSaving || !noteToSave?.id) return;

      const isDraft = noteToSave.id?.startsWith("draft-");
      const finalNote = {
        ...noteToSave,
        title: noteToSave.title?.trim() || "Untitled Note",
      };

      setIsSaving(true);

      try {
        if (isDraft) {
          const savedNote = await createNote.mutate({
            ...finalNote,
            temporaryId: finalNote.id, // Pass the draft ID as temporaryId
          } as Omit<Note, "id" | "createdAt" | "updatedAt" | "userId"> & {
            temporaryId: string;
          });

          // Update refs without triggering re-renders to prevent refresh
          activeNoteIdRef.current = savedNote.id;
          lastSavedContent.current = JSON.stringify(savedNote.content);
          lastSavedTitle.current = savedNote.title || "";

          // Update activeNoteRef without state setter to avoid re-render
          activeNoteRef.current = {
            id: savedNote.id,
            title: savedNote.title,
            content: savedNote.content,
          };

          if (showToast) {
            toast({
              title: "Note created",
              description: "Your note has been saved successfully.",
            });
          }
        } else {
          const savedNote = await updateNote.mutate(finalNote as Note);
          // Update tracking refs
          lastSavedContent.current = JSON.stringify(savedNote.content);
          lastSavedTitle.current = savedNote.title || "";
        }
      } catch (error) {
        console.error("Failed to save note:", error);
        toast({
          title: isDraft ? "Failed to create note" : "Failed to save note",
          description: (error as Error).message || "Please try again.",
          variant: "destructive",
        });
      } finally {
        setIsSaving(false);
      }
    },
    [createNote, updateNote, toast, isSaving],
  );

  // Removed old debouncedSave - now using direct setTimeout approach in onChange handlers

  const handleTitleChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const newTitle = e.target.value;

      // Mark user as actively typing FIRST to prevent any interference
      isUserTypingRef.current = true;

      if (!activeNoteRef.current) return;

      // Controlled input: update the display value SYNCHRONOUSLY. Deferring this to
      // requestAnimationFrame let an interleaved re-render snap the field back to the stale
      // `displayTitle`, dropping characters during fast typing.
      setDisplayTitle(newTitle);

      // Update ref AND state to preserve content and keep the editor/list in sync.
      activeNoteRef.current = { ...activeNoteRef.current, title: newTitle };
      setActiveNote((prev) => (prev ? { ...prev, title: newTitle } : prev));

      // Only update list for saved notes, not drafts (to prevent input focus issues)
      if (!activeNoteRef.current.id?.startsWith("draft-")) {
        updateNoteOptimistic(activeNoteRef.current.id, { title: newTitle });
      }

      // Clear typing flag after user stops typing
      setTimeout(() => {
        isUserTypingRef.current = false;
      }, 2000);

      // Schedule background save (won't interrupt typing)
      scheduleBackgroundSave();
    },
    [scheduleBackgroundSave, updateNoteOptimistic],
  );

  const handleTitleBlur = useCallback(() => {
    // Save immediately on blur - cancel any pending background save
    if (backgroundSaveTimeoutRef.current) {
      clearTimeout(backgroundSaveTimeoutRef.current);
      backgroundSaveTimeoutRef.current = null;
    }
    saveCurrentNote().catch((error) => {
      console.error("Failed to save note on title blur:", error);
    });
  }, [saveCurrentNote]);

  const handleSelectNote = useCallback(
    (note: Note) => {
      // First, save the current note if there is one and it has changes
      const currentSnapshot =
        activeNoteRef.current && activeNoteRef.current.id !== note.id
          ? createSaveSnapshot(activeNoteRef.current)
          : null;

      if (currentSnapshot) {
        saveCurrentNote(currentSnapshot).catch((error) => {
          console.error("Failed to save current note before switching:", error);
        });
      }

      // Parse content if it's a string (from API), otherwise use as-is
      const parsedContent = normalizeNoteContent(note.content);
      const noteWithParsedContent = { ...note, content: parsedContent };

      // Update all references first
      activeNoteIdRef.current = note.id;
      activeNoteRef.current = noteWithParsedContent;
      lastSavedContent.current = JSON.stringify(parsedContent);
      lastSavedTitle.current = note.title || "";

      // Then update state to trigger re-render
      setActiveNote(noteWithParsedContent);
      setDisplayTitleSafe(note.title || "");

      console.log("Selected note:", note.id, "with content:", parsedContent);
    },
    [setDisplayTitleSafe, saveCurrentNote],
  );

  const pendingSelectNoteIdRef = useRef<string | null>(null);

  // ── Live sync with other tabs / windows / devices (lib/live-sync.ts) ──────────────────────
  // The open note has local edits that aren't saved yet (or are saving right now). Remote
  // versions never replace those — the user's in-progress text always wins.
  // Notes with a live recording (here or in another tab) are owned by the recorder.
  const recordingNoteIdsRef = useRef<(string | null | undefined)[]>([]);
  recordingNoteIdsRef.current = [
    voice.isActive ? voice.activeVoiceNoteId : null,
    voice.remoteRecording?.noteId,
  ];
  const isActiveNoteBusy = useCallback(
    () =>
      (!!activeNoteRef.current?.id &&
        recordingNoteIdsRef.current.includes(activeNoteRef.current.id)) ||
      isUserTypingRef.current ||
      !!backgroundSaveTimeoutRef.current ||
      !!ongoingSaveRef.current ||
      !!draftSaveInProgressRef.current,
    [],
  );

  // Bumped to push merged content into the editor even while it has focus (see below).
  const [externalEditorContent, setExternalEditorContent] = useState<{
    version: number;
    content: QuillDelta;
  } | null>(null);

  // Bring a newer server/other-tab version of the open note in, block by block: blocks this
  // tab hasn't changed since its last save take the remote version; blocks edited here keep
  // the local text (lib/note-merge.ts). So other tabs' edits land around whatever you're typing.
  const applyRemoteToActive = useCallback(
    (remote: Note) => {
      const cur = activeNoteRef.current;
      if (!cur || cur.id !== remote.id) return;
      // A live recording owns the note; a draft mid-create has no server version yet.
      if (recordingNoteIdsRef.current.includes(cur.id) || draftSaveInProgressRef.current) return;

      // Ignore versions that aren't newer than the one this tab already has — e.g. a refetch
      // that started before another tab's save landed must not roll that save back.
      const ts = (v: unknown) => (v ? new Date(v as string).getTime() || 0 : 0);
      if (ts(remote.updatedAt) && ts(cur.updatedAt) && ts(remote.updatedAt) <= ts(cur.updatedAt)) return;

      const remoteContent = normalizeNoteContent(remote.content);
      const remoteJson = JSON.stringify(remoteContent);
      const remoteTitle = remote.title || "";
      if (remoteJson === lastSavedContent.current && remoteTitle === lastSavedTitle.current) return;

      let base: QuillDelta = EMPTY_QUILL_CONTENT;
      try {
        base = lastSavedContent.current ? JSON.parse(lastSavedContent.current) : EMPTY_QUILL_CONTENT;
      } catch {}
      const localContent = (cur.content as QuillDelta) ?? EMPTY_QUILL_CONTENT;
      const merged = mergeNoteContent(base, localContent, remoteContent) as QuillDelta;
      const localTitle = cur.title ?? "";
      const titleEditedHere = localTitle !== lastSavedTitle.current;
      const title = titleEditedHere ? localTitle : remoteTitle;

      // The remote version is now the common ground for the next merge.
      lastSavedContent.current = remoteJson;
      lastSavedTitle.current = remoteTitle;

      const next = { ...cur, ...remote, title, content: merged };
      activeNoteRef.current = next;
      setActiveNote(next);
      setDisplayTitleSafe(title);
      setExternalEditorContent((prev) => ({ version: (prev?.version ?? 0) + 1, content: merged }));
      updateNoteOptimistic(cur.id as string, { title, content: merged });

      // Local edits survived the merge: save the combined note so the other side gets them too.
      if (JSON.stringify(merged) !== remoteJson || titleEditedHere) scheduleBackgroundSave();
      console.log("🔄 NotesWidget: merged remote update into open note", remote.id);
    },
    [setDisplayTitleSafe, updateNoteOptimistic, scheduleBackgroundSave],
  );

  // Latest values for the long-lived sync subscriptions below (subscribed once).
  const liveSyncRef = useRef({
    notes,
    applyRemoteToActive,
    handleSelectNote,
  });
  liveSyncRef.current = { notes, applyRemoteToActive, handleSelectNote };

  // A note deleted elsewhere that's open here: move to the next note (if this tab isn't mid-edit).
  const handleRemoteDelete = useCallback(
    (id: string) => {
      const wasActive = activeNoteRef.current?.id === id;
      const remaining = liveSyncRef.current.notes.filter((n) => n.id !== id);
      removeNoteOptimistic(id);
      if (wasActive && !isActiveNoteBusy()) {
        if (remaining[0]) liveSyncRef.current.handleSelectNote(remaining[0]);
      }
    },
    [removeNoteOptimistic, isActiveNoteBusy],
  );

  // (1) Same-origin tabs: instant.
  useEffect(() => {
    return onSync<Note>("notes", (msg) => {
      if (msg.op === "delete") {
        if (pendingDeletesRef.current.has(msg.id)) return;
        handleRemoteDelete(msg.id);
        return;
      }
      const remote = msg.item;
      if (!remote?.id || pendingDeletesRef.current.has(remote.id)) return;
      // The open note's row is set from the merge instead (it mirrors local edits).
      if (activeNoteRef.current?.id !== remote.id) applyRemoteNote(remote);
      else liveSyncRef.current.applyRemoteToActive(remote);
      flashRemote([remote.id]);
    });
  }, [applyRemoteNote, handleRemoteDelete, isActiveNoteBusy, flashRemote]);

  // ⌘/Ctrl+S saves the open note now (and keeps the browser's "Save page" dialog away).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "s" || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (backgroundSaveTimeoutRef.current) {
        clearTimeout(backgroundSaveTimeoutRef.current);
        backgroundSaveTimeoutRef.current = null;
      }
      if (activeNoteRef.current) {
        saveCurrentNote().catch((error) => console.error("⌘S save failed:", error));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saveCurrentNote]);

  // Save outbox: start retries, apply this tab's own retried saves (BroadcastChannel never
  // echoes to the sender), and get the latest keystrokes into the outbox before the tab goes.
  useEffect(() => {
    startOutbox();
    const onFlushed = (event: Event) => {
      const detail = (event as CustomEvent<{ kind: string; id: string; saved?: Note }>).detail;
      if (detail?.kind !== "note" || !detail.saved?.id) return;
      const saved = detail.saved;
      // The outbox created a draft that's still open here: adopt it (don't create another).
      if (detail.id.startsWith("draft-") && activeNoteRef.current?.id === detail.id) {
        const cur = activeNoteRef.current;
        const parsed = normalizeNoteContent(saved.content);
        const next = { ...saved, title: cur.title ?? saved.title, content: cur.content ?? parsed };
        activeNoteIdRef.current = saved.id;
        activeNoteRef.current = next;
        lastSavedContent.current = JSON.stringify(parsed);
        lastSavedTitle.current = saved.title || "";
        setActiveNote(next);
        setDraftNote((prev) => (prev && prev.id === detail.id ? null : prev));
        applyRemoteNote({ ...saved, _clientKey: detail.id } as Note);
        return;
      }
      if (activeNoteRef.current?.id === saved.id) liveSyncRef.current.applyRemoteToActive(saved);
      else applyRemoteNote(saved);
    };
    const onPageHide = () => recordActiveNoteEditNow();
    window.addEventListener("cleartab:outbox-flushed", onFlushed as EventListener);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onPageHide);
    return () => {
      window.removeEventListener("cleartab:outbox-flushed", onFlushed as EventListener);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onPageHide);
    };
  }, [applyRemoteNote, recordActiveNoteEditNow]);

  // (2)+(3) Becoming visible / focused, and a poll while visible: reconcile with the server.
  useEffect(() => {
    return onResync(async () => {
      const server = await fetchNotesSilently();
      if (!server) return;
      const known = new Map(
        liveSyncRef.current.notes.map((n) => [n.id, n.updatedAt ? new Date(n.updatedAt as unknown as string).getTime() : 0]),
      );
      flashRemote(
        server
          .filter((n) => {
            const was = known.get(n.id);
            const now = n.updatedAt ? new Date(n.updatedAt as unknown as string).getTime() : 0;
            return was !== undefined && now > was;
          })
          .map((n) => n.id),
      );
      const activeId = activeNoteRef.current?.id ?? null;
      const busy = isActiveNoteBusy();
      reconcileNotes(server, {
        keepLocal: (id) => id === activeId, // its row follows the merge below
        exclude: new Set(pendingDeletesRef.current.keys()),
      });
      if (activeId && !activeId.startsWith("draft-")) {
        const remote = server.find((n) => n.id === activeId);
        if (remote) liveSyncRef.current.applyRemoteToActive(remote);
        else if (!busy && !pendingDeletesRef.current.has(activeId)) handleRemoteDelete(activeId);
      }
    });
  }, [fetchNotesSilently, reconcileNotes, isActiveNoteBusy, handleRemoteDelete, flashRemote]);

  // Listen for select-note events (e.g. from recorder widget "View note" or auto-select on record stop)
  useEffect(() => {
    const handleSelectNoteEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; note?: Note }>).detail;
      if (!detail?.id) return;
      console.log('📣 NotesWidget: Received select-note event for note:', detail.id);
      triggerNoteHighlight(detail.id);
      const noteToSelect = notes.find((n) => n.id === detail.id) || detail.note;
      if (noteToSelect) {
        if (!notes.some((n) => n.id === noteToSelect.id)) {
          insertNoteAtIndex(noteToSelect as Note, 0);
        }
        handleSelectNote(noteToSelect as Note);
        setStackedView('editor');
      } else {
        pendingSelectNoteIdRef.current = detail.id;
        loadNotes();
      }
    };

    const handleNoteTranscribed = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; text?: string; content: any }>).detail;
      if (!detail?.id) return;
      console.log('📣 NotesWidget: Received note-transcribed for note:', detail.id);

      updateNoteOptimistic(detail.id, { content: detail.content });

      if (activeNoteRef.current?.id === detail.id) {
        const updated = {
          ...activeNoteRef.current,
          content: detail.content,
        };
        activeNoteRef.current = updated;
        setActiveNote(updated);
        lastSavedContent.current = JSON.stringify(detail.content);
      }
    };

    const handleNoteTranscriptionFailed = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; reason?: string; error?: string }>).detail;
      if (!detail?.id) return;
      console.log('📣 NotesWidget: Received note-transcription-failed for note:', detail.id);

      const failedContent = {
        status: detail.reason === 'out_of_credits' ? 'out_of_credits' : 'transcription_failed',
        error: detail.error,
        ops: [{ insert: '\n' }],
      };

      updateNoteOptimistic(detail.id, { content: failedContent });

      if (activeNoteRef.current?.id === detail.id) {
        const updated = {
          ...activeNoteRef.current,
          content: failedContent,
        };
        activeNoteRef.current = updated;
        setActiveNote(updated);
        lastSavedContent.current = JSON.stringify(failedContent);
      }
    };

    window.addEventListener('select-note', handleSelectNoteEvent as EventListener);
    window.addEventListener('note-transcribed', handleNoteTranscribed as EventListener);
    window.addEventListener('note-transcription-failed', handleNoteTranscriptionFailed as EventListener);
    return () => {
      window.removeEventListener('select-note', handleSelectNoteEvent as EventListener);
      window.removeEventListener('note-transcribed', handleNoteTranscribed as EventListener);
      window.removeEventListener('note-transcription-failed', handleNoteTranscriptionFailed as EventListener);
    };
  }, [notes, handleSelectNote, loadNotes, triggerNoteHighlight, insertNoteAtIndex, updateNoteOptimistic]);

  // If a note was pending selection after loading
  useEffect(() => {
    if (pendingSelectNoteIdRef.current && notes.length > 0) {
      const targetId = pendingSelectNoteIdRef.current;
      const found = notes.find((n) => n.id === targetId);
      if (found) {
        pendingSelectNoteIdRef.current = null;
        handleSelectNote(found);
        setStackedView('editor');
      }
    }
  }, [notes, handleSelectNote]);

  // Save handler is now handled by individual blur events
  const handleSaveOnBlur = useCallback(() => {
    // No-op - saving is now handled by onBlur events
  }, []);

  // Add event listeners for when user clicks outside notes widget
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const notesWidget = document.querySelector('[data-widget="notes"]');
      if (notesWidget && !notesWidget.contains(event.target as Node)) {
        handleSaveOnBlur();
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [handleSaveOnBlur]);

  // Save before tab closes to prevent data loss
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (activeNoteRef.current && isEditing) {
        // Cancel background save timeout and save immediately
        if (backgroundSaveTimeoutRef.current) {
          clearTimeout(backgroundSaveTimeoutRef.current);
          backgroundSaveTimeoutRef.current = null;
        }
        saveCurrentNote().catch((error) => {
          console.error("Failed to save note on beforeunload:", error);
        });
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isEditing, saveCurrentNote]);

  const handleCreateNew = useCallback(() => {
    // Create new draft note without state setters that cause refreshes
    const newNote = {
      id: generateDraftId(),
      title: "",
      content: EMPTY_QUILL_CONTENT,
    };

    // Update refs directly to avoid re-renders
    activeNoteIdRef.current = newNote.id;
    activeNoteRef.current = newNote;
    lastSavedContent.current = JSON.stringify(EMPTY_QUILL_CONTENT);
    lastSavedTitle.current = "";

    // Note: Editor content will be updated via the value prop in QuillEditor

    // Update display title and active note (minimal state changes)
    setDisplayTitle("");
    setActiveNote(newNote);
    // This new draft becomes the persistent top-of-list compose row.
    setDraftNote(newNote);
    setIsEditing(false); // Clear editing state for new note
  }, [generateDraftId]);

  const handleDeleteNote = useCallback(
    (noteId: string) => {
      if (pendingDeletesRef.current.has(noteId)) {
        return;
      }

      // Draft notes live only in memory – delete just discards them. Don't recreate another blank:
      // drop the compose row, and if the draft was the open note, move to an existing note (or a
      // fresh blank only when there are none).
      if (noteId.startsWith("draft-")) {
        const wasActiveDraft = activeNoteIdRef.current === noteId;
        setDraftNote((prev) => (prev && prev.id === noteId ? null : prev));
        if (wasActiveDraft) {
          const firstNote = notes[0] ?? null;
          if (firstNote) {
            activeNoteRef.current = null; // skip re-saving the draft we're discarding
            handleSelectNote(firstNote);
          } else {
            handleCreateNew();
          }
        }
        sonnerToast.info("Draft discarded", { duration: 2000 });
        return;
      }

      const noteIndex = notes.findIndex((note) => note.id === noteId);
      if (noteIndex === -1) return;

      const noteToDelete = notes[noteIndex];
      const normalizedNote: Note = {
        ...noteToDelete,
        content: normalizeNoteContent(noteToDelete.content),
      };
      const wasActive = activeNoteIdRef.current === noteId;

      removeNoteOptimistic(noteId);
      setDeletingNoteId(noteId);

      if (wasActive) {
        // Deleting the open note moves to an adjacent existing note — it must NOT spawn a fresh
        // blank note (the blank note is only for a clean first-run start, not a side effect of
        // delete). Fall back to the blank compose row only when no notes are left.
        const nextNote = notes[noteIndex + 1] ?? notes[noteIndex - 1] ?? null;
        if (nextNote) {
          activeNoteRef.current = null; // skip re-saving the note we're deleting on switch
          handleSelectNote(nextNote);
        } else {
          handleCreateNew();
        }
      }

      const snapshot: SavedNoteSnapshot = {
        note: normalizedNote,
        index: noteIndex,
        wasActive,
      };

      const toastId = sonnerToast("Deleting note...", {
        action: {
          label: "Cancel",
          onClick: () => cancelPendingDelete(noteId),
        },
        duration: Infinity,
      });

      const timeout = setTimeout(async () => {
        try {
          await deleteNote.mutate(noteId);
          pendingDeletesRef.current.delete(noteId);
          sonnerToast.dismiss(toastId);
          setDeletingNoteId(null);
          sonnerToast.success("Note deleted!", {
            action: {
              label: "Undo",
              onClick: () => handleUndoDelete(snapshot),
            },
            duration: 4000,
          });
        } catch (error) {
          console.error("Failed to delete note:", error);
          pendingDeletesRef.current.delete(noteId);
          sonnerToast.dismiss(toastId);
          insertNoteAtIndex(snapshot.note, snapshot.index);
          if (snapshot.wasActive) {
            restoreActiveNoteState(snapshot.note);
          }
          setDeletingNoteId(null);
          sonnerToast.error("Note deletion failed.", {
            action: {
              label: "Retry",
              onClick: () => handleDeleteNote(noteId),
            },
            duration: 4000,
          });
        }
      }, 1200);

      pendingDeletesRef.current.set(noteId, { snapshot, toastId, timeout });
    },
    [
      notes,
      deleteNote,
      removeNoteOptimistic,
      insertNoteAtIndex,
      restoreActiveNoteState,
      handleCreateNew,
      handleSelectNote,
      cancelPendingDelete,
      handleUndoDelete,
    ],
  );

  const { askAboutText, suggestTasks, createTasks } = useChatContext();

  // Plain text of the open note (title + body) for the AI
  const getActiveNoteText = useCallback(() => {
    const note = activeNoteRef.current ?? activeNote;
    const content = note?.content as unknown;
    const body =
      typeof content === "string"
        ? content
        : ((content as { ops?: Array<{ insert?: unknown }> })?.ops ?? [])
            .map((op) => (typeof op.insert === "string" ? op.insert : ""))
            .join("");
    return [note?.title, body.trim()].filter(Boolean).join("\n");
  }, [activeNote]);

  // Editor toolbar "+ Task": the highlighted text becomes a task
  const handleCreateTaskFromSelection = useCallback(
    async (text: string) => {
      try {
        const title = text.charAt(0).toUpperCase() + text.slice(1);
        await createTasks([{ title }]);
        if (!getDemoApi()) {
          sonnerToast.success("Added to Tasks", { description: text.slice(0, 80), duration: 2500 });
        }
      } catch (error) {
        console.error("NotesWidget: creating task from selection failed", error);
        if (!getDemoApi()) {
          sonnerToast.error("Couldn't add that task");
        }
      }
    },
    [createTasks],
  );

  const handleMakeTasksWithAi = useCallback(() => {
    const text = getActiveNoteText();
    if (!text) return;
    const title = activeNoteRef.current?.title || activeNote?.title;
    suggestTasks(text, title ? `Make tasks from “${title}”` : "Make tasks from this note");
  }, [getActiveNoteText, suggestTasks, activeNote?.title]);

  // Latest saved copy of the open note, so "Modified" reflects the last save
  const activeNoteDates = useMemo(() => {
    const saved = notes.find((n) => n.id === activeNote?.id) ?? activeNote;
    return {
      created: formatNoteDate(saved?.createdAt as Date | string | undefined),
      modified: formatNoteDate((saved?.updatedAt ?? saved?.createdAt) as Date | string | undefined),
    };
  }, [notes, activeNote]);

  // Narrow screens: list first, then a full-width editor with a back button
  const isStacked = useIsStacked();
  const [stackedView, setStackedView] = useState<"list" | "editor">("list");

  // Opening the editor adds a history entry, so the browser back button / Android back
  // gesture returns to the list instead of leaving the page. Next.js reloads on history
  // entries it doesn't recognise, so the entry keeps Next's state and adds a flag.
  const editorHistoryEntryRef = useRef(false);

  const showEditor = useCallback(() => {
    setStackedView("editor");
    if (isStacked && !editorHistoryEntryRef.current) {
      window.history.pushState({ ...window.history.state, cleartabNotesEditor: true }, "");
      editorHistoryEntryRef.current = true;
    }
  }, [isStacked]);

  // In-app back: go through history so the entry we added is used up
  const showList = useCallback(() => {
    if (editorHistoryEntryRef.current) {
      window.history.back();
    } else {
      setStackedView("list");
    }
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      if (!editorHistoryEntryRef.current) return;
      editorHistoryEntryRef.current = false;
      setStackedView("list");
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // Tapping the mobile nav dock closes the editor modal (then the dock navigates).
  useEffect(() => {
    const close = () => {
      if (isStacked && stackedView === "editor") showList();
    };
    window.addEventListener("cleartab:close-mobile-sheets", close);
    return () => window.removeEventListener("cleartab:close-mobile-sheets", close);
  }, [isStacked, stackedView, showList]);

  const openNote = useCallback(
    (note: Note) => {
      handleSelectNote(note);
      showEditor();
    },
    [handleSelectNote, showEditor],
  );

  const createAndOpenNote = useCallback(() => {
    handleCreateNew();
    showEditor();
  }, [handleCreateNew, showEditor]);

  // ── Voice recording (mic → a new note that records in-editor, follows you as a toast) ──
  const {
    setOpenNoteId: setVoiceOpenNote,
    setRecordingNoteTitle,
    registerSink: registerVoiceSink,
    start: startVoice,
    isActive: voiceActive,
    activeVoiceNoteId,
  } = voice;

  // Tell the recorder which note is on screen, so its pill knows which home to live in.
  useEffect(() => {
    setVoiceOpenNote(activeNote?.id ?? null);
  }, [activeNote?.id, setVoiceOpenNote]);

  // Publish the recording note's title for the away toast (live title if it's the open note).
  useEffect(() => {
    if (!voiceActive || !activeVoiceNoteId) {
      setRecordingNoteTitle(null);
      return;
    }
    const liveTitle = activeVoiceNoteId === activeNote?.id ? displayTitle : undefined;
    const saved = notes.find((n) => n.id === activeVoiceNoteId)?.title;
    const title = (liveTitle ?? saved ?? "").trim();
    setRecordingNoteTitle(title || "Untitled");
  }, [voiceActive, activeVoiceNoteId, activeNote?.id, displayTitle, notes, setRecordingNoteTitle]);

  // Safety net: the note being voice-recorded must always be visible in the sidebar. The
  // draft→persist→navigate handoff (and loadNotes races) can drop its row from `notes`, leaving
  // the recording toast pointing at a note the user can't find. If it's the note we still hold
  // in the ref, re-insert it; otherwise pull server truth once (which also clears stale phantoms).
  const reconciledVoiceNoteRef = useRef<string | null>(null);
  useEffect(() => {
    const vId = activeVoiceNoteId;
    if (!vId || vId.startsWith("draft-") || notes.some((n) => n.id === vId)) {
      reconciledVoiceNoteRef.current = null;
      return;
    }
    if (activeNoteRef.current?.id === vId) {
      insertNoteAtIndex(activeNoteRef.current as Note, 0);
      return;
    }
    if (reconciledVoiceNoteRef.current !== vId) {
      reconciledVoiceNoteRef.current = vId;
      loadNotes();
    }
  }, [activeVoiceNoteId, notes, insertNoteAtIndex, loadNotes]);

  // Same, for a recording running in ANOTHER tab: pull that note into this tab's list once so its
  // sidebar row (with the mirrored live timer) can show, even if it was created in the other tab.
  const reconciledRemoteNoteRef = useRef<string | null>(null);
  useEffect(() => {
    const rId = voice.remoteRecording?.noteId;
    if (!rId || notes.some((n) => n.id === rId)) {
      reconciledRemoteNoteRef.current = null;
      return;
    }
    if (reconciledRemoteNoteRef.current !== rId) {
      reconciledRemoteNoteRef.current = rId;
      loadNotes();
    }
  }, [voice.remoteRecording?.noteId, notes, loadNotes]);

  // Where a finished recording lands: the transcript prepends into its note; errors leave a
  // discoverable record; a discard deletes the note only if nothing else is in it.
  const handleVoiceOutcome = useCallback(
    (noteId: string, outcome: VoiceOutcome) => {
      const isActiveNote = activeNoteIdRef.current === noteId;
      const note = isActiveNote ? activeNoteRef.current : notes.find((n) => n.id === noteId);

      if (outcome.kind === "discard") {
        const title = (note?.title ?? "").trim();
        const body = note?.content
          ? deltaToPlainText(normalizeNoteContent(note.content)).trim()
          : "";
        // Delete only an otherwise-empty note; otherwise just drop the recording, keep the note.
        if (title.length === 0 && body.length === 0) {
          removeNoteOptimistic(noteId);
          deleteNote.mutate(noteId).catch((e) => console.error("Failed to delete voice note:", e));
          if (isActiveNote) handleCreateNew();
        }
        return;
      }

      const text =
        outcome.kind === "text"
          ? outcome.text
          : outcome.reason === "permission_denied"
            ? "⚠️ Microphone permission denied — recording not captured."
            : outcome.reason === "out_of_credits"
              ? "⚠️ Out of transcription credits — recording not transcribed."
              : "⚠️ Transcription failed — recording not transcribed.";

      const current = note?.content ? normalizeNoteContent(note.content) : EMPTY_QUILL_CONTENT;
      // Where the transcript lands: at the start position if known (cursor / "/"), else append
      // below for a continued recovery, else prepend to the top (the default).
      const insertAt = outcome.kind === "text" ? outcome.at : undefined;
      const appendBelow = outcome.kind === "text" && outcome.append === true;
      const merged =
        typeof insertAt === "number"
          ? insertTranscriptDeltaAt(current as QuillDelta, text, insertAt)
          : appendBelow
            ? appendTranscriptDelta(current as QuillDelta, text)
            : prependTranscriptDelta(current as QuillDelta, text);
      updateNoteOptimistic(noteId, { content: merged });
      updateNote
        .mutate({ id: noteId, content: merged })
        .catch((e) => console.error("Failed to save transcript:", e));
      if (isActiveNote && activeNoteRef.current) {
        const updated = { ...activeNoteRef.current, content: merged };
        activeNoteRef.current = updated;
        lastSavedContent.current = JSON.stringify(merged);
        setActiveNote((prev) => (prev && prev.id === noteId ? { ...prev, content: merged } : prev));
      }
    },
    [notes, updateNote, updateNoteOptimistic, removeNoteOptimistic, deleteNote, handleCreateNew],
  );

  useEffect(() => {
    registerVoiceSink(handleVoiceOutcome);
  }, [registerVoiceSink, handleVoiceOutcome]);

  // The first-ever transcription on this machine downloads the model (tens of MB). Surface that as
  // a toast — not inline on the note — updating the % as it climbs and dismissing when it's done.
  // After this one-time download the model is kept on disk, so it never shows again.
  const downloadToastRef = useRef<ReturnType<typeof toast> | null>(null);
  useEffect(() => {
    const phase = voice.transcribePhase;
    if (phase?.kind === "downloading") {
      const title = `Downloading transcription model… ${phase.percent}%`;
      if (downloadToastRef.current) {
        downloadToastRef.current.update({ id: downloadToastRef.current.id, title });
      } else {
        downloadToastRef.current = toast({
          title,
          description: "One-time download — kept on this device afterwards.",
        });
      }
    } else if (downloadToastRef.current) {
      downloadToastRef.current.dismiss();
      downloadToastRef.current = null;
    }
  }, [voice.transcribePhase, toast]);

  // Mic (in the editor): record into the OPEN note — no new note is spawned. A fresh draft is
  // persisted first so the transcript has a stable id to land on.
  // Last known caret index in the editor, so a voice note inserts where it was started.
  const lastCaretRef = useRef<number | null>(null);
  // Block index where the recording UI (and transcript) belongs, kept across away/back so the
  // in-flow pill reappears in the right spot when you return to the note.
  const voiceStartIndexRef = useRef<number | null>(null);
  const [voicePillIndex, setVoicePillIndex] = useState<number | null>(null);

  const handleStartVoiceNote = useCallback(async (atIndex?: number) => {
    if (voiceActive) return; // one session at a time
    // In an empty note the recording UI pins to the very top (index 0), with an empty block
    // below it — never under a stray empty line. Once the note has text, it drops in at the
    // "/" position or the live caret.
    const content = activeNoteRef.current?.content;
    const plain = content ? deltaToPlainText(normalizeNoteContent(content)) : "";
    const bodyEmpty = plain.trim() === "";
    let insertAt = bodyEmpty ? 0 : (atIndex ?? lastCaretRef.current ?? 0);
    // If the caret sits on a line-ending newline (the end of a line that still has content after
    // it), inserting the voice block there splits that newline off as a stray empty paragraph
    // below the pill. Nudge one past the newline so the block lands at the start of the next line
    // instead — no empty block. This index also drives the shared insert_index (other tabs) and
    // where the transcript lands, so all three stay consistent. A trailing newline at the very end
    // is left alone (its empty line below the pill is wanted).
    if (!bodyEmpty && plain[insertAt] === "\n" && insertAt + 1 < plain.length) {
      insertAt += 1;
    }
    voiceStartIndexRef.current = insertAt;
    let noteId = activeNoteIdRef.current;
    if (!noteId) return;
    if (noteId.startsWith("draft-")) {
      // Capture the draft id in a STABLE const. `noteId` is reassigned to the saved id below,
      // and the setDraftNote updater runs later (next render) — if it closed over `noteId` it
      // would compare against the real id, never clear the ghost, and the just-saved note
      // (whose _clientKey === this draft id) would be skipped by the list dedupe and vanish
      // from the sidebar while recording.
      const draftId = noteId;
      // Cancel the pending debounced save so the draft isn't created twice, then persist it now.
      if (backgroundSaveTimeoutRef.current) { clearTimeout(backgroundSaveTimeoutRef.current); backgroundSaveTimeoutRef.current = null; }
      try {
        const saved = await createNote.mutate({
          title: (activeNoteRef.current?.title ?? "").trim(),
          content: (activeNoteRef.current?.content as QuillDelta) ?? EMPTY_QUILL_CONTENT,
          temporaryId: draftId,
        });
        const parsed = { ...saved, content: normalizeNoteContent(saved.content) } as Note;
        activeNoteIdRef.current = saved.id;
        activeNoteRef.current = parsed;
        lastSavedContent.current = JSON.stringify(parsed.content);
        lastSavedTitle.current = parsed.title || "";
        setActiveNote(parsed);
        setDraftNote((prev) => (prev && prev.id === draftId ? null : prev));
        noteId = saved.id;
      } catch (e) {
        console.error("Failed to persist note before recording:", e);
        toast({
          title: "Couldn't start recording",
          description: "Please try again.",
          variant: "destructive",
        });
        return;
      }
    }
    await startVoice(noteId, insertAt != null ? { atIndex: insertAt } : undefined);
  }, [voiceActive, createNote, startVoice, toast]);

  // The voice-note block lives inline in the editor when this note's voice note is active — either
  // recorded in THIS tab (the live pill) or in ANOTHER tab/device (the awareness card). Same slot,
  // same shared position, so both tabs render the note identically.
  const showInEditorPill =
    voice.isActive &&
    !!voice.activeVoiceNoteId &&
    voice.activeVoiceNoteId === (activeNote?.id ?? null);
  const showRemoteBlock =
    !voice.isActive && !!voice.remoteRecording && voice.remoteRecording.noteId === activeNote?.id;
  const remoteInsertIndex = voice.remoteRecording?.insertIndex;

  // Place the in-flow placeholder at the voice note's index while it's active on this note; clear
  // it when the note isn't on screen or the session ends. For a remote recording the index comes
  // from the shared flag (clamped by the editor); fall back to the end if it's not known yet.
  useEffect(() => {
    if (showInEditorPill) setVoicePillIndex(voiceStartIndexRef.current);
    else if (showRemoteBlock) setVoicePillIndex(remoteInsertIndex ?? Number.MAX_SAFE_INTEGER);
    else setVoicePillIndex(null);
  }, [showInEditorPill, showRemoteBlock, remoteInsertIndex]);
  useEffect(() => {
    if (!voice.isActive) voiceStartIndexRef.current = null;
  }, [voice.isActive]);

  // The editor's "/" menu. Voice note is the first action; more can be added here later.
  const voiceSlashCommands = useMemo<SlashCommand[]>(
    () => [
      {
        id: "voice",
        label: "Voice note",
        hint: "Record and transcribe into this note",
        icon: <MicIcon size={18} />,
        onSelect: (index?: number) => {
          // A recording is already active in another tab/device: don't silently fail — surface
          // the same awareness as the mic button, with a shortcut to open that note.
          const remote = voice.remoteRecording;
          if (remote && !voice.isActive) {
            sonnerToast("Voice note active in another tab", {
              description: "Finish or discard that recording first.",
              action: {
                label: "View note",
                onClick: () =>
                  window.dispatchEvent(
                    new CustomEvent("select-note", { detail: { id: remote.noteId } }),
                  ),
              },
            });
            return;
          }
          void handleStartVoiceNote(index);
        },
      },
    ],
    [handleStartVoiceNote, voice.remoteRecording, voice.isActive],
  );

  // Re-open the existing persistent draft in the editor (no new draft created), used when
  // the draft row is shown but a saved note is currently the active note.
  const openDraft = useCallback(() => {
    if (!draftNote) return;
    const content = draftNote.content ?? EMPTY_QUILL_CONTENT;
    activeNoteIdRef.current = draftNote.id ?? null;
    activeNoteRef.current = draftNote;
    lastSavedContent.current = JSON.stringify(content);
    lastSavedTitle.current = draftNote.title || "";
    setActiveNote(draftNote);
    setDisplayTitle(draftNote.title || "");
    setIsEditing(false);
    showEditor();
  }, [draftNote, showEditor]);

  const handleDeleteActiveNote = useCallback(() => {
    if (activeNote?.id) {
      handleDeleteNote(activeNote.id as string);
      if (isStacked) showList();
    }
  }, [activeNote?.id, handleDeleteNote, isStacked, showList]);

  const handleToggleCollapse = useCallback(
    () => setIsCollapsed((prev) => !prev),
    [],
  );

  // Memoize computed values to prevent unnecessary re-renders
  const isNewNote = useMemo(() => {
    return activeNote?.id?.startsWith("draft-") ?? false;
  }, [activeNote?.id]);

  const selectedNoteId = useMemo(() => activeNote?.id, [activeNote?.id]);

  // Ensure only one note is selected at a time
  useEffect(() => {
    if (activeNote?.id) {
      // Clear any other selected notes
      // setSidebarNote(prev => prev && prev.id === activeNote.id ? prev : null) // Removed sidebar state
    }
  }, [activeNote?.id]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      pendingDeletesRef.current.forEach(({ timeout }) => clearTimeout(timeout));
      pendingDeletesRef.current.clear();
    };
  }, []);

  // The "⋮" actions menu (Make tasks with AI / Delete / meta). Lives in the editor
  // header on desktop and in the sheet footer on mobile (Figma), so it is defined
  // once here and placed by the layout below.
  const actionsDropdown = (
    <SimpleDropdown
      trigger={(open) => (
        <ActionButton variant="more" active={open} aria-label="More actions" />
      )}
      align={isStacked ? "left" : "right"}
      direction={isStacked ? "up" : "down"}
    >
      <SimpleDropdownItem onClick={handleMakeTasksWithAi}>
        Make tasks with AI
      </SimpleDropdownItem>
      <SimpleDropdownItem
        onClick={handleDeleteActiveNote}
        disabled={isNewNote && notes.length === 0}
        variant="danger"
      >
        Delete
      </SimpleDropdownItem>
    </SimpleDropdown>
  );

  return (
    <WidgetContainer className="notes-widget" data-widget="notes">
      <link rel="stylesheet" href="/styles/quill-custom.css" />
      <ResizablePanels
        defaultWidth={300}
        collapsed={isCollapsed}
        onToggleCollapse={handleToggleCollapse}
        onWidthChange={setPanelWidth}
        stackedView={isStacked ? "list" : undefined}
        syncedWidth={syncedSidebarWidth}
        onWidthCommit={persistSidebarWidth}
      >
        {/* Notes List */}
        <div className={notesStyles.notesListPanel}>
          <WidgetHeader title="Notes">
            <AddButton onClick={createAndOpenNote} tooltip="Add note" />
          </WidgetHeader>
          <div className={notesStyles.notesListScroll}>
            {isLoadingNotes ? (
              <WidgetLoader />
            ) : notes.length > 0 || activeNote ? (
              <div className="ListContent">
                {/* popLayout: when an item leaves (e.g. the empty draft on switching notes),
                    it pops out of flow so the rest slide up smoothly instead of snapping. */}
                <AnimatePresence mode="popLayout">
                  {/* Draft (live, from activeNote) + saved notes in ONE keyed list. The draft
                      keys on its id; its just-saved note reuses that key via _clientKey, so the
                      element is kept across the draft→saved swap — no remount, no sidebar jump. */}
                  {(() => {
                    type Row = {
                      key: string;
                      isDraft: boolean;
                      isDraftActive: boolean;
                      note: Note;
                    };
                    const rows: Row[] = [];
                    // The persistent compose draft sits at the top, keyed by its own draft
                    // id. It survives opening a saved note (no "select" jump). When it is
                    // the active note it shows live edits; otherwise it shows its stored
                    // (usually empty) content. On save it is cleared and the just-saved
                    // note — which carries this same id as its _clientKey — takes this exact
                    // slot, so the row morphs in place: no new untitled, no shift.
                    if (draftNote?.id) {
                      const isDraftActive = activeNote?.id === draftNote.id;
                      rows.push({
                        key: draftNote.id,
                        isDraft: true,
                        isDraftActive,
                        note: (isDraftActive
                          ? {
                              ...draftNote,
                              title: displayTitle, // live title
                              content:
                                activeNoteRef.current?.content ||
                                draftNote.content, // live content
                            }
                          : draftNote) as Note,
                      });
                    }
                    for (const note of notes) {
                      const ck = (note as Note & { _clientKey?: string })._clientKey;
                      // While the draft is still shown, skip its just-saved twin so the key
                      // stays unique during the one-tick draft→saved handoff.
                      if (draftNote?.id && ck === draftNote.id) continue;
                      rows.push({
                        key: ck ?? (note.id as string),
                        isDraft: false,
                        isDraftActive: false,
                        note,
                      });
                    }
                    // Safety net: React throws on duplicate keys (e.g. a _clientKey that
                    // collides with another note's id/clientKey, or a draft→saved twin the
                    // targeted skip above missed). The draft is pushed first, so keeping the
                    // first occurrence preserves the intended draft-wins-during-handoff order.
                    const seenRowKeys = new Set<string>();
                    const uniqueRows = rows.filter((r) => {
                      if (seenRowKeys.has(r.key)) return false;
                      seenRowKeys.add(r.key);
                      return true;
                    });
                    return uniqueRows.map(({ key, isDraft, isDraftActive, note }) => {
                      // Reactive to the active-note STATE (not just the ref) so selection changes —
                      // e.g. opening a note by clicking its recording toast — re-highlight the row.
                      const isActive =
                        !isDraft && (activeNote?.id ?? activeNoteIdRef.current) === note.id;
                      return (
                        <NoteListItem
                          key={key}
                          note={note}
                          suppressEntrance={isDraft}
                          reservePreview={isDraft}
                          isSelected={isDraft ? isDraftActive : isActive}
                          onClick={
                            isDraft
                              ? isDraftActive
                                ? showEditor
                                : openDraft
                              : () => openNote(note)
                          }
                          onDelete={
                            isDraft
                              ? () => handleDeleteNote(draftNote?.id as string)
                              : () => handleDeleteNote(note.id as string)
                          }
                          collapsed={!isStacked && panelWidth < 100}
                          isActiveRecording={
                            (voice.isActive && voice.activeVoiceNoteId === note.id) ||
                            (!voice.isActive && voice.remoteRecording?.noteId === note.id)
                          }
                          isRecentlyUpdated={!isDraft && highlightedNoteId === note.id}
                          remoteUpdated={!isDraft && remoteFlashIds.has(note.id)}
                          isEditing={
                            isDraft ? isDraftActive && isEditing : isActive && isEditing
                          }
                          isDeleting={deletingNoteId === note.id}
                        />
                      );
                    });
                  })()}
                </AnimatePresence>
              </div>
            ) : (
              <EmptyState
                title="No Notes"
                description="Create your first note."
              />
            )}
          </div>
        </div>
        {/* Note Editor — inline on desktop, a full-viewport modal on mobile */}
        <NoteEditorFrame
          asSheet={isStacked}
          isOpen={stackedView === "editor"}
          onClose={showList}
        >
        <div className={notesStyles.notesEditorPanel}>
          {activeNote ? (
            <div className={notesStyles.notesContentPanel}>
              {/* Header with Title and Actions - Fixed */}
              <div className={notesStyles.notesEditorHeader}>
                <div className={notesStyles.notesHeaderContent}>
                  {/* First line = heading. Enter drops into the body (Apple Notes pattern). */}
                  <div className={notesStyles.notesTitleSection}>
                    <div className={notesStyles.notesTitleContainer}>
                      <textarea
                        data-note-title
                        ref={(el) => {
                          if (el) {
                            (titleInputRef as any).current = el;
                            el.style.height = "auto";
                            el.style.height = el.scrollHeight + "px";
                          }
                        }}
                        tabIndex={3}
                        className={notesStyles.notesTitleInput}
                        placeholder="Note title"
                        rows={1}
                        wrap="soft"
                        value={displayTitle}
                        onChange={(e) => {
                          handleTitleChange(e);
                          const target = e.target as HTMLTextAreaElement;
                          target.style.height = "auto";
                          target.style.height = target.scrollHeight + "px";
                        }}
                        onKeyDown={(e) => {
                          // Return from the title drops a new empty block at the top of the body
                          // and moves the caret into it (Notion-style) — above any existing
                          // content, including the voice-note UI. Shift+Enter is left alone.
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            // Scope the lookup to this note's panel so it never grabs
                            // another widget's editor.
                            const panel = (e.currentTarget as HTMLElement).closest(
                              '[class*="notesContentPanel"]',
                            );
                            const editor = (panel ?? document).querySelector(
                              ".ql-editor",
                            ) as HTMLElement | null;
                            if (!editor) return;
                            // The editor inserts the block + focuses itself (its Quill instance
                            // lives in @cleartab/ui); defer one frame past the title's blur-save.
                            requestAnimationFrame(() => {
                              editor.dispatchEvent(new CustomEvent("notes:insert-top-block"));
                            });
                          }
                          // ArrowDown from the last line of the title moves into the body (first
                          // editable line, skipping the voice-note UI) — pure navigation.
                          if (e.key === "ArrowDown" && !e.shiftKey) {
                            const ta = e.currentTarget as HTMLTextAreaElement;
                            const caretOnLastLine =
                              ta.value.indexOf("\n", ta.selectionEnd) === -1;
                            if (!caretOnLastLine) return;
                            e.preventDefault();
                            const panel = (e.currentTarget as HTMLElement).closest(
                              '[class*="notesContentPanel"]',
                            );
                            const editor = (panel ?? document).querySelector(
                              ".ql-editor",
                            ) as HTMLElement | null;
                            editor?.dispatchEvent(new CustomEvent("notes:focus-body-start"));
                          }
                        }}
                        onBlur={handleTitleBlur}
                      />
                    </div>
                  </div>
                  {/* Desktop: the actions menu sits in the header. Mobile: just an
                      X close here — the actions menu moves to the footer (Figma). */}
                  <div tabIndex={2} className={notesStyles.notesActions}>
                    {isStacked ? (
                      <ActionButton
                        variant="close"
                        onClick={showList}
                        aria-label="Close"
                      />
                    ) : (
                      <>
                        {/* Quiet save state; hover for saved / created / modified. */}
                        {activeNote?.id && !activeNote.id.startsWith("draft-") && (
                          <SaveIndicator
                            kind="note"
                            id={activeNote.id}
                            created={activeNoteDates.created}
                            modified={activeNoteDates.modified}
                          />
                        )}
                        <VoiceMicButton onStart={handleStartVoiceNote} />
                        {actionsDropdown}
                      </>
                    )}
                  </div>
                </div>
              </div>
              {/* Save status: Saving… → Saved ✓, or Couldn't save · Retry / Offline (lib/save-outbox) */}
              <div className={notesStyles.saveStatus}>
                <SaveStatus kind="note" id={activeNote?.id} problemsOnly />
              </div>

              {/* Content Editor - Scrollable - Tab Index 2 */}
              <div
                className={cn(
                  notesStyles.notesEditorScroll,
                  "custom-scrollbar",
                )}
                onClick={() => {
                  // Focus the Quill editor when clicking anywhere in the content area
                  const editorElement = document.querySelector(
                    ".ql-editor",
                  ) as HTMLElement;
                  if (editorElement) {
                    editorElement.focus();
                  }
                }}
              >
                {/* The "active in another tab" card is no longer a top banner — it renders inline
                    in the editor (as the voice-note block) at the shared position, via VoiceNoteBlock. */}
                {voice.recovery && voice.recovery.noteId === activeNote?.id ? (
                  <div
                    className={notesStyles.inNoteTranscribingCard}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className={notesStyles.inNoteTranscribingTitle}>Recovered voice note</span>
                    <p className={notesStyles.inNoteSubtitle}>
                      We saved an unfinished recording. Transcribe it, keep recording, or discard it.
                    </p>
                    {voice.recoveryAudioUrl ? (
                      <audio
                        className={notesStyles.recoveredAudio}
                        src={voice.recoveryAudioUrl}
                        controls
                        preload="metadata"
                      />
                    ) : null}
                    <div className={notesStyles.recoveredActions}>
                      <Button size="sm" onClick={voice.recoverNow}>
                        Transcribe
                      </Button>
                      <Button size="sm" variant="ghost" onClick={voice.continueRecovery}>
                        Continue recording
                      </Button>
                      <Button size="sm" variant="ghost" onClick={voice.discardRecovery}>
                        Discard
                      </Button>
                    </div>
                  </div>
                ) : null}
                {(() => {
                  const activeContent = activeNoteRef.current?.content || activeNote?.content;
                  let contentObj = activeContent;
                  if (typeof contentObj === "string") {
                    try {
                      contentObj = JSON.parse(contentObj);
                    } catch {
                      contentObj = null;
                    }
                  }
                  const isTranscribing = (contentObj as any)?.status === "transcribing";
                  const isOutOfCredits = (contentObj as any)?.status === "out_of_credits";

                  if (isTranscribing) {
                    const engine = (contentObj as any)?.engine as string | undefined;
                    const engineCopy =
                      engine === "local-en"
                        ? "Transcription using English model on device"
                        : engine === "local-multi"
                          ? "Transcription using multilingual model on device"
                          : engine === "gemini"
                            ? "Transcription using Gemini (cloud)"
                            : "Transcription in progress";
                    // The model-download step (first time per machine) is surfaced as a toast, not
                    // here — see the downloading-toast effect. The in-note card stays focused on
                    // this note's own status.
                    const transcribeTitle = "Transcribing voice note...";
                    return (
                      <div className={notesStyles.inNoteTranscribingCard}>
                        <span className={notesStyles.inNoteTranscribingTitle}>
                          {transcribeTitle}
                        </span>
                        <div className={notesStyles.inNoteProgressTrack}>
                          <div className={notesStyles.inNoteProgressFill} />
                        </div>
                        <p className={notesStyles.inNoteSubtitle}>{engineCopy}</p>
                      </div>
                    );
                  }

                  if (isOutOfCredits) {
                    return (
                      <div className={notesStyles.outOfCreditsCard}>
                        <div className={notesStyles.outOfCreditsHeader}>
                          <div className={notesStyles.outOfCreditsTitleGroup}>
                            <span className={notesStyles.outOfCreditsIcon}>⚡</span>
                            <h4 className={notesStyles.outOfCreditsTitle}>
                              Out of transcription credits
                            </h4>
                          </div>
                        </div>
                        <p className={notesStyles.outOfCreditsDesc}>
                          You have used your transcription credits for this period. Add credits to transcribe this recording and future voice notes.
                        </p>
                        <div className={notesStyles.outOfCreditsActions}>
                          <Button
                            size="sm"
                            onClick={() => {
                              toast({
                                title: "Transcription Credits",
                                description: "ClearTab Pro voice credits coming soon! Free local transcription enabled.",
                              });
                            }}
                          >
                            Add credits
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              if (activeNote?.id) {
                                const emptyContent = EMPTY_QUILL_CONTENT;
                                updateNote.mutate({ id: activeNote.id as string, content: emptyContent });
                                const updated = { ...activeNote, content: emptyContent };
                                setActiveNote(updated);
                                activeNoteRef.current = updated;
                              }
                            }}
                          >
                            Write note manually
                          </Button>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <DynamicQuillEditor
                      tabIndex={4}
                      key="stable-notes-editor" // Keep stable to prevent focus loss
                      placeholder="Note contents"
                      value={activeNoteRef.current?.content || activeNote?.content}
                      externalContent={externalEditorContent}
                      onChange={(content) => {
                        // Just piggyback off Quill's onChange - don't interfere with editing
                        if (!activeNoteRef.current) return;

                        console.log(
                          "QuillEditor onChange called for note:",
                          activeNoteRef.current.id,
                        );

                        // Update our data silently in background - NO editor state updates
                        activeNoteRef.current = {
                          ...activeNoteRef.current,
                          content,
                        };

                        // Keep the sidebar preview live as the user types, matching the title
                        // (which optimistically updates the list on every keystroke). This only
                        // touches the list row in `notes`, not the editor; the editor's value-
                        // sync skips re-applying content while it has focus, so the caret is never
                        // disturbed. Drafts aren't in `notes` yet (they become a real note ~2s in
                        // via the background save), so this applies once saved.
                        if (!activeNoteRef.current.id?.startsWith("draft-")) {
                          updateNoteOptimistic(activeNoteRef.current.id as string, { content });
                        }

                        // Save immediately on every change (debounced internally)
                        scheduleBackgroundSave();
                      }}
                      editable={true}
                      onOpenAiChat={askAboutText}
                      onCreateTask={handleCreateTaskFromSelection}
                      slashCommands={voiceSlashCommands}
                      onCaretChange={(i) => {
                        lastCaretRef.current = i;
                      }}
                      voicePillIndex={voicePillIndex}
                      voicePill={<VoiceNoteBlock />}
                      onArrowUpAtTop={() => {
                        // ArrowUp from the top of the body moves focus up into the title.
                        const el = titleInputRef.current;
                        if (!el) return false;
                        el.focus();
                        const end = el.value.length;
                        el.setSelectionRange(end, end);
                        return true;
                      }}
                      className={notesStyles.notesEditorContainer}
                    />
                  );
                })()}
              </div>
              {/* Mobile footer: actions menu (left) + Done / Add note (right). */}
              {isStacked && (
                <div className={notesStyles.noteSheetFooter}>
                  <div className={notesStyles.noteSheetFooterLeft}>
                    {actionsDropdown}
                  </div>
                  <div className={notesStyles.noteSheetFooterRight}>
                    <Button variant="primary" onClick={showList}>
                      {isNewNote ? (
                        <>
                          <AddIcon size={18} />
                          <span>Add note</span>
                        </>
                      ) : (
                        <span>Done</span>
                      )}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className={notesStyles.notesEmptyState}>
              <p className={notesStyles.notesEmptyText}>
                Select or create a note.
              </p>
            </div>
          )}
        </div>
        </NoteEditorFrame>
      </ResizablePanels>
    </WidgetContainer>
  );
}
