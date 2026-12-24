"use client";

/**
 * VoiceRecordingProvider — owns the single voice-recording session (the engine), decoupled
 * from note data. The Notes widget owns note create/open/content and provides a "sink" that
 * receives the transcript (or an error record) to prepend into the active voice note.
 *
 * One session at a time. Its UI lives in two homes, chosen by whether the active voice note
 * is the note currently open in the editor:
 *   - open  → the Notes widget renders the pill as the first block in that note's editor.
 *   - away  → this provider renders the pill as a persistent toast (bottom-right).
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useAudioRecorder, type RecordingState } from "@/hooks/use-audio-recorder";
import {
  getTranscriptionConfig,
  setTranscriptionConfig,
  isValidGeminiKey,
  type TranscriptionEngine,
} from "@/lib/transcription-config";
import { TranscriptionChoice } from "@/components/widgets/transcription-choice";
import { runTranscription } from "@/lib/transcription/run";
import { apiFetch } from "@/lib/api-fetch";
import * as voiceRecovery from "@/lib/voice-recovery";
import { toast as sonnerToast } from "sonner";
import recorderStyles from "@/components/widgets/recorder-widget.module.css";
import pillStyles from "@/components/widgets/recording-pill.module.css";
import { RecordingPill } from "@/components/widgets/recording-pill";

function classifyError(msg: string): VoiceErrorReason {
  const lower = msg.toLowerCase();
  // Mic permission is a local failure — check it before the network heuristics.
  if (lower.includes("denied")) return "permission_denied";
  const looksOffline =
    (typeof navigator !== "undefined" && navigator.onLine === false) ||
    lower.includes("offline") ||
    lower.includes("failed to fetch") ||
    lower.includes("network") ||
    lower.includes("load failed");
  if (looksOffline) return "offline";
  if (lower.includes("credit") || lower.includes("quota") || lower.includes("limit")) return "out_of_credits";
  return "transcription_failed";
}

export type VoiceErrorReason =
  | "permission_denied"
  | "out_of_credits"
  | "transcription_failed"
  | "offline";

export type VoiceOutcome =
  // `at` inserts the transcript at a character index (where the note was started);
  // `append` adds it below existing content; neither prepends to the top.
  | { kind: "text"; text: string; append?: boolean; at?: number }
  | { kind: "error"; reason: VoiceErrorReason; message: string }
  | { kind: "discard" };

/** Called with the active voice note's id and what became of its recording. */
export type VoiceSink = (noteId: string, outcome: VoiceOutcome) => void;

/**
 * Live stage of post-recording processing, surfaced in the in-note status card and the
 * floating status toast. On-device engines download a model once before transcribing; cloud
 * (Gemini) skips straight to transcribing. The two "complete" beats flash briefly.
 */
export type TranscribePhase =
  | { kind: "downloading"; percent: number }
  | { kind: "download-complete" }
  | { kind: "transcribing" };

/** The user-facing label for a processing phase (null → session not transcribing). */
export function transcribePhaseLabel(phase: TranscribePhase | null): string {
  switch (phase?.kind) {
    case "downloading":
      return `Downloading model… ${phase.percent}%`;
    case "download-complete":
      return "Download complete";
    default:
      return "Transcribing…";
  }
}

/** A voice recording running in ANOTHER tab of this origin, mirrored for awareness. */
export interface RemoteRecording {
  noteId: string;
  title: string | null;
  /** Elapsed seconds, kept live via the cross-tab channel. */
  duration: number;
  paused: boolean;
}

export interface VoiceRecordingValue {
  /** Raw engine state. */
  status: RecordingState;
  /** A session (recording / paused / processing-transcribing) is underway. */
  isActive: boolean;
  /** Live processing stage while status is "processing" (download → transcribe); else null. */
  transcribePhase: TranscribePhase | null;
  /** The note this session records into (null when idle). */
  activeVoiceNoteId: string | null;
  duration: number;
  audioData: Uint8Array;
  isMuted: boolean;
  /** The note currently open in the editor — published by the Notes widget. */
  openNoteId: string | null;
  setOpenNoteId: (id: string | null) => void;
  /** Title of the note being recorded — published by the Notes widget, shown in the away toast. */
  recordingNoteTitle: string | null;
  setRecordingNoteTitle: (title: string | null) => void;
  /** The Notes widget registers where transcripts/errors should land. */
  registerSink: (fn: VoiceSink) => void;
  /** Begin recording into an already-created note; `atIndex` is where the transcript lands. */
  start: (noteId: string, opts?: { atIndex?: number }) => Promise<void>;
  /** Stop + transcribe (the green ✓). */
  finish: () => void;
  pause: () => void;
  resume: () => void;
  toggleMute: () => void;
  /** Throw the recording away (🗑). */
  discard: () => void;

  // ── Recovery of an interrupted recording ─────────────────────────────────
  /** A recovered, unfinished recording awaiting a decision (null when none). */
  recovery: { noteId: string } | null;
  /** A playable URL for the recovered audio, for the in-note player (null when none). */
  recoveryAudioUrl: string | null;
  /** Open the recovered note and show the partial recording in context. */
  viewRecovery: () => void;
  /** Transcribe the recovered audio into its note. */
  recoverNow: () => void;
  /** Discard the recovered audio for good. */
  discardRecovery: () => void;
  /** Transcribe the recovered part, then continue recording into the same note. */
  continueRecovery: () => void;

  // ── Cross-tab awareness ──────────────────────────────────────────────────
  /** A recording running in another tab of this origin (null when none, or when THIS tab is
   *  the one recording). Drives the sidebar row, in-note banner and toast in other tabs. */
  remoteRecording: RemoteRecording | null;
  /** Ask the recording tab to stop & transcribe (keeps the recording), unblocking here. */
  finishRemoteRecording: () => void;
  /** Discard the recording running in another tab, to unblock recording here. */
  discardRemoteRecording: () => void;
}

const VoiceRecordingContext = createContext<VoiceRecordingValue | null>(null);

export function useVoiceRecording(): VoiceRecordingValue {
  const ctx = useContext(VoiceRecordingContext);
  if (!ctx) throw new Error("useVoiceRecording must be used within VoiceRecordingProvider");
  return ctx;
}

export function VoiceRecordingProvider({ children }: { children: React.ReactNode }) {
  const activeVoiceNoteIdRef = useRef<string | null>(null);
  const [activeVoiceNoteId, setActiveVoiceNoteId] = useState<string | null>(null);
  const [openNoteId, setOpenNoteId] = useState<string | null>(null);
  // A recording running in another tab (null when idle or when THIS tab is the recorder).
  const [remoteRecording, setRemoteRecording] = useState<RemoteRecording | null>(null);
  // Mirrors `isActive` (computed below) for use inside stable cross-tab callbacks/listeners.
  const isActiveRef = useRef(false);
  const [recordingNoteTitle, setRecordingNoteTitle] = useState<string | null>(null);
  // Read synchronously in the completion callback to decide whether the finished note is on
  // screen (so the transcript is its own confirmation) or away (so a toast confirms instead).
  const openNoteIdRef = useRef<string | null>(null);
  openNoteIdRef.current = openNoteId;
  // Brief "Transcription complete" toast, shown only when the note was away at completion.
  const [completeFlash, setCompleteFlash] = useState(false);
  const sinkRef = useRef<VoiceSink | null>(null);
  const registerSink = useCallback((fn: VoiceSink) => {
    sinkRef.current = fn;
  }, []);

  // First-run transcription-engine choice (reused from the old recorder widget).
  const [pendingBlob, setPendingBlob] = useState(false);
  const [choiceOpen, setChoiceOpen] = useState(false);
  const [savedEngine, setSavedEngine] = useState<TranscriptionEngine | undefined>(undefined);
  const [hasKey, setHasKey] = useState(false);
  const transcribedBlobRef = useRef<Blob | null>(null);
  // Marks the next completed recording as a continuation of a recovered note, so its transcript
  // appends below the recovered text instead of prepending above it.
  const continuationRef = useRef(false);
  // Character index where the next recording's transcript should be inserted (where the note was
  // started from); null means fall back to the default (prepend).
  const insertAtRef = useRef<number | null>(null);

  // Live processing phase (download → transcribe), shown in the in-note card and status toast.
  const [transcribePhase, setTranscribePhase] = useState<TranscribePhase | null>(null);
  const wasDownloadingRef = useRef(false);

  // (3) Recovery of an interrupted recording, surfaced as a toast. `online` drives the
  // offline-aware message + disabled Transcribe for cloud (Gemini) transcription.
  const [recovery, setRecovery] = useState<{ noteId: string; blob: Blob } | null>(null);
  const [recovering, setRecovering] = useState(false);
  // The recovery toast auto-dismisses after a few seconds; the recovery itself stays pending, so
  // opening its note still surfaces the in-note card.
  const [toastDismissed, setToastDismissed] = useState(false);
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine);

  // A playable URL for the recovered audio, used by the in-note "partial voice note" card.
  const recoveryAudioUrl = React.useMemo(
    () => (recovery ? URL.createObjectURL(recovery.blob) : null),
    [recovery],
  );
  useEffect(() => {
    if (!recoveryAudioUrl) return;
    return () => URL.revokeObjectURL(recoveryAudioUrl);
  }, [recoveryAudioUrl]);

  // Auto-dismiss the recovery toast ~5s after it appears. The recovery stays pending (not
  // discarded) so the note remains recoverable when it's opened.
  useEffect(() => {
    if (!recovery) return;
    setToastDismissed(false);
    const t = setTimeout(() => setToastDismissed(true), 5000);
    return () => clearTimeout(t);
  }, [recovery]);

  const emit = useCallback((outcome: VoiceOutcome) => {
    const id = activeVoiceNoteIdRef.current;
    if (id && sinkRef.current) sinkRef.current(id, outcome);
  }, []);

  const clearSession = useCallback(() => {
    activeVoiceNoteIdRef.current = null;
    setActiveVoiceNoteId(null);
    transcribedBlobRef.current = null;
    continuationRef.current = false;
    insertAtRef.current = null;
    setPendingBlob(false);
    setChoiceOpen(false);
  }, []);

  const {
    state,
    duration,
    audioBlob,
    isMuted,
    audioData,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    toggleMute,
    transcribeAudio,
    reset,
    discardRecording,
    localProgress,
  } = useAudioRecorder({
    onChunk: (chunk) => {
      void voiceRecovery.appendChunk(chunk);
    },
    onTranscriptionComplete: (text) => {
      // If the note isn't the one on screen, the user won't see the transcript land — flash a
      // "Transcription complete" toast. When it's on screen, the text appearing is confirmation.
      const away = activeVoiceNoteIdRef.current !== openNoteIdRef.current;
      emit({
        kind: "text",
        text,
        append: continuationRef.current,
        at: insertAtRef.current ?? undefined,
      });
      void voiceRecovery.endSession();
      clearSession();
      reset();
      if (away) {
        setCompleteFlash(true);
        window.setTimeout(() => setCompleteFlash(false), 1600);
      }
    },
    onError: (msg) => {
      const reason = classifyError(msg);
      if (reason === "offline") {
        // Don't write a "failed" record or drop the audio — keep it and surface the saved
        // recording so the user can transcribe once they're back online.
        void voiceRecovery.getPendingSession().then((p) => {
          if (p) setRecovery(p);
        });
        clearSession();
        reset();
        return;
      }
      emit({ kind: "error", reason, message: msg });
      void voiceRecovery.endSession();
      clearSession();
      reset();
    },
  });

  // Remember the engine so the choice card never reappears after the first pick.
  useEffect(() => {
    let cancelled = false;
    getTranscriptionConfig()
      .then((cfg) => {
        if (cancelled) return;
        setSavedEngine(cfg.engine);
        setHasKey(isValidGeminiKey(cfg.geminiKey));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const startWithEngine = useCallback(
    (engine: TranscriptionEngine) => {
      setChoiceOpen(false);
      setPendingBlob(false);
      setSavedEngine(engine);
      transcribeAudio(engine);
    },
    [transcribeAudio],
  );

  // When recording stops (state → processing) and the blob is ready: resolve the engine
  // (first run shows the choice card) then transcribe. The note already exists, so there's
  // nothing to create here — only transcribe-and-hand-back.
  useEffect(() => {
    if (state === "processing" && audioBlob && audioBlob !== transcribedBlobRef.current) {
      transcribedBlobRef.current = audioBlob;
      (async () => {
        let cfg: Awaited<ReturnType<typeof getTranscriptionConfig>> = {};
        try {
          cfg = await getTranscriptionConfig();
        } catch {
          /* fall through to the first-run choice */
        }
        setSavedEngine(cfg.engine);
        setHasKey(isValidGeminiKey(cfg.geminiKey));
        if (!cfg.engine) {
          setPendingBlob(true);
          setChoiceOpen(true);
          return;
        }
        startWithEngine(cfg.engine);
      })();
    }
  }, [state, audioBlob, startWithEngine]);

  // Derive the processing phase from the engine's progress events. Local engines emit
  // download ratios then a single "transcribe"; cloud emits nothing and goes straight to
  // transcribing. When a download preceded it, flash "Download complete" before "Transcribing".
  useEffect(() => {
    if (state !== "processing") {
      wasDownloadingRef.current = false;
      setTranscribePhase(null);
      return;
    }
    if (localProgress?.stage === "download") {
      wasDownloadingRef.current = true;
      setTranscribePhase({ kind: "downloading", percent: Math.round(localProgress.ratio * 100) });
      return;
    }
    if (wasDownloadingRef.current) {
      wasDownloadingRef.current = false;
      setTranscribePhase({ kind: "download-complete" });
      const t = setTimeout(() => setTranscribePhase({ kind: "transcribing" }), 900);
      return () => clearTimeout(t);
    }
    setTranscribePhase({ kind: "transcribing" });
  }, [state, localProgress]);

  const handleChoose = useCallback(
    async (engine: TranscriptionEngine, geminiKey?: string) => {
      let prevKey: string | undefined;
      try {
        prevKey = (await getTranscriptionConfig()).geminiKey;
      } catch {
        prevKey = undefined;
      }
      const key = geminiKey ?? prevKey;
      try {
        await setTranscriptionConfig({ engine, geminiKey: key });
      } catch {
        return; // keep the card open
      }
      setHasKey(isValidGeminiKey(key));
      if (pendingBlob) startWithEngine(engine);
      else {
        setSavedEngine(engine);
        setChoiceOpen(false);
      }
    },
    [pendingBlob, startWithEngine],
  );

  const start = useCallback(
    async (noteId: string, opts?: { atIndex?: number }) => {
      // Block a second recording while one is already active — in another tab of this origin
      // (same-origin lock), or in a different origin/device (shared server flag). The mic button
      // is also disabled in that state; this is the safety net for other entry points.
      const liveLocal = await voiceRecovery.isRecordingLive();
      let serverRow: { noteId?: string; title?: string | null; duration?: number; paused?: boolean } | null = null;
      if (!liveLocal) {
        try {
          serverRow = (
            await fetch("/api/voice-sessions", { credentials: "include" }).then((r) => r.json())
          )?.data;
        } catch {
          serverRow = null;
        }
      }
      if (liveLocal || serverRow?.noteId) {
        if (liveLocal) {
          const meta = await voiceRecovery.getSessionMeta();
          if (meta) {
            remoteSourceRef.current = "broadcast";
            setRemoteRecording((prev) =>
              prev ?? {
                noteId: meta.noteId,
                title: null,
                duration: Math.max(0, Math.floor((Date.now() - meta.startedAt) / 1000)),
                paused: false,
              },
            );
          }
        } else if (serverRow?.noteId) {
          remoteSourceRef.current = "server";
          setRemoteRecording({
            noteId: serverRow.noteId,
            title: serverRow.title ?? null,
            duration: typeof serverRow.duration === "number" ? serverRow.duration : 0,
            paused: !!serverRow.paused,
          });
        }
        sonnerToast("Already recording elsewhere", {
          description: "Finish or discard that recording before starting a new one.",
        });
        return;
      }
      activeVoiceNoteIdRef.current = noteId;
      setActiveVoiceNoteId(noteId);
      transcribedBlobRef.current = null;
      insertAtRef.current = opts?.atIndex ?? null;
      const mimeType =
        typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "audio/mp4";
      void voiceRecovery.beginSession(noteId, mimeType);
      // On permission denial, the hook sets state 'permission-denied' and calls onError,
      // which emits a permission_denied record into the note.
      await startRecording();
    },
    [startRecording],
  );

  const finish = useCallback(() => {
    stopRecording();
  }, [stopRecording]);

  const discard = useCallback(() => {
    emit({ kind: "discard" });
    void voiceRecovery.endSession();
    discardRecording();
    clearSession();
  }, [emit, discardRecording, clearSession]);

  const dismissChoice = useCallback(() => {
    if (pendingBlob) {
      emit({ kind: "discard" });
      void voiceRecovery.endSession();
      discardRecording();
    }
    clearSession();
  }, [pendingBlob, emit, discardRecording, clearSession]);

  const isActive = state === "recording" || state === "paused" || state === "processing";
  isActiveRef.current = isActive;
  // Live values read inside the stable server-heartbeat interval (so it needn't re-subscribe each
  // second as the timer ticks).
  const durationRef = useRef(0);
  durationRef.current = duration;
  const pausedRef = useRef(false);
  pausedRef.current = state === "paused";
  const titleRef = useRef<string | null>(null);
  titleRef.current = recordingNoteTitle;
  // Where the current `remoteRecording` came from: 'broadcast' (same-origin, lock-backed) or
  // 'server' (any origin/device, poll-backed). Each source owns its own cleanup path.
  const remoteSourceRef = useRef<"broadcast" | "server" | null>(null);

  // ── Cross-tab awareness ────────────────────────────────────────────────────
  // (A) While THIS tab records, broadcast live state so other tabs can mirror it; announce
  //     "stopped" once when the session ends. (BroadcastChannel never echoes to the sender.)
  const wasBroadcastingRef = useRef(false);
  useEffect(() => {
    if (isActive && activeVoiceNoteId) {
      voiceRecovery.broadcastVoice({
        type: "state",
        noteId: activeVoiceNoteId,
        title: recordingNoteTitle,
        duration,
        paused: state === "paused",
      });
      wasBroadcastingRef.current = true;
    } else if (wasBroadcastingRef.current) {
      voiceRecovery.broadcastVoice({ type: "stopped" });
      wasBroadcastingRef.current = false;
      // Clear the shared server flag so other origins/devices unblock too.
      void fetch("/api/voice-sessions", { method: "DELETE", credentials: "include" }).catch(
        () => {},
      );
    }
  }, [isActive, activeVoiceNoteId, recordingNoteTitle, duration, state]);

  // (B) Receive cross-tab messages. 'state'/'stopped' mirror another tab's recording here;
  //     'discard' asks THIS tab to drop its own recording (the unblock control).
  useEffect(() => {
    return voiceRecovery.onVoiceBroadcast((msg) => {
      if (msg.type === "state") {
        remoteSourceRef.current = "broadcast";
        setRemoteRecording({
          noteId: msg.noteId,
          title: msg.title,
          duration: msg.duration,
          paused: msg.paused,
        });
      } else if (msg.type === "stopped") {
        // Single-recording-per-user model: a stop always clears the mirror, whatever its source.
        remoteSourceRef.current = null;
        setRemoteRecording(null);
      } else if (msg.type === "discard") {
        if (isActiveRef.current && activeVoiceNoteIdRef.current === msg.noteId) {
          discard();
        }
      } else if (msg.type === "finish") {
        // Another tab asked us to stop & transcribe our recording (saving it, not discarding).
        if (isActiveRef.current && activeVoiceNoteIdRef.current === msg.noteId) {
          finish();
        }
      }
    });
  }, [discard, finish]);

  // (C) On mount (and whenever this tab isn't recording), detect a recording already running in
  //     another tab via the liveness lock + stored session, so a freshly-opened tab shows it
  //     even before the next broadcast tick arrives.
  useEffect(() => {
    if (isActive) return;
    let cancelled = false;
    void (async () => {
      const live = await voiceRecovery.isRecordingLive();
      if (!live || cancelled) return;
      const meta = await voiceRecovery.getSessionMeta();
      if (!meta || cancelled) return;
      setRemoteRecording((prev) => {
        if (prev) return prev;
        remoteSourceRef.current = "broadcast";
        return {
          noteId: meta.noteId,
          title: null,
          duration: Math.max(0, Math.floor((Date.now() - meta.startedAt) / 1000)),
          paused: false,
        };
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [isActive]);

  // (D) Clear a same-origin ('broadcast') mirror if its tab goes away without a clean "stopped"
  //     (e.g. crash): the browser frees the liveness lock on close, so poll it while mirroring.
  //     A 'server'-sourced mirror is a different origin/device with no local lock — its liveness
  //     is handled by the server poll (E) instead.
  useEffect(() => {
    if (!remoteRecording || isActive || remoteSourceRef.current !== "broadcast") return;
    const iv = setInterval(() => {
      void voiceRecovery.isRecordingLive().then((live) => {
        if (!live && remoteSourceRef.current === "broadcast") {
          remoteSourceRef.current = null;
          setRemoteRecording(null);
        }
      });
    }, 3000);
    return () => clearInterval(iv);
  }, [remoteRecording, isActive]);

  // (E) Server poll — detects a recording in a DIFFERENT origin (e.g. the extension) or device,
  //     which same-origin channels can't see. Polls on mount, on focus/visibility, and on an
  //     interval (slower when idle, faster while a recording is known).
  useEffect(() => {
    if (isActive) return; // our own recording isn't "remote"
    let stopped = false;
    const poll = async () => {
      if (stopped || isActiveRef.current) return;
      try {
        const res = await fetch("/api/voice-sessions", { credentials: "include" }).then((r) =>
          r.json(),
        );
        if (stopped || isActiveRef.current) return;
        const row = res?.data;
        if (row?.noteId) {
          setRemoteRecording({
            noteId: row.noteId,
            title: row.title ?? null,
            duration: typeof row.duration === "number" ? row.duration : 0,
            paused: !!row.paused,
          });
          if (remoteSourceRef.current !== "broadcast") remoteSourceRef.current = "server";
        } else if (remoteSourceRef.current === "server") {
          remoteSourceRef.current = null;
          setRemoteRecording(null);
        }
      } catch {
        /* ignore */
      }
    };
    void poll();
    const onVisible = () => {
      if (document.visibilityState === "visible") void poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", poll);
    const iv = setInterval(poll, remoteRecording ? 4000 : 10000);
    return () => {
      stopped = true;
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", poll);
    };
  }, [isActive, !!remoteRecording]);

  // (F) While THIS tab records, heartbeat the shared server flag so other origins/devices see it
  //     and are blocked — and read back any queued command (stop & transcribe / discard).
  useEffect(() => {
    if (!isActive || !activeVoiceNoteId) return;
    let stopped = false;
    const beat = async () => {
      if (stopped) return;
      try {
        const res = await fetch("/api/voice-sessions", {
          method: "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            noteId: activeVoiceNoteIdRef.current,
            title: titleRef.current,
            duration: durationRef.current,
            paused: pausedRef.current,
          }),
        }).then((r) => r.json());
        if (stopped) return;
        const cmd = res?.data?.command;
        if (cmd === "finish") finish();
        else if (cmd === "discard") discard();
      } catch {
        /* ignore */
      }
    };
    void beat();
    const iv = setInterval(beat, 3000);
    return () => {
      stopped = true;
      clearInterval(iv);
    };
  }, [isActive, activeVoiceNoteId, finish, discard]);

  // The unblock control: tell the recording tab to discard (if alive it stops + clears), and
  // clear the stored session here too so an orphaned recording (dead tab) also unblocks.
  const discardRemoteRecording = useCallback(() => {
    const noteId = remoteRecording?.noteId;
    if (noteId) voiceRecovery.broadcastVoice({ type: "discard", noteId }); // same-origin, instant
    // Cross-origin/device: queue the command on the server flag for the recording client to pick up.
    void fetch("/api/voice-sessions", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command: "discard" }),
    }).catch(() => {});
    remoteSourceRef.current = null;
    setRemoteRecording(null);
    window.setTimeout(() => {
      void voiceRecovery.endSession();
    }, 400);
  }, [remoteRecording]);

  // Preferred unblock control: ask the recording client to STOP & TRANSCRIBE (the recording is
  // kept and saved into its note by that client, which holds the audio). Same-origin rides the
  // BroadcastChannel (instant); cross-origin/device goes through the server command flag.
  const finishRemoteRecording = useCallback(() => {
    const noteId = remoteRecording?.noteId;
    if (noteId) voiceRecovery.broadcastVoice({ type: "finish", noteId }); // same-origin, instant
    void fetch("/api/voice-sessions", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command: "finish" }),
    }).catch(() => {});
    remoteSourceRef.current = null;
    setRemoteRecording(null);
  }, [remoteRecording]);

  // (1) Warn before a refresh / close while recording — the live session can't survive it.
  useEffect(() => {
    if (!isActive) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isActive]);

  // (3) Recovery: on load, offer to transcribe a recording that an earlier refresh/crash cut off.
  // Skip it when a recording is still live (in this or another tab): that session isn't
  // interrupted, so prompting to "recover" it is misleading. A live tab holds a Web Lock that
  // the browser frees on close/crash, so only a genuinely-orphaned session is offered here.
  useEffect(() => {
    voiceRecovery
      .isRecordingLive()
      .then((live) => {
        if (live) return;
        return voiceRecovery.getPendingSession().then((p) => {
          if (p) setRecovery(p);
        });
      })
      .catch(() => {});
  }, []);

  // Track connectivity so the recovery toast can tell a cloud (Gemini) user they're offline.
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const recoverNow = useCallback(async (): Promise<boolean> => {
    if (!recovery || recovering) return false;
    const r = recovery;
    setRecovering(true);
    activeVoiceNoteIdRef.current = r.noteId;
    let cfg: Awaited<ReturnType<typeof getTranscriptionConfig>> = {};
    try {
      cfg = await getTranscriptionConfig();
    } catch {
      /* use default engine */
    }
    const engine = (cfg.engine ?? "local-en") as TranscriptionEngine;
    let failedOffline = false;
    try {
      await runTranscription({
        blob: r.blob,
        engine,
        geminiKey: cfg.geminiKey,
        fetchImpl: ((input: RequestInfo | URL, init?: RequestInit) =>
          apiFetch(String(input), init)) as typeof fetch,
        onProgress: () => {},
        onComplete: async (text) => emit({ kind: "text", text }),
        onError: (msg) => {
          const reason = classifyError(msg);
          if (reason === "offline") failedOffline = true;
          else emit({ kind: "error", reason, message: msg });
        },
      });
    } catch {
      failedOffline = true; // a thrown network error
    } finally {
      activeVoiceNoteIdRef.current = null;
      setRecovering(false);
      // Keep the saved recording (and the toast) on an offline failure so it can be retried;
      // clear it on success or any non-offline outcome.
      if (!failedOffline) {
        await voiceRecovery.endSession();
        setRecovery(null);
      }
    }
    return !failedOffline;
  }, [recovery, recovering, emit]);

  const discardRecovery = useCallback(() => {
    void voiceRecovery.endSession();
    setRecovery(null);
  }, []);

  // "View": open the recovered note. Opening it surfaces the in-note card (the toast then
  // steps aside); the recovery stays pending until the note is opened, even after the toast
  // has auto-dismissed.
  const viewRecovery = useCallback(() => {
    if (!recovery) return;
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("select-note", { detail: { id: recovery.noteId } }));
    }
  }, [recovery]);

  // "Continue recording": transcribe the recovered part first (so its text is locked in), then
  // start a fresh recording on the same note — the new transcript appends after it.
  const continueRecovery = useCallback(async () => {
    if (!recovery) return;
    const noteId = recovery.noteId;
    const ok = await recoverNow();
    if (ok) {
      // The recovered text is now in the note; mark the next recording so it appends below it.
      continuationRef.current = true;
      await start(noteId);
    }
  }, [recovery, recoverNow, start]);

  const value: VoiceRecordingValue = {
    status: state,
    isActive,
    transcribePhase,
    activeVoiceNoteId,
    duration,
    audioData,
    isMuted,
    openNoteId,
    setOpenNoteId,
    recordingNoteTitle,
    setRecordingNoteTitle,
    registerSink,
    start,
    finish,
    pause: pauseRecording,
    resume: resumeRecording,
    toggleMute,
    discard,
    recovery: recovery ? { noteId: recovery.noteId } : null,
    recoveryAudioUrl,
    viewRecovery,
    recoverNow,
    discardRecovery,
    continueRecovery,
    remoteRecording,
    finishRemoteRecording,
    discardRemoteRecording,
  };

  // Away home: a persistent toast shown whenever the session is running but its note is not
  // the note on screen.
  const away = isActive && !!activeVoiceNoteId && activeVoiceNoteId !== openNoteId;

  return (
    <VoiceRecordingContext.Provider value={value}>
      {children}
      {typeof document !== "undefined" && away
        ? createPortal(<RecordingPill variant="toast" />, document.body)
        : null}
      {/* Cross-tab awareness toast: a recording is running in another tab and its note isn't
          the one open here (when it is, the in-note banner covers it). Awareness + the one
          control we allow — discard, to unblock recording in this tab. */}
      {typeof document !== "undefined" &&
      remoteRecording &&
      !isActive &&
      remoteRecording.noteId !== openNoteId ? (
        createPortal(
          <div className={pillStyles.recoveryToast} role="status">
            <span className={pillStyles.dot} aria-hidden />
            <span className={pillStyles.recoveryText}>
              Recording in another tab · {remoteRecording.title?.trim() || "Untitled"} ·{" "}
              {`${String(Math.floor(remoteRecording.duration / 60)).padStart(2, "0")}:${String(
                Math.floor(remoteRecording.duration % 60),
              ).padStart(2, "0")}`}
            </span>
            <div className={pillStyles.recoveryActions}>
              <button
                type="button"
                className={pillStyles.recoveryGhost}
                onClick={discardRemoteRecording}
              >
                Discard
              </button>
              <button
                type="button"
                className={pillStyles.recoveryPrimary}
                onClick={finishRemoteRecording}
              >
                Stop &amp; transcribe
              </button>
            </div>
          </div>,
          document.body,
        )
      ) : null}
      {completeFlash && typeof document !== "undefined"
        ? createPortal(
            <div className={pillStyles.recoveryToast} role="status">
              <span className={pillStyles.recoveryText}>Transcription complete</span>
            </div>,
            document.body,
          )
        : null}
      {/* No overlay-click dismiss on the model-choice modal — the recording is at stake, so
          closing must go through the card's explicit "Cancel and discard". */}
      {choiceOpen && typeof document !== "undefined"
        ? createPortal(
            <div className={recorderStyles.choiceOverlay}>
              <div className={recorderStyles.choiceDialog}>
                <TranscriptionChoice
                  hasKey={hasKey}
                  savedEngine={savedEngine}
                  onChoose={handleChoose}
                  onCancel={dismissChoice}
                />
              </div>
            </div>,
            document.body,
          )
        : null}
      {recovery && !toastDismissed && recovery.noteId !== openNoteId && typeof document !== "undefined"
        ? createPortal(
            <div className={pillStyles.recoveryToast} role="status">
              {recovering ? (
                <>
                  <span className={pillStyles.spinner} aria-hidden />
                  <span className={pillStyles.recoveryText}>Transcribing recovered note…</span>
                </>
              ) : !online && savedEngine === "gemini" ? (
                // Cloud transcription needs a connection — tell them, keep the audio to retry.
                <>
                  <span className={pillStyles.recoveryText}>
                    Sorry — you&apos;re offline. Your voice note is saved; reconnect to transcribe.
                  </span>
                  <div className={pillStyles.recoveryActions}>
                    <button type="button" className={pillStyles.recoveryGhost} onClick={discardRecovery}>
                      Discard
                    </button>
                    <button type="button" className={pillStyles.recoveryPrimary} disabled>
                      Transcribe
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span className={pillStyles.recoveryText}>Recovered a voice note</span>
                  <div className={pillStyles.recoveryActions}>
                    {/* A single "View" — the recording is surfaced in its note, where Transcribe /
                        Continue / Discard live. */}
                    <button type="button" className={pillStyles.recoveryPrimary} onClick={viewRecovery}>
                      View
                    </button>
                  </div>
                </>
              )}
            </div>,
            document.body,
          )
        : null}
    </VoiceRecordingContext.Provider>
  );
}
