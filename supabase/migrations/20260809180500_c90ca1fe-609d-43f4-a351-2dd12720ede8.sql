-- chat_usage is written exclusively by the server (service role) when enforcing
-- the daily message limit. Clients must never insert/update/delete their own
-- usage rows, otherwise a user could reset their own rate limit.
GRANT SELECT ON public.chat_usage TO authenticated;
GRANT ALL ON public.chat_usage TO service_role;

-- Explicit deny for client-side writes (documents intent alongside the
-- existing "Users read own usage" SELECT policy).
DROP POLICY IF EXISTS "No client inserts to chat usage" ON public.chat_usage;
CREATE POLICY "No client inserts to chat usage"
  ON public.chat_usage FOR INSERT TO authenticated, anon
  WITH CHECK (false);

DROP POLICY IF EXISTS "No client updates to chat usage" ON public.chat_usage;
CREATE POLICY "No client updates to chat usage"
  ON public.chat_usage FOR UPDATE TO authenticated, anon
  USING (false);

DROP POLICY IF EXISTS "No client deletes to chat usage" ON public.chat_usage;
CREATE POLICY "No client deletes to chat usage"
  ON public.chat_usage FOR DELETE TO authenticated, anon
  USING (false);