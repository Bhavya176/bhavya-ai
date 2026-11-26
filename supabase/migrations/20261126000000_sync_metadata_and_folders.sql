-- Sync conversation organization metadata (pins, folders, agent links) and user folders.
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS pinned_at timestamptz,
  ADD COLUMN IF NOT EXISTS folder_id text,
  ADD COLUMN IF NOT EXISTS agent_id text;

CREATE TABLE IF NOT EXISTS public.folders (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  emoji text NOT NULL DEFAULT '📁',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS folders_user_created_idx
  ON public.folders (user_id, created_at ASC);

ALTER TABLE public.folders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own folders" ON public.folders;
CREATE POLICY "Users can view their own folders"
  ON public.folders FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own folders" ON public.folders;
CREATE POLICY "Users can insert their own folders"
  ON public.folders FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own folders" ON public.folders;
CREATE POLICY "Users can update their own folders"
  ON public.folders FOR UPDATE
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own folders" ON public.folders;
CREATE POLICY "Users can delete their own folders"
  ON public.folders FOR DELETE
  USING (auth.uid() = user_id);

-- Public read-only share lookup without requiring SUPABASE_SERVICE_ROLE_KEY on edge workers.
CREATE OR REPLACE FUNCTION public.get_shared_conversation(p_share_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_conv RECORD;
  v_msgs JSONB;
BEGIN
  SELECT id, title, model_id, created_at, updated_at
  INTO v_conv
  FROM public.conversations
  WHERE share_id = p_share_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'role', m.role,
        'content', m.content,
        'modelLabel', m.model_label,
        'createdAt', m.created_at
      )
      ORDER BY m.created_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_msgs
  FROM public.messages m
  WHERE m.conversation_id = v_conv.id
    AND m.role <> 'system';

  RETURN jsonb_build_object(
    'id', v_conv.id,
    'title', v_conv.title,
    'modelId', v_conv.model_id,
    'createdAt', v_conv.created_at,
    'updatedAt', v_conv.updated_at,
    'messages', v_msgs
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_shared_conversation(TEXT) FROM public;
GRANT EXECUTE ON FUNCTION public.get_shared_conversation(TEXT) TO anon, authenticated;
