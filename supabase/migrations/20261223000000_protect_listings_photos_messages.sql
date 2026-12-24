-- Close the gaps left in the rules for listings, photos and messages. The site itself never did the things forbidden
-- here; a signed-in user calling the Supabase API directly could.
--
--   1. Listings: only an admin can feature a listing or change when it was created. A seller could do both, and an old
--      date also got around the limit of 10 new listings a day.
--   2. Photos: a signed-in user can change only the position of a photo row, and can't upload another file under the
--      name of a photo a listing already uses. Either one put a new picture on an approved listing without a review.
--   3. The car-images bucket takes JPG, PNG and WebP files up to 20 MB. It took any file.
--   4. Messages: a conversation that has started goes on while the listing is pending or rejected. The buyer can't see
--      the listing then, so every reply was refused. The limit of 20 messages an hour counts the sender's own messages
--      (a seller's replies used up the buyer's), and the time of a message is always the server's.
--
-- The SQL editor, the table editor and the service role are not restricted by 1 and 4: featuring a listing from the
-- Supabase dashboard still works.
-- Run after 20261125000000_tighten_grants_and_policies.sql, and again if that file is ever run again.
-- Idempotent: safe to run again.

begin;

-- 1. Listings --------------------------------------------------------------------

-- Runs before listings_rate_limit and listings_review (triggers fire in name order).
create or replace function carmarket.listings_protect() returns trigger
language plpgsql security definer set search_path = carmarket, public as $$
begin
  if auth.uid() is null or carmarket.is_admin() then return new; end if;
  if tg_op = 'INSERT' then
    new.is_featured := false;
    new.created_at := now();
  else
    new.is_featured := old.is_featured;
    new.created_at := old.created_at;
  end if;
  return new;
end $$;

revoke execute on function carmarket.listings_protect() from public, anon, authenticated;

drop trigger if exists listings_protect on carmarket.listings;
create trigger listings_protect before insert or update on carmarket.listings
  for each row execute function carmarket.listings_protect();

-- 2. Photos ----------------------------------------------------------------------

-- The app only ever moves photos; a new picture is a new row, which sends the listing back for review.
revoke update on carmarket.listing_images from authenticated;
grant update ("position") on carmarket.listing_images to authenticated;

-- As in the baseline, plus the last condition.
drop policy if exists car_images_insert_owner_or_admin on storage.objects;
create policy car_images_insert_owner_or_admin on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'car-images'
    and regexp_match(name, '^listings/([^/]+)/') is not null
    and (
      carmarket.is_admin()
      or exists (
        select 1 from carmarket.listings l
        where l.id = ((regexp_match(objects.name, '^listings/([^/]+)/'))[1])::uuid and l.seller_id = auth.uid()
      )
    )
    and not exists (
      select 1 from carmarket.listing_images i
      where i.bucket = 'car-images' and i.path = objects.name
    )
  );

-- 3. Photo bucket ----------------------------------------------------------------

-- Files already stored are not affected. Keep in step with ALLOWED_MIME and MAX_PHOTO_MB in ListingForm.tsx.
update storage.buckets
   set file_size_limit = 20 * 1024 * 1024,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
 where id = 'car-images';

-- 4. Messages --------------------------------------------------------------------

-- Checks the seller on the listing itself, whether or not the sender can see it. Runs before inquiries_rate_limit.
create or replace function carmarket.inquiries_protect() returns trigger
language plpgsql security definer set search_path = carmarket, public as $$
begin
  if auth.uid() is null then return new; end if;
  new.created_at := now();
  if not exists (select 1 from carmarket.listings l where l.id = new.listing_id and l.seller_id = new.seller_id) then
    raise exception 'This listing has another seller.';
  end if;
  return new;
end $$;

revoke execute on function carmarket.inquiries_protect() from public, anon, authenticated;

drop trigger if exists inquiries_protect on carmarket.inquiries;
create trigger inquiries_protect before insert on carmarket.inquiries
  for each row execute function carmarket.inquiries_protect();

drop policy if exists inquiries_insert_participants on carmarket.inquiries;
create policy inquiries_insert_participants on carmarket.inquiries
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and (auth.uid() = buyer_id or auth.uid() = seller_id)
    and buyer_id <> seller_id
    -- You can see the listing, or you are already talking about it.
    and (
      exists (
        select 1 from carmarket.listings l
        where l.id = inquiries.listing_id and l.seller_id = inquiries.seller_id
      )
      or exists (
        select 1 from carmarket.inquiries prior
        where prior.listing_id = inquiries.listing_id
          and prior.buyer_id = inquiries.buyer_id
          and prior.seller_id = inquiries.seller_id
      )
    )
    -- A seller can only reply to a buyer who has already written about that listing.
    and (
      auth.uid() = buyer_id
      or exists (
        select 1 from carmarket.inquiries prior
        where prior.listing_id = inquiries.listing_id
          and prior.buyer_id = inquiries.buyer_id
          and prior.sender_id = inquiries.buyer_id
      )
    )
  );

-- 20 an hour for a buyer, and for a seller 20 an hour to each buyer.
create or replace function carmarket.enforce_inquiry_rate_limit() returns trigger
language plpgsql security definer set search_path = carmarket, public as $$
begin
  if auth.role() = 'service_role' then return new; end if;
  if (select count(*) from carmarket.inquiries
       where buyer_id = new.buyer_id and sender_id = new.sender_id and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'You are sending messages too quickly. Please try again later.';
  end if;
  return new;
end $$;

commit;
