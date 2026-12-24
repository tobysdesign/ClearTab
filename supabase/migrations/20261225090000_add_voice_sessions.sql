-- Cross-origin / cross-device "a voice note is recording right now" flag.
-- One active session per user (PK = user_id, upserted). The recording client heartbeats
-- `last_heartbeat`; other clients (including a different origin like the extension) read it to
-- show awareness and block a second recording. `command` lets another client ask the recording
-- client to stop & transcribe ('finish') or throw away ('discard') the recording.
-- Follows the deny-all lockdown: RLS on, no policies, grants revoked — only the service-role
-- connection (dbMinimal) reaches it.
CREATE TABLE IF NOT EXISTS public.voice_sessions (
  user_id uuid PRIMARY KEY REFERENCES public."user"(id) ON DELETE CASCADE,
  note_id uuid NOT NULL,
  title text,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_heartbeat timestamptz NOT NULL DEFAULT now(),
  duration integer NOT NULL DEFAULT 0,
  paused boolean NOT NULL DEFAULT false,
  command text
);

ALTER TABLE public.voice_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.voice_sessions FROM anon, authenticated;
