-- Atomic chat usage increment function for rate limiting
CREATE OR REPLACE FUNCTION public.increment_chat_usage(p_user_id UUID, p_date DATE)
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
  DO UPDATE SET count = chat_usage.count + 1
  RETURNING count INTO v_count;
  RETURN v_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.increment_chat_usage(UUID, DATE) FROM anon, authenticated, public;
GRANT EXECUTE ON FUNCTION public.increment_chat_usage(UUID, DATE) TO service_role;
