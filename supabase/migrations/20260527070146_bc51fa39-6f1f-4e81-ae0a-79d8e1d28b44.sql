
CREATE TABLE public.model_availability (
  model_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  label TEXT NOT NULL,
  description TEXT,
  badge TEXT,
  enabled BOOLEAN NOT NULL DEFAULT true,
  source TEXT NOT NULL DEFAULT 'openrouter',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT ON public.model_availability TO anon, authenticated;
GRANT ALL ON public.model_availability TO service_role;

ALTER TABLE public.model_availability ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can read model availability"
ON public.model_availability FOR SELECT
USING (true);
