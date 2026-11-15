-- Update user_api_keys provider check constraint to replace ollama with orcarouter
ALTER TABLE public.user_api_keys
  DROP CONSTRAINT IF EXISTS user_api_keys_provider_check;

ALTER TABLE public.user_api_keys
  ADD CONSTRAINT user_api_keys_provider_check
  CHECK (provider IN ('openrouter', 'groq', 'nvidia', 'gemini', 'orcarouter'));
