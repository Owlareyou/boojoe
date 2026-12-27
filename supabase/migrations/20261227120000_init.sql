-- BooJoe (不揪): schema, rules and functions.
-- Guests (the anon / publishable key) may READ the public tables.
-- Every WRITE goes through a SECURITY DEFINER function below that checks
-- the host code, the master code or the guest's phone token.
-- Secret tables (event_hosts, attendee_devices) are never readable by guests.

-- ---------------------------------------------------------------- tables
create table public.events (
  id            text primary key,
  title         text not null check (char_length(title) between 1 and 120),
  starts_at     timestamptz not null,
  ends_at       timestamptz not null,
  place         text check (char_length(place) <= 200),
  cost_note     text check (char_length(cost_note) <= 200),
  notes         text check (char_length(notes) <= 2000),
  cap           int  not null default 20 check (cap between 1 and 1000),
  deadline      timestamptz,
  cancelled     boolean not null default false,
  old_starts_at timestamptz,   -- original value, set when the host changes it
  old_ends_at   timestamptz,
  created_at    timestamptz not null default now(),
  check (ends_at > starts_at)
);

create table public.event_hosts (          -- SECRET
  event_id  text primary key references public.events(id) on delete cascade,
  host_code text not null unique
);

create table public.attendees (
  id         uuid primary key default gen_random_uuid(),
  event_id   text not null references public.events(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 40),
  status     text not null check (status in ('in','maybe','out')),
  in_split   boolean not null default true,
  is_host    boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index attendees_event_name on public.attendees (event_id, lower(name));
create index attendees_event on public.attendees (event_id);

create table public.attendee_devices (     -- SECRET: which phones may answer for a name
  attendee_id uuid not null references public.attendees(id) on delete cascade,
  device_hash text not null,
  primary key (attendee_id, device_hash)
);

create table public.expenses (
  id         uuid primary key default gen_random_uuid(),
  event_id   text not null references public.events(id) on delete cascade,
  payer_id   uuid not null references public.attendees(id) on delete cascade,
  amount     int  not null check (amount > 0 and amount <= 10000000),
  item       text check (char_length(item) <= 200),
  logged_by  text check (char_length(logged_by) <= 40),
  created_at timestamptz not null default now()
);
create index expenses_event on public.expenses (event_id);

create table public.expense_optouts (
  expense_id  uuid not null references public.expenses(id) on delete cascade,
  attendee_id uuid not null references public.attendees(id) on delete cascade,
  event_id    text not null references public.events(id) on delete cascade,
  primary key (expense_id, attendee_id)
);

create table public.receipts (
  id         uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.expenses(id) on delete cascade,
  event_id   text not null references public.events(id) on delete cascade,
  path       text not null unique,
  created_at timestamptz not null default now()
);

create table public.paid_marks (
  id         uuid primary key default gen_random_uuid(),
  event_id   text not null references public.events(id) on delete cascade,
  from_id    uuid not null references public.attendees(id) on delete cascade,
  to_id      uuid not null references public.attendees(id) on delete cascade,
  amount     int  not null check (amount > 0),
  created_at timestamptz not null default now(),
  unique (event_id, from_id, to_id, amount)
);

-- ---------------------------------------------------------------- row-level rules
alter table public.events           enable row level security;
alter table public.event_hosts      enable row level security;
alter table public.attendees        enable row level security;
alter table public.attendee_devices enable row level security;
alter table public.expenses         enable row level security;
alter table public.expense_optouts  enable row level security;
alter table public.receipts         enable row level security;
alter table public.paid_marks       enable row level security;

-- Read-only for everyone on the public tables. No insert/update/delete policies
-- exist, so direct writes are refused; writes go through the functions.
create policy read_all on public.events          for select to anon, authenticated using (true);
create policy read_all on public.attendees       for select to anon, authenticated using (true);
create policy read_all on public.expenses        for select to anon, authenticated using (true);
create policy read_all on public.expense_optouts for select to anon, authenticated using (true);
create policy read_all on public.receipts        for select to anon, authenticated using (true);
create policy read_all on public.paid_marks      for select to anon, authenticated using (true);

revoke all on public.event_hosts, public.attendee_devices from anon, authenticated;
revoke insert, update, delete, truncate on
  public.events, public.attendees, public.expenses, public.expense_optouts,
  public.receipts, public.paid_marks
  from anon, authenticated;

-- ---------------------------------------------------------------- storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', true, 5242880, array['image/jpeg'])
on conflict (id) do nothing;
-- No storage policies for anon: only the upload-receipt function (service role) writes.

-- ---------------------------------------------------------------- helpers (private)
create function public._is_master(p_code text) returns boolean
language sql immutable security definer set search_path = public as $$
  select p_code is not null and
    encode(sha256(convert_to(p_code, 'UTF8')), 'hex') =
    '703dce032a58db4864475324a0c3207d9f15723490e7d1795448a8735b34d39c';
$$;

create function public._is_host(p_event text, p_code text) returns boolean
language sql stable security definer set search_path = public as $$
  select public._is_master(p_code) or exists (
    select 1 from public.event_hosts where event_id = p_event and host_code = p_code);
$$;

create function public._hash(p text) returns text
language sql immutable set search_path = public as $$
  select encode(sha256(convert_to(p, 'UTF8')), 'hex');
$$;

create function public._rand(n int) returns text
language plpgsql volatile set search_path = public as $$
declare
  chars text := 'abcdefghijkmnpqrstuvwxyz23456789';
  b bytea := decode(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex');
  res text := '';
begin
  for i in 0 .. n - 1 loop
    res := res || substr(chars, (get_byte(b, i % 32) % 32) + 1, 1);
    if i % 32 = 31 then
      b := decode(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex');
    end if;
  end loop;
  return res;
end $$;

create function public._need_host(p_event text, p_code text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._is_host(p_event, p_code) then
    raise exception 'not_host' using errcode = '42501';
  end if;
end $$;

create function public._clean(p text, maxlen int) returns text
language sql immutable as $$
  select nullif(left(btrim(coalesce(p, '')), maxlen), '');
$$;

revoke execute on function public._is_master(text), public._is_host(text, text),
  public._hash(text), public._rand(int), public._need_host(text, text),
  public._clean(text, int)
  from public, anon, authenticated;

-- ---------------------------------------------------------------- code checks
-- Returns 'master', 'host' or null.
create function public.check_code(p_event text, p_code text) returns text
language sql stable security definer set search_path = public as $$
  select case
    when public._is_master(p_code) then 'master'
    when exists (select 1 from public.event_hosts where event_id = p_event and host_code = p_code) then 'host'
    else null end;
$$;

create function public.check_master(p_code text) returns boolean
language sql stable security definer set search_path = public as $$
  select public._is_master(p_code);
$$;

create function public.get_host_code(p_event text, p_code text) returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._is_master(p_code) then
    raise exception 'not_master' using errcode = '42501';
  end if;
  return (select host_code from public.event_hosts where event_id = p_event);
end $$;

-- ---------------------------------------------------------------- events
-- p: {title, starts_at, ends_at, place, cost_note, notes, cap, deadline}
create function public.create_event(p jsonb, p_host_name text, p_device text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_id text;
  v_code text := public._rand(32);
  v_att uuid;
  v_name text := public._clean(p_host_name, 40);
begin
  if v_name is null then raise exception 'name_required'; end if;
  if p_device is null or char_length(p_device) < 16 then raise exception 'bad_device'; end if;
  loop
    v_id := public._rand(8);
    exit when not exists (select 1 from public.events where id = v_id);
  end loop;
  insert into public.events (id, title, starts_at, ends_at, place, cost_note, notes, cap, deadline)
  values (
    v_id,
    public._clean(p->>'title', 120),
    (p->>'starts_at')::timestamptz,
    (p->>'ends_at')::timestamptz,
    public._clean(p->>'place', 200),
    public._clean(p->>'cost_note', 200),
    public._clean(p->>'notes', 2000),
    coalesce((p->>'cap')::int, 20),
    nullif(p->>'deadline', '')::timestamptz
  );
  insert into public.event_hosts (event_id, host_code) values (v_id, v_code);
  insert into public.attendees (event_id, name, status, is_host)
    values (v_id, v_name, 'in', true) returning id into v_att;
  insert into public.attendee_devices values (v_att, public._hash(p_device));
  return jsonb_build_object('id', v_id, 'host_code', v_code, 'attendee_id', v_att);
end $$;

-- Only keys present in p are changed. "deadline": null turns the deadline off.
create function public.update_event(p_event text, p_code text, p jsonb) returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  e public.events;
  v_start timestamptz;
  v_end timestamptz;
begin
  perform public._need_host(p_event, p_code);
  select * into e from public.events where id = p_event for update;
  if not found then raise exception 'no_event'; end if;

  v_start := coalesce((p->>'starts_at')::timestamptz, e.starts_at);
  v_end   := coalesce((p->>'ends_at')::timestamptz, e.ends_at);

  update public.events set
    title     = case when p ? 'title'     then coalesce(public._clean(p->>'title', 120), title) else title end,
    place     = case when p ? 'place'     then public._clean(p->>'place', 200) else place end,
    cost_note = case when p ? 'cost_note' then public._clean(p->>'cost_note', 200) else cost_note end,
    notes     = case when p ? 'notes'     then public._clean(p->>'notes', 2000) else notes end,
    cap       = case when p ? 'cap'       then coalesce((p->>'cap')::int, 20) else cap end,
    deadline  = case when p ? 'deadline'  then nullif(p->>'deadline', '')::timestamptz else deadline end,
    cancelled = case when p ? 'cancelled' then (p->>'cancelled')::boolean else cancelled end,
    starts_at = v_start,
    ends_at   = v_end,
    -- Keep the first published value so the page can strike it through.
    old_starts_at = case
      when v_start = coalesce(e.old_starts_at, e.starts_at) then null
      when v_start <> e.starts_at then coalesce(e.old_starts_at, e.starts_at)
      else e.old_starts_at end,
    old_ends_at = case
      when v_end = coalesce(e.old_ends_at, e.ends_at) then null
      when v_end <> e.ends_at then coalesce(e.old_ends_at, e.ends_at)
      else e.old_ends_at end
  where id = p_event;
end $$;

create function public.delete_event(p_event text, p_code text) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public._is_master(p_code) then
    raise exception 'not_master' using errcode = '42501';
  end if;
  delete from public.events where id = p_event;
end $$;

-- ---------------------------------------------------------------- RSVP (guests)
-- Returns {result: ok | taken | closed, attendee_id}
create function public.rsvp(p_event text, p_name text, p_status text, p_device text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  e public.events;
  v_name text := public._clean(p_name, 40);
  a public.attendees;
begin
  if v_name is null then raise exception 'name_required'; end if;
  if p_status not in ('in','maybe','out') then raise exception 'bad_status'; end if;
  if p_device is null or char_length(p_device) < 16 then raise exception 'bad_device'; end if;
  select * into e from public.events where id = p_event;
  if not found then raise exception 'no_event'; end if;
  if e.cancelled or (e.deadline is not null and now() >= e.deadline) then
    return jsonb_build_object('result', 'closed');
  end if;

  select * into a from public.attendees where event_id = p_event and lower(name) = lower(v_name);
  if not found then
    insert into public.attendees (event_id, name, status)
      values (p_event, v_name, p_status) returning * into a;
    insert into public.attendee_devices values (a.id, public._hash(p_device));
    return jsonb_build_object('result', 'ok', 'attendee_id', a.id);
  end if;

  if exists (select 1 from public.attendee_devices
             where attendee_id = a.id and device_hash = public._hash(p_device)) then
    update public.attendees set status = p_status where id = a.id;
    return jsonb_build_object('result', 'ok', 'attendee_id', a.id);
  end if;
  return jsonb_build_object('result', 'taken', 'attendee_id', a.id);
end $$;

-- "Is this you?" -> Yes. Links this phone to the existing name.
-- After the deadline the phone is linked but the answer can't change.
create function public.claim_name(p_event text, p_name text, p_status text, p_device text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  e public.events;
  a public.attendees;
  v_open boolean;
begin
  if p_device is null or char_length(p_device) < 16 then raise exception 'bad_device'; end if;
  select * into e from public.events where id = p_event;
  if not found then raise exception 'no_event'; end if;
  select * into a from public.attendees
    where event_id = p_event and lower(name) = lower(public._clean(p_name, 40));
  if not found then raise exception 'no_name'; end if;
  insert into public.attendee_devices values (a.id, public._hash(p_device)) on conflict do nothing;
  v_open := not e.cancelled and (e.deadline is null or now() < e.deadline);
  if v_open and p_status in ('in','maybe','out') then
    update public.attendees set status = p_status where id = a.id;
  end if;
  return jsonb_build_object('result', case when v_open then 'ok' else 'closed' end,
                            'attendee_id', a.id, 'name', a.name);
end $$;

-- ---------------------------------------------------------------- guest list (host)
create function public.host_add_attendee(p_event text, p_code text, p_name text, p_status text) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare v uuid;
begin
  perform public._need_host(p_event, p_code);
  if p_status not in ('in','maybe','out') then raise exception 'bad_status'; end if;
  insert into public.attendees (event_id, name, status)
    values (p_event, coalesce(public._clean(p_name, 40), '?'), p_status) returning id into v;
  return v;
end $$;

-- p: {name, status, in_split}
create function public.host_update_attendee(p_event text, p_code text, p_id uuid, p jsonb) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  perform public._need_host(p_event, p_code);
  if p ? 'status' and (p->>'status') not in ('in','maybe','out') then raise exception 'bad_status'; end if;
  update public.attendees set
    name     = case when p ? 'name' then coalesce(public._clean(p->>'name', 40), name) else name end,
    status   = case when p ? 'status' then p->>'status' else status end,
    in_split = case when p ? 'in_split' then (p->>'in_split')::boolean else in_split end
  where id = p_id and event_id = p_event;
  if not found then raise exception 'no_attendee'; end if;
end $$;

create function public.host_remove_attendee(p_event text, p_code text, p_id uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  perform public._need_host(p_event, p_code);
  delete from public.attendees where id = p_id and event_id = p_event;
end $$;

-- Master only: forget every phone that claimed this name.
create function public.master_reset_claims(p_event text, p_code text, p_id uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public._is_master(p_code) then
    raise exception 'not_master' using errcode = '42501';
  end if;
  delete from public.attendee_devices d using public.attendees a
    where d.attendee_id = a.id and a.id = p_id and a.event_id = p_event;
end $$;

-- ---------------------------------------------------------------- expenses (host)
create function public._set_optouts(p_event text, p_expense uuid, p_optouts uuid[]) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  delete from public.expense_optouts where expense_id = p_expense;
  insert into public.expense_optouts (expense_id, attendee_id, event_id)
    select p_expense, a.id, p_event from public.attendees a
    where a.event_id = p_event and a.id = any(coalesce(p_optouts, '{}'));
end $$;
revoke execute on function public._set_optouts(text, uuid, uuid[]) from public, anon, authenticated;

create function public.add_expense(p_event text, p_code text, p_payer uuid, p_amount int,
                                   p_item text, p_logged_by text, p_optouts uuid[]) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare v uuid;
begin
  perform public._need_host(p_event, p_code);
  if not exists (select 1 from public.attendees where id = p_payer and event_id = p_event) then
    raise exception 'no_attendee';
  end if;
  insert into public.expenses (event_id, payer_id, amount, item, logged_by)
    values (p_event, p_payer, p_amount, public._clean(p_item, 200), public._clean(p_logged_by, 40))
    returning id into v;
  perform public._set_optouts(p_event, v, p_optouts);
  return v;
end $$;

create function public.update_expense(p_event text, p_code text, p_id uuid, p_payer uuid,
                                      p_amount int, p_item text, p_optouts uuid[]) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  perform public._need_host(p_event, p_code);
  if not exists (select 1 from public.attendees where id = p_payer and event_id = p_event) then
    raise exception 'no_attendee';
  end if;
  update public.expenses set payer_id = p_payer, amount = p_amount, item = public._clean(p_item, 200)
    where id = p_id and event_id = p_event;
  if not found then raise exception 'no_expense'; end if;
  perform public._set_optouts(p_event, p_id, p_optouts);
end $$;

create function public.delete_expense(p_event text, p_code text, p_id uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  perform public._need_host(p_event, p_code);
  delete from public.expenses where id = p_id and event_id = p_event;
end $$;

-- ---------------------------------------------------------------- settle-up (anyone)
create function public.mark_paid(p_event text, p_from uuid, p_to uuid, p_amount int) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare v uuid;
begin
  if p_amount is null or p_amount <= 0 then raise exception 'bad_amount'; end if;
  if (select count(*) from public.attendees where event_id = p_event and id in (p_from, p_to)) <> 2 then
    raise exception 'no_attendee';
  end if;
  insert into public.paid_marks (event_id, from_id, to_id, amount)
    values (p_event, p_from, p_to, p_amount)
    on conflict (event_id, from_id, to_id, amount) do update set created_at = now()
    returning id into v;
  return v;
end $$;

create function public.unmark_paid(p_event text, p_id uuid) returns void
language sql volatile security definer set search_path = public as $$
  delete from public.paid_marks where id = p_id and event_id = p_event;
$$;

-- ---------------------------------------------------------------- grants
grant execute on function
  public.check_code(text, text), public.check_master(text), public.get_host_code(text, text),
  public.create_event(jsonb, text, text), public.update_event(text, text, jsonb),
  public.delete_event(text, text), public.rsvp(text, text, text, text),
  public.claim_name(text, text, text, text),
  public.host_add_attendee(text, text, text, text),
  public.host_update_attendee(text, text, uuid, jsonb),
  public.host_remove_attendee(text, text, uuid),
  public.master_reset_claims(text, text, uuid),
  public.add_expense(text, text, uuid, int, text, text, uuid[]),
  public.update_expense(text, text, uuid, uuid, int, text, uuid[]),
  public.delete_expense(text, text, uuid),
  public.mark_paid(text, uuid, uuid, int), public.unmark_paid(text, uuid)
  to anon, authenticated;
