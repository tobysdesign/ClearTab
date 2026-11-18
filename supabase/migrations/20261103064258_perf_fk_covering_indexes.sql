CREATE INDEX IF NOT EXISTS idx_account_userid           ON public.account       ("userId");
CREATE INDEX IF NOT EXISTS idx_chat_messages_user_id    ON public.chat_messages (user_id);
CREATE INDEX IF NOT EXISTS idx_emotional_metadata_user  ON public.emotional_metadata (user_id);
CREATE INDEX IF NOT EXISTS idx_memories_user_id         ON public.memories      (user_id);
CREATE INDEX IF NOT EXISTS idx_memory_usage_user_id     ON public.memory_usage  (user_id);
CREATE INDEX IF NOT EXISTS idx_notes_user_id            ON public.notes         (user_id);
CREATE INDEX IF NOT EXISTS idx_session_userid           ON public.session       ("userId");
CREATE INDEX IF NOT EXISTS idx_tasks_user_id            ON public.tasks         (user_id);
