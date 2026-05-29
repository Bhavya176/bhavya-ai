-- Add share_id column to enable public read-only share links
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS share_id text UNIQUE;

CREATE INDEX IF NOT EXISTS conversations_share_id_idx
  ON public.conversations(share_id) WHERE share_id IS NOT NULL;