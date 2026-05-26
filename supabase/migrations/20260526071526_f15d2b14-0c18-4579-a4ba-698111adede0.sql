CREATE TABLE public.usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  conversation_id uuid,
  model_id text NOT NULL,
  provider text,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  total_tokens integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.usage_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users view their own usage"
  ON public.usage_events FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users insert their own usage"
  ON public.usage_events FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users delete their own usage"
  ON public.usage_events FOR DELETE
  USING (auth.uid() = user_id);

CREATE INDEX idx_usage_events_user_created
  ON public.usage_events (user_id, created_at DESC);
CREATE INDEX idx_usage_events_user_model
  ON public.usage_events (user_id, model_id);