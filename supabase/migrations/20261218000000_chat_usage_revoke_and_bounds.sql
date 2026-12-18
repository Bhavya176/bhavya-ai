-- Defense-in-depth hardening for public.chat_usage and increment_chat_usage.
-- Ensures authenticated/anonymous clients cannot directly insert, modify, or
-- delete quota counters, and guards against NULL or non-positive limits.

REVOKE INSERT, UPDATE, DELETE ON public.chat_usage FROM anon, authenticated;
GRANT SELECT ON public.chat_usage TO authenticated;
GRANT ALL ON public.chat_usage TO service_role;

CREATE OR REPLACE FUNCTION public.increment_chat_usage(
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
  IF p_limit IS NULL OR p_limit <= 0 THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.chat_usage (user_id, date, count)
  VALUES (p_user_id, p_date, 1)
  ON CONFLICT (user_id, date)
  DO UPDATE SET count = public.chat_usage.count + 1
  WHERE public.chat_usage.count < p_limit
  RETURNING count INTO v_count;

  RETURN v_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.increment_chat_usage(UUID, DATE, INTEGER)
  FROM anon, authenticated, public;
GRANT EXECUTE ON FUNCTION public.increment_chat_usage(UUID, DATE, INTEGER)
  TO service_role;
