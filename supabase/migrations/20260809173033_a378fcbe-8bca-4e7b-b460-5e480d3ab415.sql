CREATE TABLE IF NOT EXISTS public.chat_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  date date NOT NULL DEFAULT CURRENT_DATE,
  count integer NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, date)
);

GRANT SELECT, INSERT, UPDATE ON public.chat_usage TO authenticated;
GRANT ALL ON public.chat_usage TO service_role;

ALTER TABLE public.chat_usage ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own usage"
ON public.chat_usage
FOR SELECT
TO authenticated
USING (user_id = auth.uid());