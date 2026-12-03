-- שבצ"ק: units, editors and synced documents.
--
-- Security model
--   * Only the 2-3 editors of a unit log in (email one-time code). Soldiers are records, not users.
--   * Every table has RLS. Members can READ their unit's rows; nobody writes tables directly:
--     all writes go through the SECURITY DEFINER functions below, which check membership.
--   * The service-role key and the Anthropic API key never reach the app.


-- ---------------------------------------------------------------- tables

create table public.units (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 80),
  created_by  uuid not null references auth.users (id) on delete restrict,
  created_at  timestamptz not null default now()
);

create table public.unit_members (
  unit_id     uuid not null references public.units (id) on delete cascade,
  email       text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  -- null until the invited person logs in for the first time (join_my_units links it)
  user_id     uuid references auth.users (id) on delete set null,
  role        text not null check (role in ('owner', 'editor')),
  invited_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (unit_id, email)
);
create unique index unit_members_user on public.unit_members (unit_id, user_id) where user_id is not null;
create index unit_members_email on public.unit_members (email);

-- One row per app record. kind+id is the record's identity inside the unit.
-- seq grows on every write, so a device pulls "everything after the last seq it saw".
create sequence public.docs_seq;
create table public.docs (
  unit_id     uuid not null references public.units (id) on delete cascade,
  kind        text not null check (kind in ('platoon', 'soldier', 'task', 'availability', 'constraint', 'schedule', 'settings')),
  id          text not null check (char_length(id) between 1 and 100),
  data        jsonb,
  deleted     boolean not null default false,
  rev         integer not null default 1,
  seq         bigint not null default nextval('public.docs_seq'),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users (id) on delete set null,
  primary key (unit_id, kind, id),
  check (deleted or data is not null),
  check (data is null or pg_column_size(data) < 512 * 1024)
);
create index docs_unit_seq on public.docs (unit_id, seq);

-- Daily cap on assistant calls, so a leaked session can't run up the API bill.
create table public.ai_usage (
  unit_id  uuid not null references public.units (id) on delete cascade,
  day      date not null,
  calls    integer not null default 0,
  primary key (unit_id, day)
);

-- ---------------------------------------------------------------- helpers

create function public.is_member(p_unit uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from unit_members where unit_id = p_unit and user_id = auth.uid());
$$;

create function public.require_member(p_unit uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not is_member(p_unit) then raise exception 'not a member of this unit' using errcode = '42501'; end if;
end $$;

-- ---------------------------------------------------------------- RLS

alter table public.units enable row level security;
alter table public.unit_members enable row level security;
alter table public.docs enable row level security;
alter table public.ai_usage enable row level security;

create policy units_read on public.units for select to authenticated using (public.is_member(id));
create policy members_read on public.unit_members for select to authenticated using (public.is_member(unit_id));
create policy docs_read on public.docs for select to authenticated using (public.is_member(unit_id));
-- ai_usage: no policies, only reachable through ai_take_quota.

revoke all on public.units, public.unit_members, public.docs, public.ai_usage from anon, authenticated;
grant select on public.units, public.unit_members, public.docs to authenticated;
revoke all on sequence public.docs_seq from anon, authenticated;

-- ---------------------------------------------------------------- functions

-- First login of an editor: link the invitations sent to their email and list their units.
create function public.join_my_units()
returns table (unit_id uuid, unit_name text, role text)
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(auth.email());
begin
  if auth.uid() is null or v_email is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  update unit_members m set user_id = auth.uid() where m.email = v_email and m.user_id is null;
  return query
    select u.id, u.name, m.role from unit_members m join units u on u.id = m.unit_id
    where m.user_id = auth.uid() order by u.created_at;
end $$;

create function public.create_unit(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_unit uuid; v_email text := lower(auth.email());
begin
  if auth.uid() is null or v_email is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if (select count(*) from units where created_by = auth.uid()) >= 5 then
    raise exception 'too many units' using errcode = '54000';
  end if;
  insert into units (name, created_by) values (trim(p_name), auth.uid()) returning id into v_unit;
  insert into unit_members (unit_id, email, user_id, role, invited_by) values (v_unit, v_email, auth.uid(), 'owner', auth.uid());
  return v_unit;
end $$;

-- Any editor may invite (all editors have full rights); at most 10 people per unit.
create function public.invite_member(p_unit uuid, p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(trim(p_email));
begin
  perform require_member(p_unit);
  if (select count(*) from unit_members where unit_id = p_unit) >= 10 then
    raise exception 'unit is full' using errcode = '54000';
  end if;
  insert into unit_members (unit_id, email, role, invited_by) values (p_unit, v_email, 'editor', auth.uid())
  on conflict (unit_id, email) do nothing;
end $$;

-- Only the owner removes people; the owner can't be removed (so a unit always has one).
create function public.remove_member(p_unit uuid, p_email text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_member(p_unit);
  if not exists (select 1 from unit_members where unit_id = p_unit and user_id = auth.uid() and role = 'owner') then
    raise exception 'only the owner can remove members' using errcode = '42501';
  end if;
  delete from unit_members where unit_id = p_unit and email = lower(trim(p_email)) and role <> 'owner';
end $$;

-- Write a batch of records.
--   p_docs: [{kind, id, data, deleted, base_rev}]
--   base_rev = the rev this device last saw (null for a new record).
-- Schedules are edited carefully by hand, so a schedule whose rev moved since base_rev is NOT
-- overwritten: it comes back in "conflicts" with the server copy. Everything else is last-write-wins.
create function public.push_docs(p_unit uuid, p_docs jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  d jsonb; cur docs%rowtype; v_kind text; v_id text; v_base integer;
  applied jsonb := '[]'::jsonb; conflicts jsonb := '[]'::jsonb; v_rev integer; v_seq bigint;
begin
  perform require_member(p_unit);
  if jsonb_typeof(p_docs) <> 'array' or jsonb_array_length(p_docs) > 500 then
    raise exception 'p_docs must be an array of at most 500 items' using errcode = '22023';
  end if;
  for d in select * from jsonb_array_elements(p_docs) loop
    v_kind := d->>'kind'; v_id := d->>'id'; v_base := (d->>'base_rev')::integer;
    select * into cur from docs where unit_id = p_unit and kind = v_kind and id = v_id for update;
    if found and v_kind = 'schedule' and v_base is distinct from cur.rev then
      conflicts := conflicts || jsonb_build_object('kind', cur.kind, 'id', cur.id, 'data', cur.data, 'deleted', cur.deleted, 'rev', cur.rev, 'seq', cur.seq);
      continue;
    end if;
    if found then
      update docs set data = case when coalesce((d->>'deleted')::boolean, false) then null else d->'data' end,
                      deleted = coalesce((d->>'deleted')::boolean, false),
                      rev = cur.rev + 1, seq = nextval('docs_seq'), updated_at = now(), updated_by = auth.uid()
        where unit_id = p_unit and kind = v_kind and id = v_id
        returning rev, seq into v_rev, v_seq;
    else
      insert into docs (unit_id, kind, id, data, deleted, updated_by)
        values (p_unit, v_kind, v_id,
                case when coalesce((d->>'deleted')::boolean, false) then null else d->'data' end,
                coalesce((d->>'deleted')::boolean, false), auth.uid())
        returning rev, seq into v_rev, v_seq;
    end if;
    applied := applied || jsonb_build_object('kind', v_kind, 'id', v_id, 'rev', v_rev, 'seq', v_seq);
  end loop;
  return jsonb_build_object('applied', applied, 'conflicts', conflicts);
end $$;

-- Called by the ai-assistant Edge Function with the caller's token: membership check, a daily cap
-- per unit, and a daily cap for the whole project (anyone can sign up, so this bounds the API bill).
create function public.ai_take_quota(p_unit uuid, p_daily_limit integer default 300, p_global_limit integer default 1000) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_calls integer;
begin
  perform require_member(p_unit);
  if (select coalesce(sum(calls), 0) from ai_usage where day = current_date) >= p_global_limit then return false; end if;
  insert into ai_usage (unit_id, day, calls) values (p_unit, current_date, 1)
  on conflict (unit_id, day) do update set calls = ai_usage.calls + 1
  returning calls into v_calls;
  return v_calls <= p_daily_limit;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.join_my_units(), public.create_unit(text), public.invite_member(uuid, text),
  public.remove_member(uuid, text), public.push_docs(uuid, jsonb), public.ai_take_quota(uuid, integer, integer),
  public.is_member(uuid) to authenticated;

-- Live updates: other editors' devices are told when docs change (Realtime respects RLS).
alter publication supabase_realtime add table public.docs;
