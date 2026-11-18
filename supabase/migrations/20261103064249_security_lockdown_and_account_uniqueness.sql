-- 1) Drop the permissive USING(true) policies (RLS stays enabled => deny-all to the public API)
DROP POLICY IF EXISTS "account RLS policy" ON public.account;
DROP POLICY IF EXISTS "app_settings RLS policy" ON public.app_settings;
DROP POLICY IF EXISTS "chat_messages RLS policy" ON public.chat_messages;
DROP POLICY IF EXISTS "emotional_metadata RLS policy" ON public.emotional_metadata;
DROP POLICY IF EXISTS "memories RLS policy" ON public.memories;
DROP POLICY IF EXISTS "memory_usage RLS policy" ON public.memory_usage;
DROP POLICY IF EXISTS "notes RLS policy" ON public.notes;
DROP POLICY IF EXISTS "session RLS policy" ON public.session;
DROP POLICY IF EXISTS "tasks RLS policy" ON public.tasks;
DROP POLICY IF EXISTS "user RLS policy" ON public."user";
DROP POLICY IF EXISTS "user_preferences RLS policy" ON public.user_preferences;

-- 2) Revoke table grants from the public API roles (service_role & owner keep full access)
REVOKE ALL ON public.account, public.app_settings, public.chat_messages,
  public.connected_accounts, public.emotional_metadata, public.extension_tokens,
  public.memories, public.memory_usage, public.notes, public.session, public.tasks,
  public."user", public.user_calendars, public.user_preferences,
  public.verification_tokens
FROM anon, authenticated;

-- 3) Per-user uniqueness for linked calendars: the same Google account can be linked by
--    different users, but a given user links a given account at most once.
ALTER TABLE public.connected_accounts
  ADD CONSTRAINT connected_accounts_user_provider_unique
  UNIQUE (user_id, provider_account_id);
