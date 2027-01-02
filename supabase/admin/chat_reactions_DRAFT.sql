-- DRAFT ONLY — DO NOT AUTO-EXECUTE OR DEPLOY WITHOUT EXPLICIT USER APPROVAL
-- Additive migration for Meow Chat Message Reactions (Supabase PostgreSQL + RLS)
-- References existing public.messages(id) and public.conversation_participants.

CREATE TABLE IF NOT EXISTS public.message_reactions (
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  emoji text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  PRIMARY KEY (message_id, user_id),
  CONSTRAINT message_reactions_emoji_len_chk CHECK (char_length(btrim(emoji)) BETWEEN 1 AND 16)
);

CREATE INDEX IF NOT EXISTS idx_message_reactions_message_id
  ON public.message_reactions (message_id);

ALTER TABLE public.message_reactions ENABLE ROW LEVEL SECURITY;

-- Only participants of the conversation containing the message can read reactions
DROP POLICY IF EXISTS "Participants can view message reactions" ON public.message_reactions;
CREATE POLICY "Participants can view message reactions"
  ON public.message_reactions
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.messages m
      JOIN public.conversation_participants cp
        ON cp.conversation_id = m.conversation_id
      WHERE m.id = message_reactions.message_id
        AND cp.user_id = auth.uid()
    )
  );

-- Only authenticated participants can insert/update their own reaction on non-deleted messages
DROP POLICY IF EXISTS "Participants can add own message reaction" ON public.message_reactions;
CREATE POLICY "Participants can add own message reaction"
  ON public.message_reactions
  FOR INSERT
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.messages m
      JOIN public.conversation_participants cp
        ON cp.conversation_id = m.conversation_id
      WHERE m.id = message_reactions.message_id
        AND m.deleted_at IS NULL
        AND cp.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Participants can update own message reaction" ON public.message_reactions;
CREATE POLICY "Participants can update own message reaction"
  ON public.message_reactions
  FOR UPDATE
  USING (user_id = auth.uid())
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.messages m
      JOIN public.conversation_participants cp
        ON cp.conversation_id = m.conversation_id
      WHERE m.id = message_reactions.message_id
        AND m.deleted_at IS NULL
        AND cp.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Participants can delete own message reaction" ON public.message_reactions;
CREATE POLICY "Participants can delete own message reaction"
  ON public.message_reactions
  FOR DELETE
  USING (user_id = auth.uid());

-- Optional Realtime support
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'message_reactions'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.message_reactions;
    END IF;
  END IF;
END $$;
