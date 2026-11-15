-- Keep the database provider list aligned with the client model registry.
ALTER TABLE public.user_api_keys
  DROP CONSTRAINT IF EXISTS user_api_keys_provider_check;

ALTER TABLE public.user_api_keys
  ADD CONSTRAINT user_api_keys_provider_check
  CHECK (provider IN ('openrouter', 'groq', 'nvidia', 'gemini', 'orcarouter'));

-- Preserve rich chat content instead of silently dropping it on cloud sync.
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS files jsonb,
  ADD COLUMN IF NOT EXISTS generated_images jsonb,
  ADD COLUMN IF NOT EXISTS reasoning text,
  ADD COLUMN IF NOT EXISTS tool_invocations jsonb,
  ADD COLUMN IF NOT EXISTS variants jsonb;

-- Enforce the daily chat budget atomically. A check followed by an increment
-- allows concurrent requests to exceed the limit.
DROP FUNCTION IF EXISTS public.increment_chat_usage(UUID, DATE);

CREATE FUNCTION public.increment_chat_usage(
  p_user_id UUID,
  p_date DATE,
  p_limit INTEGER
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  INSERT INTO public.chat_usage (user_id, date, count)
  VALUES (p_user_id, p_date, 1)
  ON CONFLICT (user_id, date)
  DO UPDATE SET count = public.chat_usage.count + 1
  WHERE public.chat_usage.count < p_limit
  RETURNING count INTO v_count;

  RETURN v_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.increment_chat_usage(UUID, DATE, INTEGER) FROM anon, authenticated, public;
GRANT EXECUTE ON FUNCTION public.increment_chat_usage(UUID, DATE, INTEGER) TO service_role;
