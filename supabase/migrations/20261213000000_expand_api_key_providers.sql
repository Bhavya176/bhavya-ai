-- Align user_api_keys provider check constraint with all client/server providers
-- so saving Mistral or Custom keys never rejects multi-provider upserts.
ALTER TABLE public.user_api_keys
  DROP CONSTRAINT IF EXISTS user_api_keys_provider_check;

ALTER TABLE public.user_api_keys
  ADD CONSTRAINT user_api_keys_provider_check
  CHECK (
    provider IN ('openrouter', 'groq', 'nvidia', 'gemini', 'orcarouter', 'mistral', 'custom')
  );
