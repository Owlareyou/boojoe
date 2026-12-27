// Live database rule tests (runs against the real Supabase project with the
// public key, exactly like a guest's phone). Run: node --test tests/db.test.mjs
// Needs MASTER-LINK.txt (git-ignored) to clean up the events it creates.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY } from '../docs/config.js';

const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });
const MASTER = fs.readFileSync(new URL('../MASTER-LINK.txt', import.meta.url), 'utf8').match(/#master=([\w-]+)/)[1];
const dev = () => crypto.randomUUID() + crypto.randomUUID();
const hour = 3600e3;
const made = [];

async function rpc(fn, args) {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}
async function newEvent(extra = {}) {
  const hostDev = dev();
  const r = await rpc('create_event', {
    p: { title: 'TEST rules', starts_at: new Date(Date.now() + 24 * hour).toISOString(),
         ends_at: new Date(Date.now() + 27 * hour).toISOString(), ...extra },
    p_host_name: 'Host', p_device: hostDev });
  made.push(r.id);
  return { ...r, hostDev };
}

test.after(async () => { for (const id of made) await rpc('delete_event', { p_event: id, p_code: MASTER }); });

test('create event: host is an "in" attendee; host code is not readable', async () => {
  const e = await newEvent();
  const { data: atts } = await sb.from('attendees').select('*').eq('event_id', e.id);
  assert.equal(atts.length, 1);
  assert.equal(atts[0].is_host, true);
  assert.equal(atts[0].status, 'in');
  const hosts = await sb.from('event_hosts').select('*');
  assert.ok(hosts.error || hosts.data.length === 0, 'event_hosts must not be readable');
  const devs = await sb.from('attendee_devices').select('*');
  assert.ok(devs.error || devs.data.length === 0, 'attendee_devices must not be readable');
  assert.equal(await rpc('check_code', { p_event: e.id, p_code: e.host_code }), 'host');
  assert.equal(await rpc('check_code', { p_event: e.id, p_code: 'wrong' }), null);
  assert.equal(await rpc('check_code', { p_event: e.id, p_code: MASTER }), 'master');
});

test('guests cannot write tables directly', async () => {
  const e = await newEvent();
  await sb.from('events').update({ title: 'hacked' }).eq('id', e.id);
  await sb.from('attendees').insert({ event_id: e.id, name: 'Sneaky', status: 'in' });
  await sb.from('events').delete().eq('id', e.id);
  const { data: ev } = await sb.from('events').select('*').eq('id', e.id).single();
  assert.equal(ev.title, 'TEST rules');
  const { data: atts } = await sb.from('attendees').select('name').eq('event_id', e.id);
  assert.deepEqual(atts.map(a => a.name), ['Host']);
});

test('guests cannot call host or master functions', async () => {
  const e = await newEvent();
  const { data: [host] } = await sb.from('attendees').select('id').eq('event_id', e.id);
  for (const [fn, args] of [
    ['update_event', { p_event: e.id, p_code: 'nope', p: { title: 'x' } }],
    ['update_event', { p_event: e.id, p_code: null, p: { title: 'x' } }],
    ['add_expense', { p_event: e.id, p_code: 'nope', p_payer: host.id, p_amount: 100, p_item: 'x', p_logged_by: 'x', p_optouts: [] }],
    ['host_remove_attendee', { p_event: e.id, p_code: 'nope', p_id: host.id }],
    ['delete_event', { p_event: e.id, p_code: e.host_code }],          // host can't delete; master only
    ['get_host_code', { p_event: e.id, p_code: e.host_code }],
    ['master_reset_claims', { p_event: e.id, p_code: e.host_code, p_id: host.id }],
  ]) {
    const { error } = await sb.rpc(fn, args);
    assert.ok(error, `${fn} should be refused`);
  }
  for (const fn of ['_is_master', '_is_host', '_rand', '_set_optouts']) {
    const { error } = await sb.rpc(fn, {});
    assert.ok(error, `${fn} must not be callable`);
  }
});

test('host code from another event is refused', async () => {
  const a = await newEvent();
  const b = await newEvent();
  const { error } = await sb.rpc('update_event', { p_event: a.id, p_code: b.host_code, p: { title: 'x' } });
  assert.ok(error);
});

test('RSVP, unique names, "Is this you?" claim, master reset', async () => {
  const e = await newEvent();
  const amy = dev(), other = dev();
  let r = await rpc('rsvp', { p_event: e.id, p_name: 'Amy', p_status: 'maybe', p_device: amy });
  assert.equal(r.result, 'ok');
  r = await rpc('rsvp', { p_event: e.id, p_name: 'Amy', p_status: 'in', p_device: amy });
  assert.equal(r.result, 'ok');
  r = await rpc('rsvp', { p_event: e.id, p_name: '  amy ', p_status: 'out', p_device: other });
  assert.equal(r.result, 'taken', 'same name, other phone, any case');
  r = await rpc('claim_name', { p_event: e.id, p_name: 'amy', p_status: 'out', p_device: other });
  assert.equal(r.result, 'ok');
  const { data: [row] } = await sb.from('attendees').select('*').eq('event_id', e.id).eq('name', 'Amy');
  assert.equal(row.status, 'out');
  await rpc('master_reset_claims', { p_event: e.id, p_code: MASTER, p_id: row.id });
  r = await rpc('rsvp', { p_event: e.id, p_name: 'Amy', p_status: 'in', p_device: other });
  assert.equal(r.result, 'taken', 'after reset the phone must claim again');
});

test('deadline closes guest answers but not the host', async () => {
  const e = await newEvent();
  const g = dev();
  const r0 = await rpc('rsvp', { p_event: e.id, p_name: 'Bo', p_status: 'in', p_device: g });
  await rpc('update_event', { p_event: e.id, p_code: e.host_code, p: { deadline: new Date(Date.now() - 1000).toISOString() } });
  let r = await rpc('rsvp', { p_event: e.id, p_name: 'Bo', p_status: 'out', p_device: g });
  assert.equal(r.result, 'closed');
  r = await rpc('rsvp', { p_event: e.id, p_name: 'Newbie', p_status: 'in', p_device: dev() });
  assert.equal(r.result, 'closed');
  await rpc('host_update_attendee', { p_event: e.id, p_code: e.host_code, p_id: r0.attendee_id, p: { status: 'out' } });
  const { data: [bo] } = await sb.from('attendees').select('status').eq('id', r0.attendee_id);
  assert.equal(bo.status, 'out');
  await rpc('update_event', { p_event: e.id, p_code: e.host_code, p: { deadline: null } });
  r = await rpc('rsvp', { p_event: e.id, p_name: 'Bo', p_status: 'maybe', p_device: g });
  assert.equal(r.result, 'ok', 'turning the deadline off reopens');
});

test('changed time keeps the original for strike-through; cancel', async () => {
  const e = await newEvent();
  const { data: before } = await sb.from('events').select('*').eq('id', e.id).single();
  const later = new Date(Date.parse(before.starts_at) + hour).toISOString();
  await rpc('update_event', { p_event: e.id, p_code: e.host_code, p: { starts_at: later } });
  let { data: ev } = await sb.from('events').select('*').eq('id', e.id).single();
  assert.equal(Date.parse(ev.old_starts_at), Date.parse(before.starts_at));
  assert.equal(ev.old_ends_at, null);
  await rpc('update_event', { p_event: e.id, p_code: e.host_code, p: { starts_at: before.starts_at, cancelled: true } });
  ({ data: ev } = await sb.from('events').select('*').eq('id', e.id).single());
  assert.equal(ev.old_starts_at, null, 'changing back clears the tag');
  assert.equal(ev.cancelled, true);
  const r = await rpc('rsvp', { p_event: e.id, p_name: 'Late', p_status: 'in', p_device: dev() });
  assert.equal(r.result, 'closed');
});

test('expenses, opt-outs, paid marks', async () => {
  const e = await newEvent();
  const { data: [host] } = await sb.from('attendees').select('id').eq('event_id', e.id);
  const { attendee_id: amy } = await rpc('rsvp', { p_event: e.id, p_name: 'Amy', p_status: 'in', p_device: dev() });
  const x = await rpc('add_expense', { p_event: e.id, p_code: e.host_code, p_payer: host.id, p_amount: 900,
    p_item: 'BBQ', p_logged_by: 'Host', p_optouts: [amy] });
  let { data: outs } = await sb.from('expense_optouts').select('*').eq('expense_id', x);
  assert.equal(outs.length, 1);
  await rpc('update_expense', { p_event: e.id, p_code: e.host_code, p_id: x, p_payer: amy, p_amount: 1000, p_item: 'BBQ', p_optouts: [] });
  ({ data: outs } = await sb.from('expense_optouts').select('*').eq('expense_id', x));
  assert.equal(outs.length, 0);
  const m = await rpc('mark_paid', { p_event: e.id, p_from: host.id, p_to: amy, p_amount: 500 });
  assert.ok(m);
  await rpc('unmark_paid', { p_event: e.id, p_id: m });
  const { data: marks } = await sb.from('paid_marks').select('*').eq('event_id', e.id);
  assert.equal(marks.length, 0);
  // master can do host things on someone else's event, and get the host link
  assert.equal(await rpc('get_host_code', { p_event: e.id, p_code: MASTER }), e.host_code);
  await rpc('delete_expense', { p_event: e.id, p_code: MASTER, p_id: x });
});

test('receipt photos: host uploads, wrong code refused, delete + sweep', async () => {
  const e = await newEvent();
  const { data: [host] } = await sb.from('attendees').select('id').eq('event_id', e.id);
  const x = await rpc('add_expense', { p_event: e.id, p_code: e.host_code, p_payer: host.id, p_amount: 300,
    p_item: 'snacks', p_logged_by: 'Host', p_optouts: [] });
  // smallest valid JPEG
  const jpg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
  const call = async (fields, file) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.append(k, v);
    if (file) f.append('file', new Blob([file], { type: 'image/jpeg' }), 'r.jpg');
    const res = await fetch(`${SUPABASE_URL}/functions/v1/upload-receipt`, {
      method: 'POST', body: f, headers: { apikey: SUPABASE_KEY } });
    return { status: res.status, body: await res.json() };
  };
  let r = await call({ action: 'upload', event: e.id, code: 'wrong', expense: x }, jpg);
  assert.equal(r.status, 403);
  r = await call({ action: 'upload', event: e.id, code: e.host_code, expense: x }, jpg);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const pub = await fetch(`${SUPABASE_URL}/storage/v1/object/public/receipts/${r.body.path}`);
  assert.equal(pub.status, 200, 'photo is viewable');
  const { data: recs } = await sb.from('receipts').select('*').eq('expense_id', x);
  assert.equal(recs.length, 1);
  r = await call({ action: 'delete', event: e.id, code: 'wrong', receipt: recs[0].id });
  assert.equal(r.status, 403);
  // a second photo, then delete the expense and sweep: the file must go
  r = await call({ action: 'upload', event: e.id, code: e.host_code, expense: x }, jpg);
  const path2 = r.body.path;
  r = await call({ action: 'delete', event: e.id, code: e.host_code, receipt: recs[0].id });
  assert.equal(r.status, 200);
  await rpc('delete_expense', { p_event: e.id, p_code: e.host_code, p_id: x });
  r = await call({ action: 'sweep', event: e.id, code: e.host_code });
  assert.equal(r.body.removed, 1);
  const gone = await fetch(`${SUPABASE_URL}/storage/v1/object/public/receipts/${path2}`);
  assert.notEqual(gone.status, 200);
});

test('who can add participants: anyone by default, also after the end; host-only when set', async () => {
  const e = await newEvent({ starts_at: new Date(Date.now() - 5 * hour).toISOString(),
                             ends_at: new Date(Date.now() - 2 * hour).toISOString(),
                             deadline: new Date(Date.now() - 6 * hour).toISOString() });
  const { data: ev } = await sb.from('events').select('who_adds').eq('id', e.id).single();
  assert.equal(ev.who_adds, 'anyone', 'default');
  let r = await rpc('add_participant', { p_event: e.id, p_name: 'Late Larry', p_status: 'in' });
  assert.equal(r.result, 'ok', 'a guest can add someone after the deadline and the end');
  r = await rpc('add_participant', { p_event: e.id, p_name: 'late larry', p_status: 'in' });
  assert.equal(r.result, 'taken');
  // the added name isn't tied to a phone: the friend claims it with "Is this you?"
  r = await rpc('rsvp', { p_event: e.id, p_name: 'Late Larry', p_status: 'in', p_device: dev() });
  assert.notEqual(r.result, 'ok');

  await assert.rejects(rpc('update_event', { p_event: e.id, p_code: 'nope', p: { who_adds: 'host' } }));
  await rpc('update_event', { p_event: e.id, p_code: e.host_code, p: { who_adds: 'host' } });
  r = await rpc('add_participant', { p_event: e.id, p_name: 'Sneaky', p_status: 'in' });
  assert.equal(r.result, 'not_allowed');
  r = await rpc('add_participant', { p_event: e.id, p_name: 'Sneaky', p_status: 'in', p_code: 'wrong' });
  assert.equal(r.result, 'not_allowed');
  r = await rpc('add_participant', { p_event: e.id, p_name: 'Host Friend', p_status: 'in', p_code: e.host_code });
  assert.equal(r.result, 'ok', 'host still can');
  const { data: names } = await sb.from('attendees').select('name').eq('event_id', e.id);
  assert.deepEqual(names.map(n => n.name).sort(), ['Host', 'Host Friend', 'Late Larry']);
});

test('create_event can start host-only', async () => {
  const e = await newEvent({ who_adds: 'host' });
  const { data: ev } = await sb.from('events').select('who_adds').eq('id', e.id).single();
  assert.equal(ev.who_adds, 'host');
});
