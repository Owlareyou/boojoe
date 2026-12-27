// End-to-end test at phone size (390px) against the real Supabase project.
//   node tests/e2e.mjs                 (site served at http://127.0.0.1:8765/)
//   BASE=https://owlareyou.github.io/boojoe/ node tests/e2e.mjs
//   SHOTS=/some/folder node tests/e2e.mjs   saves screenshots there
// Needs MASTER-LINK.txt (git-ignored) for the master steps and cleanup.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY } from '../docs/config.js';

const BASE = process.env.BASE || 'http://127.0.0.1:8765/';
const SHOTS = process.env.SHOTS || null;
const MASTER = fs.readFileSync(new URL('../MASTER-LINK.txt', import.meta.url), 'utf8').match(/#master=([\w-]+)/)[1];
const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });
const made = new Set();
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = n => new Date(Date.now() + n * 864e5);

const browser = await chromium.launch();
const errors = [];
async function phone(lang = 'zh') {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1,
    isMobile: true, hasTouch: true, acceptDownloads: true });
  await ctx.addInitScript(l => { if (!localStorage.getItem('bj.lang')) localStorage.setItem('bj.lang', l); }, lang);
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(String(e)));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  return p;
}
const shot = async (p, name) => SHOTS && p.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
const text = (p, sel) => p.locator(sel).innerText();
let step = 0;
const ok = msg => console.log(`  ✔ ${++step}. ${msg}`);

// a real JPEG to upload, made by the browser
async function makeJpeg(p) {
  const b64 = await p.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 2400; c.height = 1800;
    const g = c.getContext('2d'); g.fillStyle = '#d9a23a'; g.fillRect(0, 0, 2400, 1800);
    g.fillStyle = '#b4462b'; g.font = 'bold 300px sans-serif'; g.fillText('NT$1000', 300, 1000);
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  });
  const f = path.join(process.env.TMPDIR || '/tmp', `boojoe-receipt-${Date.now()}.jpg`);
  fs.writeFileSync(f, Buffer.from(b64, 'base64'));
  return f;
}

try {
  console.log(`BooJoe e2e against ${BASE}`);
  // ---------------------------------------------------------------- host creates
  const host = await phone();
  await host.goto(BASE);
  await host.waitForSelector('[data-t=new-event]');
  await shot(host, '01-hub');
  await host.click('[data-t=new-event]');
  await host.fill('[data-t=f-title]', 'TEST 跨年烤肉');
  await host.fill('[data-t=f-date]', ymd(day(3)));
  await host.fill('[data-t=f-start]', '18:00');
  await host.fill('[data-t=f-end]', '21:00');
  await host.fill('[data-t=f-place]', '河濱公園');
  await host.fill('[data-t=f-cost]', '每人 500 左右');
  await host.fill('[data-t=f-host-name]', '阿杰');
  await shot(host, '02-new-event');
  await host.click('[data-t=f-submit]');
  await host.waitForSelector('[data-t=created]');
  const id = new URL(host.url()).searchParams.get('e');
  made.add(id);
  const hostLink = await host.inputValue('[data-t=host-link]');
  const hostCode = hostLink.split('#host=')[1];
  assert.ok(hostCode && hostCode.length >= 32, 'host link has a long code');
  assert.ok(!host.url().includes('#'), 'no secret left in the address bar');
  assert.equal(await text(host, '[data-t=headcount]'), '1 / 20 人');
  assert.match(await text(host, '[data-t=list-in]'), /阿杰/);
  await shot(host, '03-created');
  ok('host creates an event, is on the list, gets a host link');

  // ---------------------------------------------------------------- guests
  const amy = await phone();
  await amy.goto(`${BASE}?e=${id}`);
  await amy.waitForSelector('[data-t=rsvp]');
  assert.equal(await amy.locator('[data-t=host-tools]').count(), 0, 'guests see no host tools');
  assert.equal(await amy.locator('[data-t=tab-money]').count(), 0, 'no money tab before the end for guests');
  await amy.fill('[data-t=rsvp-name]', 'Amy');
  await amy.click('[data-t=rsvp-in]');
  await amy.waitForSelector('[data-t=flash]');
  assert.match(await text(amy, '[data-t=me]'), /Amy/);
  assert.equal(await text(amy, '[data-t=headcount]'), '2 / 20 人');
  await amy.click('[data-t=rsvp-maybe]');
  await amy.waitForSelector('[data-t=list-maybe]');
  assert.match(await text(amy, '[data-t=list-maybe]'), /Amy/);
  assert.equal(await text(amy, '[data-t=headcount]'), '2 / 20 人', 'maybes count');
  await amy.reload();
  await amy.waitForSelector('[data-t=me]');
  assert.equal(await amy.getAttribute('[data-t=rsvp-maybe]', 'class'), 'on', 'phone remembers the answer');
  await shot(amy, '04-guest-rsvp');
  ok('guest RSVPs, changes to Maybe, phone remembers them');

  const amyL = await phone();
  await amyL.goto(`${BASE}?e=${id}`);
  await amyL.waitForSelector('[data-t=rsvp]');
  await amyL.fill('[data-t=rsvp-name]', 'amy');
  await amyL.click('[data-t=rsvp-in]');
  await amyL.waitForSelector('[data-t=taken]');
  await shot(amyL, '05-is-this-you');
  await amyL.click('[data-t=claim-no]');
  await amyL.waitForSelector('[data-t=hint]');
  await amyL.fill('[data-t=rsvp-name]', 'Amy L');
  await amyL.click('[data-t=rsvp-in]');
  await amyL.waitForSelector('[data-t=me]');
  assert.match(await text(amyL, '[data-t=me]'), /Amy L/);
  ok('taken name asks "Is this you?"; No lets them pick "Amy L"');

  const amyNewPhone = await phone();
  await amyNewPhone.goto(`${BASE}?e=${id}`);
  await amyNewPhone.waitForSelector('[data-t=rsvp]');
  await amyNewPhone.fill('[data-t=rsvp-name]', 'Amy');
  await amyNewPhone.click('[data-t=rsvp-in]');
  await amyNewPhone.waitForSelector('[data-t=taken]');
  await amyNewPhone.click('[data-t=claim-yes]');
  await amyNewPhone.waitForSelector('[data-t=me]');
  assert.match(await text(amyNewPhone, '[data-t=list-in]'), /Amy\b/);
  ok('Yes claims the name on a new phone and applies the answer');

  const bob = await phone('en');
  await bob.goto(`${BASE}?e=${id}`);
  await bob.waitForSelector('[data-t=rsvp]');
  await bob.fill('[data-t=rsvp-name]', 'Bob');
  await bob.click('[data-t=rsvp-out]');
  await bob.waitForSelector('[data-t=list-out]');
  assert.match(await text(bob, '[data-t=rsvp]'), /Are you coming/);
  ok('English phone RSVPs "Can\'t make it"');

  // ---------------------------------------------------------------- guest can't do host things
  const refused = await amy.evaluate(async ({ url, key, id }) => {
    const call = (fn, body) => fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST',
      headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.status);
    const direct = await fetch(`${url}/rest/v1/events?id=eq.${id}`, { method: 'PATCH',
      headers: { apikey: key, 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify({ title: 'hacked' }) }).then(async r => ({ s: r.status, b: await r.text() }));
    return {
      update: await call('update_event', { p_event: id, p_code: 'guess', p: { title: 'hacked' } }),
      del: await call('delete_event', { p_event: id, p_code: 'guess' }),
      hosts: await fetch(`${url}/rest/v1/event_hosts?select=*`, { headers: { apikey: key } }).then(r => r.status),
      direct,
    };
  }, { url: SUPABASE_URL, key: SUPABASE_KEY, id });
  assert.ok(refused.update >= 400 && refused.del >= 400, JSON.stringify(refused));
  assert.ok(refused.hosts >= 400, 'host codes unreadable');
  assert.ok(refused.direct.s >= 400 || refused.direct.b === '[]', 'direct table write refused');
  const { data: still } = await sb.from('events').select('title').eq('id', id).single();
  assert.equal(still.title, 'TEST 跨年烤肉');
  ok('a guest trying host writes is refused (functions, direct table write, host codes)');

  // ---------------------------------------------------------------- host edits
  await host.reload();
  await host.waitForSelector('[data-t=host-tools]');
  await host.click('[data-t=host-tools] > summary');
  await host.click('[data-t=sub-editDetails] > summary');
  await host.fill('[data-t=edit-form] [data-t=f-start]', '19:00');
  await host.fill('[data-t=edit-form] [data-t=f-cap]', '2');
  await host.click('[data-t=edit-form] [data-t=f-submit]');
  await host.waitForSelector('[data-t=tag-updated]');
  await amy.reload();
  await amy.waitForSelector('[data-t=tag-updated]');
  assert.match(await text(amy, '[data-t=ev-when]'), /19:00/);
  assert.match(await text(amy, '[data-t=ev-was]'), /18:00/);
  assert.equal(await text(amy, '[data-t=headcount]'), '3 / 2 人', 'soft limit shows over count');
  await shot(amy, '06-updated-over-cap');
  ok('changed time shows Updated + struck-through original; over the soft limit still allowed');

  await host.click('[data-t=sub-editDetails] > summary').catch(() => {});
  if (!(await host.locator('[data-t=edit-form]').isVisible())) await host.click('[data-t=sub-editDetails] > summary');
  await host.check('[data-t=edit-form] [data-t=f-use-deadline]');
  const past = new Date(Date.now() - 60e3);
  await host.fill('[data-t=edit-form] [data-t=f-deadline]', `${ymd(past)}T${pad(past.getHours())}:${pad(past.getMinutes())}`);
  await host.click('[data-t=edit-form] [data-t=f-submit]');
  await host.waitForSelector('[data-t=deadline]');
  await amyL.reload();
  await amyL.waitForSelector('[data-t=closed]');
  ok('deadline passed: guests see sign-ups closed');

  await host.click('[data-t=sub-guestList] > summary');
  const bobRow = host.locator('[data-t=guest-row]', { has: host.locator('input[value="Bob"]') });
  await bobRow.locator('[data-t=g-status]').selectOption('maybe');
  await host.waitForFunction(() => /Bob/.test(document.querySelector('[data-t=list-maybe]')?.innerText || ''));
  await host.fill('[data-t=g-add-name]', '小明');
  await host.click('[data-t=g-add]');
  await host.waitForFunction(() => /小明/.test(document.querySelector('[data-t=list-in]')?.innerText || ''));
  await shot(host, '07-host-tools');
  ok('after the deadline the host can still edit the list (status change, add guest)');

  // calendar
  await amy.click('[data-t=cal-link]');
  await amy.waitForSelector('[data-t=cal-menu]:not([hidden])');
  const [dl] = await Promise.all([amy.waitForEvent('download'), amy.click('[data-t=cal-ics]')]);
  const ics = fs.readFileSync(await dl.path(), 'utf8');
  assert.match(ics, /BEGIN:VEVENT/);
  assert.match(ics, /SUMMARY:TEST 跨年烤肉/);
  assert.match(ics, /DTSTART:\d{8}T\d{6}Z/);
  assert.match(await amy.getAttribute('[data-t=cal-google]', 'href'), /calendar\.google\.com.*action=TEMPLATE/);
  ok('Add to calendar: .ics downloads with the event; Google Calendar link');

  // ---------------------------------------------------------------- event ends -> money view
  await host.click('[data-t=sub-editDetails] > summary').catch(() => {});
  if (!(await host.locator('[data-t=edit-form]').isVisible())) await host.click('[data-t=sub-editDetails] > summary');
  await host.fill('[data-t=edit-form] [data-t=f-date]', ymd(day(-1)));
  await host.uncheck('[data-t=edit-form] [data-t=f-use-deadline]');
  await host.click('[data-t=edit-form] [data-t=f-submit]');
  await host.waitForSelector('[data-t=spending]');
  ok('after the end time the page opens on the money view');

  const jpg = await makeJpeg(host);
  await host.click('[data-t=add-expense]');
  await host.fill('[data-t=x-amount]', '1000');
  await host.fill('[data-t=x-item]', '烤肉食材');
  await host.setInputFiles('[data-t=x-photos]', jpg);
  await host.click('[data-t=x-save]');
  await host.waitForSelector('[data-t=thumb] img');
  await host.click('[data-t=add-expense]');
  await host.selectOption('[data-t=x-payer]', { label: 'Amy' });
  await host.fill('[data-t=x-amount]', '300');
  await host.fill('[data-t=x-item]', '飲料');
  await host.locator('[data-t=expense-form] label.check', { hasText: 'Amy L' }).locator('input').check();
  await host.click('[data-t=x-save]');
  await host.waitForFunction(() => document.querySelectorAll('[data-t=expense]').length === 2);
  assert.equal(await text(host, '[data-t=total]'), 'NT$1,300');
  // in the split: 阿杰(host, in), Amy(in), Amy L(in), Bob(maybe), 小明(in) = 5
  // 1000/5 = 200 each; 300 over 4 (not Amy L) = 75 each
  const shares = await host.$$eval('[data-t=share-row]', rows => rows.map(r => r.innerText.replace(/\s+/g, ' ')));
  assert.equal(shares.length, 5);
  assert.ok(shares.some(s => /Amy L .*NT\$200/.test(s)), shares.join(' | '));
  assert.ok(shares.some(s => /^Amy .*NT\$275/.test(s)), shares.join(' | '));
  await shot(host, '08-money-host');
  ok('host logs two expenses (one with a receipt photo, one with an opt-out); shares are right');

  // receipt photo was shrunk on the phone
  const { data: recs } = await sb.from('receipts').select('path').eq('event_id', id);
  const img = await fetch(`${SUPABASE_URL}/storage/v1/object/public/receipts/${recs[0].path}`);
  const buf = Buffer.from(await img.arrayBuffer());
  let i = 2, w = 0;
  while (i < buf.length) { // read JPEG SOF for the width
    const m = buf[i + 1], len = buf.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xc2) { w = buf.readUInt16BE(i + 7); break; }
    i += 2 + len;
  }
  assert.equal(w, 1600, 'photo shrunk to 1600px wide');
  ok('receipt photo is shrunk to 1600px JPEG before upload');

  // no-show
  const xiaoming = host.locator('[data-t=share-row]', { hasText: '小明' });
  await xiaoming.locator('[data-t=in-split]').uncheck();
  await host.waitForFunction(() => document.querySelectorAll('[data-t=share-row].off').length === 1);
  const after = await host.$$eval('[data-t=share-row]', rows => rows.map(r => r.innerText.replace(/\s+/g, ' ')));
  // 1000/4 = 250; 300/3 = 100 -> Amy L 250, others 350
  assert.ok(after.some(s => /Amy L .*NT\$250/.test(s)), after.join(' | '));
  ok('unticking a no-show takes them out of the split');

  // a guest adds a forgotten friend after the event ended (default: anyone can)
  await bob.reload();
  await bob.waitForSelector('[data-t=split]');
  await bob.click('[data-t=add-person-split]');
  await bob.fill('[data-t=ap-name-split]', 'Forgotten Fay');
  await bob.click('[data-t=ap-add-split]');
  await bob.waitForFunction(() => /Forgotten Fay/.test(document.querySelector('[data-t=split]')?.innerText || ''));
  ok('after the end, a guest adds a forgotten friend and they join the split');
  await host.reload();
  await host.waitForSelector('[data-t=split]');
  await host.locator('[data-t=share-row]', { hasText: 'Forgotten Fay' }).locator('[data-t=in-split]').uncheck();
  await host.waitForFunction(() => document.querySelectorAll('[data-t=share-row].off').length === 2);

  // guest settles up
  await amy.reload();
  await amy.waitForSelector('[data-t=settle]');
  assert.equal(await amy.locator('[data-t=tab-money]').getAttribute('class'), 'on');
  const lines = await amy.$$eval('[data-t=line-text]', l => l.map(x => x.innerText));
  assert.ok(lines.length >= 1);
  await shot(amy, '09-money-guest');
  await amy.locator('[data-t=not-yet]').first().click();
  assert.equal(await amy.locator('[data-t=line].done').count(), 0, '"Not paid yet" changes nothing');
  await amy.locator('[data-t=paid]').first().click();
  await amy.waitForSelector('[data-t=line].done');
  await amy.locator('[data-t=undo]').first().click();
  await amy.waitForFunction(() => !document.querySelector('[data-t=line].done'));
  await amy.locator('[data-t=paid]').first().click();
  await amy.waitForSelector('[data-t=line].done');
  await shot(amy, '10-paid');
  ok('anyone can tap Paid (crossed off), Undo, Paid again; "Not paid yet" does nothing');

  await amy.locator('[data-t=thumb]').first().click();
  await amy.waitForSelector('[data-t=zoom] img');
  await shot(amy, '11-zoom');
  await amy.click('[data-t=zoom]');
  ok('receipt thumbnail opens tap-to-zoom');

  // hub
  await amy.goto(BASE);
  await amy.waitForSelector('[data-t=past]');
  await amy.click('[data-t=past] > summary');
  const card = amy.locator(`[data-t=event-card][href="?e=${id}"]`);
  assert.match(await card.innerText(), /筆未付/);
  assert.match(await card.innerText(), /6 人參加/);
  await shot(amy, '12-hub-past');
  ok('home hub lists the past event with "N unpaid" and the count');

  // language toggle
  await amy.click('#lang');
  await amy.waitForSelector('text=Past events');
  await amy.reload();
  await amy.waitForSelector('text=Past events');
  assert.equal(await amy.evaluate(() => document.documentElement.lang), 'en');
  ok('中/EN toggle switches and is remembered on the phone');

  // ---------------------------------------------------------------- auto-flip
  const { data: flip } = await sb.rpc('create_event', {
    p: { title: 'TEST auto flip', starts_at: new Date(Date.now() - 3600e3).toISOString(),
         ends_at: new Date(Date.now() + 12e3).toISOString() },
    p_host_name: 'H', p_device: crypto.randomUUID() + crypto.randomUUID() });
  made.add(flip.id);
  const flipper = await phone();
  await flipper.goto(`${BASE}?e=${flip.id}`);
  await flipper.waitForSelector('[data-t=rsvp]');
  await flipper.waitForSelector('[data-t=spending]', { timeout: 30e3 });
  ok('the open page flips to the money view by itself at the end time');

  // ---------------------------------------------------------------- cancel
  const { data: cx } = await sb.rpc('create_event', {
    p: { title: 'TEST cancel me', starts_at: day(5).toISOString(), ends_at: day(5.1).toISOString(), who_adds: 'host' },
    p_host_name: 'H', p_device: crypto.randomUUID() + crypto.randomUUID() });
  made.add(cx.id);
  const guestC = await phone();
  await guestC.goto(`${BASE}?e=${cx.id}`);
  await guestC.waitForSelector('[data-t=who]');
  assert.equal(await guestC.locator('[data-t=add-person-who]').count(), 0, 'host-only: guests get no add button');
  ok('when the host picks "only the host", guests cannot add people');
  const hc = await phone();
  await hc.goto(`${BASE}?e=${cx.id}#host=${cx.host_code}`);
  await hc.waitForSelector('[data-t=host-tools]');
  await hc.click('[data-t=host-tools] > summary');
  await hc.click('[data-t=cancel-event]');
  await hc.click('[data-t=cancel-event]');
  await hc.waitForSelector('[data-t=tag-cancelled]');
  await hc.goto(BASE);
  const ccard = hc.locator(`[data-t=event-card][href="?e=${cx.id}"]`);
  assert.match(await ccard.innerText(), /已取消/);
  ok('cancelled event stays up with a Cancelled tag (two-tap, no dialog)');

  // ---------------------------------------------------------------- master link
  const jing = await phone();
  await jing.goto(`${BASE}#master=${MASTER}`);
  await jing.waitForSelector('[data-t=master-bar]');
  assert.ok(!jing.url().includes('master='), 'master code removed from the address bar');
  await jing.goto(`${BASE}?e=${id}`);
  await jing.waitForSelector('[data-t=host-tools]');
  await jing.click('[data-t=host-tools] > summary');
  await jing.click('[data-t=show-host-link]');
  await jing.waitForSelector('[data-t=host-link]');
  assert.equal((await jing.inputValue('[data-t=host-link]')).split('#host=')[1], hostCode);
  await jing.click('[data-t=sub-guestList] > summary');
  const amyRow = jing.locator('[data-t=guest-row]', { has: jing.locator('input[value="Amy"]') });
  await amyRow.locator('[data-t=g-reset]').click();
  await jing.waitForSelector('text=已重設');
  const { data: attsNow } = await sb.from('attendees').select('name').eq('event_id', id);
  assert.ok(!attsNow.some(a => a.name === 'Jing'), 'master is not added as an attendee');
  await shot(jing, '13-master');
  await jing.click('[data-t=delete-event]');
  await jing.click('[data-t=delete-event]');
  await jing.waitForURL(u => !u.search.includes('e='), { timeout: 10e3 });
  const { data: gone } = await sb.from('events').select('id').eq('id', id);
  assert.equal(gone.length, 0);
  made.delete(id);
  const leftover = await fetch(`${SUPABASE_URL}/storage/v1/object/public/receipts/${recs[0].path}?fresh=${Date.now()}`);
  assert.notEqual(leftover.status, 200, 'receipt photo removed with the event');
  ok('master link: shows a lost host link, resets a claim, deletes an event and its photos');

  // master leaving
  await jing.click('[data-t=master-bar] button');
  await jing.waitForLoadState('load');
  assert.equal(await jing.locator('[data-t=master-bar]').count(), 0);

  assert.deepEqual(errors, [], 'no page errors');
  ok('no page errors');
  console.log(`\nAll ${step} checks passed.`);
} catch (e) {
  console.error('\nFAILED:', e);
  if (errors.length) console.error('page errors:', errors);
  process.exitCode = 1;
} finally {
  for (const id of made) {
    await sb.rpc('delete_event', { p_event: id, p_code: MASTER });
    const f = new FormData();
    for (const [k, v] of Object.entries({ action: 'sweep', event: id, code: MASTER })) f.append(k, v);
    await fetch(`${SUPABASE_URL}/functions/v1/upload-receipt`, { method: 'POST', body: f, headers: { apikey: SUPABASE_KEY } });
  }
  await browser.close();
}
