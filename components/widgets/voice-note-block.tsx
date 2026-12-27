"use client";

/**
 * The single voice-note block, rendered INLINE in the note editor (via the editor's pill slot) at
 * the voice note's shared position. It shows whichever STATE the voice note is in:
 *   - recording in THIS tab → the live recording pill + controls;
 *   - active in ANOTHER tab/origin/device → the "voice note active in another tab" card.
 * Because it's one component at one shared position, both tabs lay the note out identically.
 */

import React from "react";
import { useVoiceRecording } from "@/components/providers/voice-recording-provider";
import { RecordingPill } from "./recording-pill";
import { RemoteRecordingCard } from "./remote-recording-card";

export function VoiceNoteBlock() {
  const { isActive, remoteRecording, finishRemoteRecording, discardRemoteRecording } =
    useVoiceRecording();

  if (isActive) return <RecordingPill variant="inline" />;

  if (remoteRecording) {
    return (
      <RemoteRecordingCard
        title={remoteRecording.title}
        duration={remoteRecording.duration}
        paused={remoteRecording.paused}
        onFinish={finishRemoteRecording}
        onDiscard={discardRemoteRecording}
      />
    );
  }

  return null;
}
