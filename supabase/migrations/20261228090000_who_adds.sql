-- Who can add participants: 'anyone' with the link (default) or 'host' only.
-- Adding works at any time, also after the deadline and after the event ended,
-- so a forgotten or late friend can still be put into the split.
alter table public.events
  add column who_adds text not null default 'anyone' check (who_adds in ('anyone', 'host'));

create or replace function public.create_event(p jsonb, p_host_name text, p_device text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_id text;
  v_code text := public._rand(32);
  v_att uuid;
  v_name text := public._clean(p_host_name, 40);
begin
  if v_name is null then raise exception 'name_required'; end if;
  if p_device is null or char_length(p_device) < 16 then raise exception 'bad_device'; end if;
  if coalesce(p->>'who_adds', 'anyone') not in ('anyone', 'host') then raise exception 'bad_who_adds'; end if;
  loop
    v_id := public._rand(8);
    exit when not exists (select 1 from public.events where id = v_id);
  end loop;
  insert into public.events (id, title, starts_at, ends_at, place, cost_note, notes, cap, deadline, who_adds)
  values (
    v_id,
    public._clean(p->>'title', 120),
    (p->>'starts_at')::timestamptz,
    (p->>'ends_at')::timestamptz,
    public._clean(p->>'place', 200),
    public._clean(p->>'cost_note', 200),
    public._clean(p->>'notes', 2000),
    coalesce((p->>'cap')::int, 20),
    nullif(p->>'deadline', '')::timestamptz,
    coalesce(p->>'who_adds', 'anyone')
  );
  insert into public.event_hosts (event_id, host_code) values (v_id, v_code);
  insert into public.attendees (event_id, name, status, is_host)
    values (v_id, v_name, 'in', true) returning id into v_att;
  insert into public.attendee_devices values (v_att, public._hash(p_device));
  return jsonb_build_object('id', v_id, 'host_code', v_code, 'attendee_id', v_att);
end $$;

create or replace function public.update_event(p_event text, p_code text, p jsonb) returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  e public.events;
  v_start timestamptz;
  v_end timestamptz;
begin
  perform public._need_host(p_event, p_code);
  if p ? 'who_adds' and (p->>'who_adds') not in ('anyone', 'host') then raise exception 'bad_who_adds'; end if;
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
    who_adds  = case when p ? 'who_adds'  then p->>'who_adds' else who_adds end,
    starts_at = v_start,
    ends_at   = v_end,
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

-- Add someone else to the list (a late or forgotten friend). Anyone may when
-- who_adds = 'anyone'; otherwise only the host or master (pass p_code).
-- The new name isn't tied to any phone, so the friend can claim it later
-- with "Is this you?". Returns {result: ok | taken | not_allowed, attendee_id}.
create function public.add_participant(p_event text, p_name text, p_status text, p_code text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  e public.events;
  v_name text := public._clean(p_name, 40);
  v uuid;
begin
  if v_name is null then raise exception 'name_required'; end if;
  if p_status not in ('in','maybe','out') then raise exception 'bad_status'; end if;
  select * into e from public.events where id = p_event;
  if not found then raise exception 'no_event'; end if;
  if e.who_adds <> 'anyone' and not public._is_host(p_event, p_code) then
    return jsonb_build_object('result', 'not_allowed');
  end if;
  select id into v from public.attendees where event_id = p_event and lower(name) = lower(v_name);
  if found then return jsonb_build_object('result', 'taken', 'attendee_id', v); end if;
  insert into public.attendees (event_id, name, status)
    values (p_event, v_name, p_status) returning id into v;
  return jsonb_build_object('result', 'ok', 'attendee_id', v);
end $$;

grant execute on function public.add_participant(text, text, text, text) to anon, authenticated;
