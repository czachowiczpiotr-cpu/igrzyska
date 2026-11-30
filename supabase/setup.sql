-- IGRZYSKA — schemat bazy (Supabase). Wklej całość w SQL Editor i uruchom.
-- Tabele mają prefiks ig_, więc mogą współdzielić projekt z innymi rzeczami.
-- Admini: po uruchomieniu dodaj maile adminów:
--   insert into ig_admins(email) values ('twoj@mail.pl'), ('olek@mail.pl');

create table if not exists ig_admins (email text primary key);
alter table ig_admins enable row level security; -- brak polityk = nikt z klienta nie czyta

create or replace function ig_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from ig_admins where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')))
$$;

create or replace function ig_is_real_user() returns boolean
language sql stable as $$
  select auth.uid() is not null and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
$$;

-- Profile (imię i nazwisko + ksywa). Maila nie trzymamy publicznie.
create table if not exists ig_profiles (
  id uuid primary key references auth.users on delete cascade,
  full_name text not null check (char_length(full_name) between 1 and 40),
  nickname text check (nickname is null or char_length(nickname) <= 30),
  is_player boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists ig_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  emoji text,
  description text,
  created_at timestamptz not null default now()
);

create table if not exists ig_rounds (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  ord int not null default 0,
  bracket boolean not null default false, -- runda drabinki pucharowej (ćwierćfinały → finał)
  created_at timestamptz not null default now()
);

create table if not exists ig_duels (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references ig_rounds on delete cascade,
  ord int not null default 0,
  p1 uuid references ig_profiles on delete set null,
  p2 uuid references ig_profiles on delete set null,
  category_id uuid references ig_categories on delete set null,
  status text not null default 'pending' check (status in ('pending', 'live', 'done')),
  winner uuid references ig_profiles on delete set null,
  score1 text, score2 text, note text, when_at text,
  tips_locked boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists ig_predictions (
  duel_id uuid not null references ig_duels on delete cascade,
  user_id uuid not null default auth.uid() references ig_profiles on delete cascade,
  pick uuid not null references ig_profiles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (duel_id, user_id)
);

alter table ig_profiles enable row level security;
alter table ig_categories enable row level security;
alter table ig_rounds enable row level security;
alter table ig_duels enable row level security;
alter table ig_predictions enable row level security;

-- Czytać może każdy (strona publiczna), pisać: admini, a profil/typy — właściciel.
create policy ig_profiles_read on ig_profiles for select using (true);
create policy ig_profiles_ins on ig_profiles for insert with check (id = auth.uid() and ig_is_real_user() and is_player = false);
create policy ig_profiles_upd on ig_profiles for update using (id = auth.uid() or ig_is_admin());
create policy ig_profiles_del on ig_profiles for delete using (ig_is_admin());

create or replace function ig_guard_profile() returns trigger language plpgsql as $$
begin
  if new.is_player is distinct from old.is_player and not ig_is_admin() then
    raise exception 'Tylko admin może zmienić status zawodnika';
  end if;
  return new;
end $$;
drop trigger if exists ig_guard_profile on ig_profiles;
create trigger ig_guard_profile before update on ig_profiles for each row execute function ig_guard_profile();

-- Kategorie są tajne: zwykli użytkownicy widzą tylko te przypisane do walk.
create policy ig_cat_read on ig_categories for select using (ig_is_admin() or exists (select 1 from ig_duels d where d.category_id = ig_categories.id));
create policy ig_cat_write on ig_categories for all using (ig_is_admin()) with check (ig_is_admin());
create policy ig_round_read on ig_rounds for select using (true);
create policy ig_round_write on ig_rounds for all using (ig_is_admin()) with check (ig_is_admin());
create policy ig_duel_read on ig_duels for select using (true);
create policy ig_duel_write on ig_duels for all using (ig_is_admin()) with check (ig_is_admin());

create policy ig_pred_read on ig_predictions for select using (true);
create policy ig_pred_ins on ig_predictions for insert with check (
  user_id = auth.uid() and exists (select 1 from ig_duels d where d.id = duel_id and d.status <> 'done' and not d.tips_locked));
create policy ig_pred_upd on ig_predictions for update using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from ig_duels d where d.id = duel_id and d.status <> 'done' and not d.tips_locked));
create policy ig_pred_del on ig_predictions for delete using (user_id = auth.uid() or ig_is_admin());

-- Na żywo (realtime)
do $$ begin
  begin alter publication supabase_realtime add table ig_profiles; exception when others then null; end;
  begin alter publication supabase_realtime add table ig_categories; exception when others then null; end;
  begin alter publication supabase_realtime add table ig_rounds; exception when others then null; end;
  begin alter publication supabase_realtime add table ig_duels; exception when others then null; end;
  begin alter publication supabase_realtime add table ig_predictions; exception when others then null; end;
end $$;

-- Dostęp przez API (nowe projekty nie dają go automatycznie); RLS dalej pilnuje, kto co może.
grant usage on schema public to anon, authenticated;
grant select on ig_profiles, ig_categories, ig_rounds, ig_duels, ig_predictions to anon, authenticated;
grant insert, update, delete on ig_profiles, ig_categories, ig_rounds, ig_duels, ig_predictions to authenticated;
grant execute on function ig_is_admin() to anon, authenticated;

-- Migracja 2026-11-25 (dla istniejącej bazy):
alter table ig_rounds add column if not exists bracket boolean not null default false;

-- Migracja 2026-11-25b (tajne kategorie):
drop policy if exists ig_cat_read on ig_categories;
create policy ig_cat_read on ig_categories for select using (ig_is_admin() or exists (select 1 from ig_duels d where d.category_id = ig_categories.id));

-- Migracja 2026-11-26 (godzina startu, zdjęcia wyników, typy do 10 min przed startem):
alter table ig_duels add column if not exists starts_at timestamptz;
alter table ig_duels add column if not exists proof_url text;
drop policy if exists ig_pred_ins on ig_predictions;
create policy ig_pred_ins on ig_predictions for insert with check (
  user_id = auth.uid() and exists (select 1 from ig_duels d where d.id = duel_id and d.status <> 'done' and not d.tips_locked
    and (d.starts_at is null or now() < d.starts_at - interval '10 minutes')));
drop policy if exists ig_pred_upd on ig_predictions;
create policy ig_pred_upd on ig_predictions for update using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from ig_duels d where d.id = duel_id and d.status <> 'done' and not d.tips_locked
    and (d.starts_at is null or now() < d.starts_at - interval '10 minutes')));
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('ig-proofs', 'ig-proofs', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do nothing;
drop policy if exists ig_proofs_read on storage.objects;
create policy ig_proofs_read on storage.objects for select using (bucket_id = 'ig-proofs');
drop policy if exists ig_proofs_ins on storage.objects;
create policy ig_proofs_ins on storage.objects for insert to authenticated with check (bucket_id = 'ig-proofs' and public.ig_is_admin());
drop policy if exists ig_proofs_upd on storage.objects;
create policy ig_proofs_upd on storage.objects for update to authenticated using (bucket_id = 'ig-proofs' and public.ig_is_admin());
drop policy if exists ig_proofs_del on storage.objects;
create policy ig_proofs_del on storage.objects for delete to authenticated using (bucket_id = 'ig-proofs' and public.ig_is_admin());

-- Migracja 2026-11-30 (miejsce dla zawodnika bez konta; pierwsze nowe konto je przejmuje):
alter table ig_profiles drop constraint if exists ig_profiles_id_fkey;
alter table ig_profiles add column if not exists placeholder boolean not null default false;
drop policy if exists ig_profiles_ins_admin on ig_profiles;
create policy ig_profiles_ins_admin on ig_profiles for insert with check (ig_is_admin() and placeholder);
create or replace function ig_guard_profile() returns trigger language plpgsql as $$
begin
  if new.is_player is distinct from old.is_player and not ig_is_admin() and coalesce(current_setting('ig.claim', true), '') <> '1' then
    raise exception 'Tylko admin może zmienić status zawodnika';
  end if;
  return new;
end $$;
create or replace function ig_claim_placeholder() returns text
language plpgsql security definer set search_path = public as $$
declare me ig_profiles; ph ig_profiles;
begin
  select * into me from ig_profiles where id = auth.uid();
  if me.id is null or me.placeholder then return null; end if;
  select * into ph from ig_profiles where placeholder order by created_at limit 1;
  if ph.id is null or me.created_at < ph.created_at then return null; end if;
  if exists (select 1 from ig_predictions where user_id = me.id) then return null; end if;
  perform set_config('ig.claim', '1', true);
  update ig_duels set p1 = me.id where p1 = ph.id;
  update ig_duels set p2 = me.id where p2 = ph.id;
  update ig_duels set winner = me.id where winner = ph.id;
  update ig_predictions set pick = me.id where pick = ph.id;
  update ig_profiles set is_player = (me.is_player or ph.is_player) where id = me.id;
  delete from ig_profiles where id = ph.id;
  return ph.full_name;
end $$;
revoke all on function ig_claim_placeholder() from public;
grant execute on function ig_claim_placeholder() to authenticated;

-- Migracja 2026-11-30b (monety: 1000 na start, trafiony typ = +stawka, chybiony = -stawka):
alter table ig_predictions add column if not exists stake int not null default 0 check (stake >= 0);
update ig_predictions set stake = 100 where stake = 0; -- typy sprzed monet liczymy po 100
create or replace function ig_free_coins(uid uuid, skip_duel uuid) returns int
language sql stable security definer set search_path = public as $$
  select 1000 + coalesce(sum(case
      when d.status = 'done' and d.winner is not null and d.winner = p.pick then p.stake
      else -p.stake end), 0)::int
  from ig_predictions p join ig_duels d on d.id = p.duel_id
  where p.user_id = uid and p.duel_id <> skip_duel
$$;
create or replace function ig_check_stake() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.stake < 1 then raise exception 'Postaw co najmniej 1 monetę.'; end if;
  if new.stake > ig_free_coins(new.user_id, new.duel_id) then raise exception 'Nie masz tylu wolnych monet.'; end if;
  return new;
end $$;
drop trigger if exists ig_check_stake on ig_predictions;
create trigger ig_check_stake before insert or update of stake, pick on ig_predictions for each row execute function ig_check_stake();

-- Migracja 2026-11-30c (typy zamykają się 2 dni przed końcem wyzwania):
alter table ig_duels add column if not exists ends_at timestamptz;
drop policy if exists ig_pred_ins on ig_predictions;
create policy ig_pred_ins on ig_predictions for insert with check (
  user_id = auth.uid() and exists (select 1 from ig_duels d where d.id = duel_id and d.status <> 'done' and not d.tips_locked
    and (d.ends_at is null or now() < d.ends_at - interval '2 days')));
drop policy if exists ig_pred_upd on ig_predictions;
create policy ig_pred_upd on ig_predictions for update using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from ig_duels d where d.id = duel_id and d.status <> 'done' and not d.tips_locked
    and (d.ends_at is null or now() < d.ends_at - interval '2 days')));
