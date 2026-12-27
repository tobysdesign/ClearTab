-- The block index where the voice note sits in its note, so every tab/origin renders the voice-
-- note UI at the SAME position (the recording tab's live pill and a viewing tab's "active in
-- another tab" card are one component in different states, placed from this shared index).
ALTER TABLE public.voice_sessions ADD COLUMN IF NOT EXISTS insert_index integer;
