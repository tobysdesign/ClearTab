-- Dragged width (px) of the notes sidebar, synced across a user's devices.
-- Applied out-of-band via Supabase (matches the 0007/0008 hand-tracked pattern).
ALTER TABLE "user_preferences" ADD COLUMN IF NOT EXISTS "notes_sidebar_width" integer;
