-- =========================================================
-- Security hardening (2026-12 review)
--
--  1. messages: a row may only be attached to a conversation the caller owns.
--     Previously INSERT/UPDATE only checked `auth.uid() = user_id`, so any
--     signed-in user could add messages to someone else's (shared)
--     conversation, and they showed up on the victim's public share page.
--  2. get_shared_conversation: only return messages written by the
--     conversation owner, and stop exposing the internal conversation UUID.
--  3. profiles: no longer readable by anonymous visitors / other users.
--  4. handle_new_user: stop deriving display_name from the email address.
--  5. avatars bucket: enforce size + image MIME allowlist server-side.
--  6. api_usage + increment_api_usage(): durable per-user daily quotas for
--     server-key routes other than chat (image generation, Gemini Live,
--     Gemini Decisions).
--  7. messages.content length ceiling (new rows only).
-- =========================================================

-- ---------------------------------------------------------
-- 1. messages ownership
-- ---------------------------------------------------------
DROP POLICY IF EXISTS "Users can insert their own messages" ON public.messages;
CREATE POLICY "Users can insert their own messages"
  ON public.messages FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_id
        AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Users can update their own messages" ON public.messages;
CREATE POLICY "Users can update their own messages"
  ON public.messages FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_id
        AND c.user_id = auth.uid()
    )
  );

-- Rows already attached to another user's conversation (only possible through
-- the bug above) are hidden from shares by the owner filter in section 2.
-- Audit them manually before deleting:
--   SELECT m.id, m.user_id, m.conversation_id, c.user_id AS owner
--   FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
--   WHERE c.user_id <> m.user_id;

-- ---------------------------------------------------------
-- 2. Public share lookup: owner-only messages, no internal UUID
-- ---------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_shared_conversation(p_share_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_conv RECORD;
  v_msgs JSONB;
BEGIN
  IF p_share_id IS NULL OR length(p_share_id) = 0 OR length(p_share_id) > 64 THEN
    RETURN NULL;
  END IF;

  SELECT id, user_id, title, model_id, created_at, updated_at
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
    AND m.user_id = v_conv.user_id
    AND m.role <> 'system';

  RETURN jsonb_build_object(
    -- The public payload is keyed by the share id, never the conversation UUID.
    'id', p_share_id,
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

-- ---------------------------------------------------------
-- 3. profiles: owner-only reads
-- ---------------------------------------------------------
DROP POLICY IF EXISTS "Profiles are viewable by everyone" ON public.profiles;
DROP POLICY IF EXISTS "Users can view their own profile" ON public.profiles;
CREATE POLICY "Users can view their own profile"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

REVOKE SELECT, INSERT, UPDATE, DELETE ON public.profiles FROM anon;

-- ---------------------------------------------------------
-- 4. handle_new_user: no email-derived display names
-- ---------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name)
  VALUES (
    new.id,
    left(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''), 60)
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN new;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon, authenticated, public;

-- ---------------------------------------------------------
-- 5. avatars bucket limits (matches ProfileDialog: 3 MB, raster images only)
-- ---------------------------------------------------------
UPDATE storage.buckets
SET file_size_limit = 3145728,
    allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif']
WHERE id = 'avatars';

-- ---------------------------------------------------------
-- 6. Durable per-user daily quotas for server-key routes
-- ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.api_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  bucket text NOT NULL CHECK (bucket ~ '^[a-z0-9_-]{1,40}$'),
  date date NOT NULL DEFAULT CURRENT_DATE,
  count integer NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, bucket, date)
);

ALTER TABLE public.api_usage ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.api_usage FROM anon, authenticated;
GRANT SELECT ON public.api_usage TO authenticated;
GRANT ALL ON public.api_usage TO service_role;

DROP POLICY IF EXISTS "Users read own api usage" ON public.api_usage;
CREATE POLICY "Users read own api usage"
  ON public.api_usage FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

-- Returns the new count, or NULL when the daily limit is already reached.
CREATE OR REPLACE FUNCTION public.increment_api_usage(
  p_user_id UUID,
  p_bucket TEXT,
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

  INSERT INTO public.api_usage (user_id, bucket, date, count)
  VALUES (p_user_id, p_bucket, p_date, 1)
  ON CONFLICT (user_id, bucket, date)
  DO UPDATE SET count = public.api_usage.count + 1
  WHERE public.api_usage.count < p_limit
  RETURNING count INTO v_count;

  RETURN v_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.increment_api_usage(UUID, TEXT, DATE, INTEGER)
  FROM anon, authenticated, public;
GRANT EXECUTE ON FUNCTION public.increment_api_usage(UUID, TEXT, DATE, INTEGER)
  TO service_role;

-- ---------------------------------------------------------
-- 7. Storage-abuse ceiling on message bodies (existing rows untouched)
-- ---------------------------------------------------------
ALTER TABLE public.messages
  DROP CONSTRAINT IF EXISTS messages_content_length_check;
ALTER TABLE public.messages
  ADD CONSTRAINT messages_content_length_check
  CHECK (length(content) <= 500000) NOT VALID;
