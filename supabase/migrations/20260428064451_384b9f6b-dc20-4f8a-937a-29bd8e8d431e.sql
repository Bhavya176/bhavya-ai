alter table public.messages
  add column if not exists images jsonb,
  add column if not exists citations jsonb;