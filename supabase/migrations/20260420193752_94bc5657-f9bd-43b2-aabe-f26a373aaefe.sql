-- Replace broad public listing with authenticated-only listing.
-- Public CDN URLs continue to work (the bucket itself is still public),
-- but anonymous visitors cannot enumerate all uploaded files.
drop policy if exists "Avatars are publicly readable" on storage.objects;

create policy "Authenticated users can list avatars"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'avatars');