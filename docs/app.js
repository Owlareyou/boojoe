// BooJoe (不揪): the whole site. Plain JS, no build step.
//   ./            home hub: every event as a card
//   ./?new        new event
//   ./?e=<id>     an event: invite before it ends, money view after
//   #host=<code>  host link (kept on this phone, never sent to a server in the URL)
//   #master=<code> Jing's master link
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/+esm';
import { SUPABASE_URL, SUPABASE_KEY, SITE_URL } from './config.js';
import { t, getLang, setLang, locale } from './i18n.js';
import { eventMoney } from './split.js';
import { GHOST } from './ghost.js';

const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const FN_URL = `${SUPABASE_URL}/functions/v1/upload-receipt`;
const photoUrl = p => `${SUPABASE_URL}/storage/v1/object/public/receipts/${p}`;
const app = document.getElementById('app');
const BASE = new URL('./', location.href).href;            // works locally and on Pages
const shareUrl = id => `${SITE_URL}?e=${id}`;
const hostUrl = (id, code) => `${SITE_URL}?e=${id}#host=${code}`;

// ------------------------------------------------------------ small helpers
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};
function deviceId() {
  let d = store.get('bj.device');
  if (!d) { d = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, ''); store.set('bj.device', d); }
  return d;
}

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  const late = {};
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value' || k === 'checked') {
      late[k] = v;
      if (k === 'value' && tag === 'input') el.setAttribute('value', v);
    }
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  for (const [k, v] of Object.entries(late)) el[k] = v;
  return el;
}
// Replace the page content; accepts nested arrays and skips empty values.
const mount = (...kids) => app.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false && k !== ''));
const money = n => `NT$${Math.round(n).toLocaleString('en-US')}`;
const fmtDay = d => new Intl.DateTimeFormat(locale(), { month: 'numeric', day: 'numeric', weekday: 'short' }).format(new Date(d));
const fmtTime = d => new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(d));
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const whenText = (s, e) => `${fmtDay(s)} ${fmtTime(s)} – ${sameDay(s, e) ? '' : fmtDay(e) + ' '}${fmtTime(e)}`;
const pad = n => String(n).padStart(2, '0');
const localDate = d => { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const localTime = d => { d = new Date(d); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const localDT = d => `${localDate(d)}T${localTime(d)}`;
const hasEnded = ev => Date.now() >= Date.parse(ev.ends_at);
const isUpdated = ev => !!(ev.old_starts_at || ev.old_ends_at) && !hasEnded(ev);
const counted = a => a.status === 'in' || a.status === 'maybe';

async function q(promise) {
  const { data, error } = await promise;
  if (error) throw error;
  return data;
}
const rpc = (fn, args) => q(sb.rpc(fn, args));

async function fnCall(fields, file) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  if (file) f.append('file', file, 'receipt.jpg');
  const r = await fetch(FN_URL, { method: 'POST', body: f, headers: { apikey: SUPABASE_KEY } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || String(r.status));
  return j;
}

let toastTimer;
function toast(msg) {
  document.querySelector('.toast')?.remove();
  const el = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 2600);
}
function fail(err) {
  console.error(err);
  toast(t('error'));
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = h('textarea', { style: 'position:fixed;opacity:0' }, text);
    document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  toast(t('copied'));
}
function copyRow(label, url, testid) {
  return [h('label', { class: 'small-note' }, label),
    h('div', { class: 'copy-row' },
      h('input', { type: 'text', readonly: true, value: url, 'data-t': testid, onfocus: e => e.target.select() }),
      h('button', { class: 'btn small quiet', type: 'button', onclick: () => copy(url) }, t('copy')))];
}
function empty(text) {
  return h('div', { class: 'empty' }, h('div', { html: GHOST }), h('p', {}, text));
}
// A button that needs a second tap (instead of a browser confirm dialog).
function twoTap(label, onConfirm, cls = 'btn small danger', testid) {
  const b = h('button', { class: cls, type: 'button', 'data-t': testid }, label);
  let armed = false, timer;
  b.addEventListener('click', () => {
    if (!armed) {
      armed = true; b.classList.add('armed'); b.textContent = t('tapAgain');
      timer = setTimeout(() => { armed = false; b.classList.remove('armed'); b.textContent = label; }, 3500);
      return;
    }
    clearTimeout(timer); onConfirm();
  });
  return b;
}
function zoom(src) {
  const z = h('div', { class: 'zoom', role: 'dialog', 'data-t': 'zoom', onclick: () => z.remove() },
    h('img', { src, alt: '' }), h('small', {}, t('zoomClose')));
  document.body.append(z);
}

// Shrink a photo on the phone to ~1600px JPEG before upload.
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('encode'))), 'image/jpeg', 0.82));
  } finally { URL.revokeObjectURL(url); }
}

// ------------------------------------------------------------ calendar
function calLinks(ev) {
  const z = d => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const link = shareUrl(ev.id);
  const details = [ev.cost_note, ev.notes, link].filter(Boolean).join('\n');
  const esc = s => String(s || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BooJoe//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${ev.id}@boojoe`, `DTSTAMP:${z(Date.now())}`, `DTSTART:${z(ev.starts_at)}`,
    `DTEND:${z(ev.ends_at)}`, `SUMMARY:${esc(ev.title)}`, ev.place ? `LOCATION:${esc(ev.place)}` : null,
    `DESCRIPTION:${esc(details)}`, `URL:${link}`, ev.cancelled ? 'STATUS:CANCELLED' : null,
    'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n');
  const g = new URLSearchParams({ action: 'TEMPLATE', text: ev.title, dates: `${z(ev.starts_at)}/${z(ev.ends_at)}`,
    details, location: ev.place || '' });
  return {
    ics: URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' })),
    google: `https://calendar.google.com/calendar/render?${g}`,
  };
}

// ------------------------------------------------------------ boot
const master = { code: store.get('bj.master') };
let route;

async function boot() {
  const qs = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.slice(1));
  route = { e: qs.get('e'), isNew: qs.has('new') };
  // Keep secrets from the link on this phone, then clean them out of the address bar.
  if (hash.has('host') && route.e) store.set(`bj.host.${route.e}`, hash.get('host'));
  if (hash.has('master')) {
    const code = hash.get('master');
    try { if (await rpc('check_master', { p_code: code })) { store.set('bj.master', code); master.code = code; } }
    catch (e) { console.error(e); }
  }
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  if (master.code) {
    try { if (!(await rpc('check_master', { p_code: master.code }))) { store.set('bj.master', null); master.code = null; } }
    catch { /* offline: keep */ }
  }
  setupLang();
  await render();
}

function setupLang() {
  const b = document.getElementById('lang');
  const paint = () => { b.textContent = t('lang'); b.setAttribute('aria-label', t('langLabel')); };
  paint();
  b.onclick = () => { setLang(getLang() === 'zh' ? 'en' : 'zh'); paint(); render(true); };
}

function masterBar() {
  if (!master.code) return null;
  return h('div', { class: 'master-bar', 'data-t': 'master-bar' }, h('span', {}, t('masterMode')),
    h('button', { type: 'button', onclick: () => { store.set('bj.master', null); master.code = null; location.reload(); } }, t('leaveMaster')));
}

async function render(langOnly = false) {
  try {
    if (route.isNew) return renderNew();
    if (route.e) return langOnly && S ? paintEvent() : await openEvent(route.e);
    return await renderHub();
  } catch (e) {
    console.error(e);
    mount(masterBar(), h('p', { class: 'err' }, t('error')));
  }
}

// ------------------------------------------------------------ hub
async function renderHub() {
  document.title = 'BooJoe 不揪';
  const [evs, atts, exps, outs, marks] = await Promise.all([
    q(sb.from('events').select('*')),
    q(sb.from('attendees').select('id,event_id,status,in_split,is_host')),
    q(sb.from('expenses').select('id,event_id,payer_id,amount')),
    q(sb.from('expense_optouts').select('*')),
    q(sb.from('paid_marks').select('*')),
  ]);
  const by = (rows, key = 'event_id') => rows.reduce((m, r) => ((m[r[key]] ||= []).push(r), m), {});
  const A = by(atts), X = by(exps), O = by(outs), M = by(marks);
  const now = Date.now();
  const upcoming = evs.filter(e => Date.parse(e.ends_at) > now).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const past = evs.filter(e => Date.parse(e.ends_at) <= now).sort((a, b) => b.starts_at.localeCompare(a.starts_at));

  const card = ev => {
    const a = A[ev.id] || [];
    const going = a.filter(counted).length;
    const ended = hasEnded(ev);
    let moneyTag = null;
    if (ended && (X[ev.id] || []).length) {
      const m = eventMoney({ attendees: a, expenses: X[ev.id], optouts: O[ev.id] || [], marks: M[ev.id] || [] });
      moneyTag = m.unpaid ? h('span', { class: 'tag unpaid' }, t('unpaid', m.unpaid)) : h('span', { class: 'tag ok' }, t('settled'));
    }
    return h('a', { class: `card ev-card${ev.cancelled ? ' is-cancelled' : ''}`, href: `?e=${ev.id}`, 'data-t': 'event-card' },
      h('div', { class: `date${isUpdated(ev) ? ' changed' : ''}` }, whenText(ev.starts_at, ev.ends_at)),
      h('div', { class: 'name' }, ev.title),
      h('div', { class: 'meta' },
        h('span', {}, t('going', going)),
        ev.place && h('span', {}, ev.place),
        ev.cancelled && h('span', { class: 'tag cancelled' }, t('cancelled')),
        isUpdated(ev) && !ev.cancelled && h('span', { class: 'tag updated' }, t('updated')),
        moneyTag));
  };

  mount(
    masterBar(),
    h('p', { class: 'tagline' }, t('tagline')),
    h('a', { class: 'btn block', href: '?new', 'data-t': 'new-event' }, '+ ' + t('newEvent')),
    evs.length === 0 ? empty(t('emptyHub')) : [
      upcoming.length ? [h('h2', { class: 'section-title' }, t('upcoming')), upcoming.map(card)]
        : empty(t('noUpcoming')),
      past.length ? h('details', { class: 'past', 'data-t': 'past' },
        h('summary', {}, `${t('past')} (${past.length})`), past.map(card)) : null,
    ]);
}

// ------------------------------------------------------------ event form (new + edit)
function eventForm(vals, { isNew, onSubmit, submitLabel }) {
  const v = vals; // live-bound values
  const bind = k => e => { v[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; hint(); };
  const err = h('p', { class: 'err', hidden: true });
  const next = h('span', { class: 'small-note' });
  const hint = () => { next.textContent = v.start && v.end && v.end <= v.start ? t('nextDay') : ''; dl.hidden = !v.useDeadline; };
  const dl = h('label', { class: 'f' }, h('span', {}, t('deadlineAt')),
    h('input', { type: 'datetime-local', value: v.deadline || '', oninput: bind('deadline'), 'data-t': 'f-deadline' }));
  const form = h('form', { novalidate: true, 'data-t': isNew ? 'new-form' : 'edit-form' },
    h('label', { class: 'f' }, h('span', {}, t('title')),
      h('input', { type: 'text', maxlength: 120, value: v.title || '', placeholder: t('titlePh'), oninput: bind('title'), 'data-t': 'f-title' })),
    h('label', { class: 'f' }, h('span', {}, t('date')),
      h('input', { type: 'date', value: v.date || '', oninput: bind('date'), 'data-t': 'f-date' })),
    h('div', { class: 'row2' },
      h('label', { class: 'f' }, h('span', {}, t('start')),
        h('input', { type: 'time', value: v.start || '', oninput: bind('start'), 'data-t': 'f-start' })),
      h('label', { class: 'f' }, h('span', {}, t('end'), ' ', next),
        h('input', { type: 'time', value: v.end || '', oninput: bind('end'), 'data-t': 'f-end' }))),
    h('label', { class: 'f' }, h('span', {}, t('place')),
      h('input', { type: 'text', maxlength: 200, value: v.place || '', placeholder: t('placePh'), oninput: bind('place'), 'data-t': 'f-place' })),
    h('label', { class: 'f' }, h('span', {}, t('costNote')),
      h('input', { type: 'text', maxlength: 200, value: v.cost_note || '', placeholder: t('costPh'), oninput: bind('cost_note'), 'data-t': 'f-cost' })),
    h('label', { class: 'f' }, h('span', {}, t('notesLabel')),
      h('textarea', { maxlength: 2000, placeholder: t('notesPh'), oninput: bind('notes'), value: v.notes || '', 'data-t': 'f-notes' })),
    h('label', { class: 'f' }, h('span', {}, t('cap')),
      h('input', { type: 'number', min: 1, max: 1000, inputmode: 'numeric', value: v.cap ?? 20, oninput: bind('cap'), 'data-t': 'f-cap' })),
    h('label', { class: 'f' }, h('span', {}, t('whoAdds')),
      h('select', { value: v.who_adds || 'anyone', onchange: bind('who_adds'), 'data-t': 'f-who-adds' },
        h('option', { value: 'anyone' }, t('whoAnyone')), h('option', { value: 'host' }, t('whoHost')))),
    h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: !!v.useDeadline, onchange: bind('useDeadline'), 'data-t': 'f-use-deadline' }),
      h('span', {}, t('deadlineToggle'))),
    dl,
    isNew && h('label', { class: 'f' }, h('span', {}, t('hostName')),
      h('input', { type: 'text', maxlength: 40, value: v.hostName || '', placeholder: t('namePh'), oninput: bind('hostName'), 'data-t': 'f-host-name' })),
    err,
    h('div', { class: 'form-actions' }, h('button', { class: 'btn', type: 'submit', 'data-t': 'f-submit' }, submitLabel)));
  hint();
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const say = m => { err.textContent = m; err.hidden = false; };
    if (!v.title?.trim()) return say(t('needTitle'));
    if (!v.date || !v.start || !v.end) return say(t('needDate'));
    const s = new Date(`${v.date}T${v.start}`);
    const en = new Date(`${v.date}T${v.end}`);
    if (en <= s) en.setDate(en.getDate() + 1);
    if (isNew && !v.hostName?.trim()) return say(t('needName'));
    const p = {
      title: v.title.trim(), starts_at: s.toISOString(), ends_at: en.toISOString(),
      place: v.place || '', cost_note: v.cost_note || '', notes: v.notes || '',
      cap: Math.max(1, Math.min(1000, parseInt(v.cap, 10) || 20)),
      deadline: v.useDeadline && v.deadline ? new Date(v.deadline).toISOString() : null,
      who_adds: v.who_adds === 'host' ? 'host' : 'anyone',
    };
    err.hidden = true;
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try { await onSubmit(p); } catch (x) { fail(x); } finally { btn.disabled = false; }
  });
  return form;
}

function renderNew() {
  document.title = `${t('newEvent')} · BooJoe`;
  const vals = (renderNew.vals ||= { start: '18:00', end: '21:00', cap: 20, who_adds: 'anyone', hostName: store.get('bj.name') || '' });
  mount(masterBar(),
    h('a', { class: 'back', href: './' }, '← ' + t('back')),
    h('h1', { style: 'margin:4px 0 16px' }, t('newEvent')),
    h('div', { class: 'card' }, eventForm(vals, {
      isNew: true, submitLabel: t('create'),
      onSubmit: async p => {
        const r = await rpc('create_event', { p, p_host_name: vals.hostName.trim(), p_device: deviceId() });
        store.set(`bj.host.${r.id}`, r.host_code);
        store.set(`bj.me.${r.id}`, r.attendee_id);
        store.set('bj.name', vals.hostName.trim());
        sessionStorage.setItem('bj.created', r.id);
        location.href = `${BASE}?e=${r.id}`;
      },
    })));
}

// ------------------------------------------------------------ event page
let S = null; // current event state

async function openEvent(id) {
  S = { id, tab: null, ui: { name: store.get('bj.name') || '' }, role: null, code: null };
  mount(h('p', { class: 'loading' }, t('loading')));
  const hostCode = store.get(`bj.host.${id}`);
  if (hostCode) {
    const r = await rpc('check_code', { p_event: id, p_code: hostCode }).catch(() => null);
    if (r) { S.role = 'host'; S.code = hostCode; } else store.set(`bj.host.${id}`, null);
  }
  if (!S.role && master.code) { S.role = 'master'; S.code = master.code; }
  if (sessionStorage.getItem('bj.created') === id) { S.ui.justCreated = true; sessionStorage.removeItem('bj.created'); }
  await reload();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !S.ui.expForm && !S.ui.busy) reload();
  });
}

async function reload() {
  const id = S.id;
  const [ev, atts, exps, outs, recs, marks] = await Promise.all([
    q(sb.from('events').select('*').eq('id', id).maybeSingle()),
    q(sb.from('attendees').select('*').eq('event_id', id).order('created_at')),
    q(sb.from('expenses').select('*').eq('event_id', id).order('created_at')),
    q(sb.from('expense_optouts').select('*').eq('event_id', id)),
    q(sb.from('receipts').select('*').eq('event_id', id).order('created_at')),
    q(sb.from('paid_marks').select('*').eq('event_id', id)),
  ]);
  Object.assign(S, { ev, atts, exps, outs, recs, marks });
  const meId = store.get(`bj.me.${id}`);
  S.me = atts.find(a => a.id === meId) || null;
  if (meId && !S.me) store.set(`bj.me.${id}`, null);
  paintEvent();
  scheduleFlip();
}

let flipTimer;
function scheduleFlip() {
  clearTimeout(flipTimer);
  if (!S.ev || hasEnded(S.ev)) return;
  const ms = Date.parse(S.ev.ends_at) - Date.now() + 500;
  if (ms < 2 ** 31 - 1) flipTimer = setTimeout(() => { if (!S.tabChosen) S.tab = null; paintEvent(); }, ms);
}

function paintEvent() {
  const y = window.scrollY;
  if (!S.ev) {
    document.title = 'BooJoe';
    mount(masterBar(), h('a', { class: 'back', href: './' }, '← ' + t('back')), empty(t('notFound')));
    return;
  }
  const ev = S.ev;
  document.title = `${ev.title} · BooJoe`;
  const ended = hasEnded(ev);
  const showTabs = ended || !!S.role;
  const tab = S.tab || (ended ? 'money' : 'invite');
  const setTab = k => { S.tab = k; S.tabChosen = true; paintEvent(); };

  mount(
    masterBar(),
    h('a', { class: 'back', href: './' }, '← ' + t('back')),
    eventHead(ev, ended),
    S.role ? hostTools(ev) : null,
    showTabs && h('div', { class: 'tabs', role: 'tablist' },
      h('button', { type: 'button', class: tab === 'invite' ? 'on' : '', onclick: () => setTab('invite'), 'data-t': 'tab-invite' }, t('tabInvite')),
      h('button', { type: 'button', class: tab === 'money' ? 'on' : '', onclick: () => setTab('money'), 'data-t': 'tab-money' }, t('tabMoney'))),
    tab === 'invite' ? inviteView(ev, ended) : moneyView(ev));
  window.scrollTo(0, y);
}

function eventHead(ev, ended) {
  const updated = isUpdated(ev);
  const going = S.atts.filter(counted).length;
  const cal = calLinks(ev);
  const menu = h('div', { class: 'cal-menu', hidden: true, 'data-t': 'cal-menu' },
    h('a', { href: cal.ics, download: `boojoe-${ev.id}.ics`, 'data-t': 'cal-ics' }, t('icsFile')),
    h('a', { href: cal.google, target: '_blank', rel: 'noopener', 'data-t': 'cal-google' }, t('google')));
  const deadlinePassed = ev.deadline && Date.now() >= Date.parse(ev.deadline);
  return h('section', { class: 'card ev-head' },
    h('div', { class: 'tags' },
      ev.cancelled && h('span', { class: 'tag cancelled', 'data-t': 'tag-cancelled' }, t('cancelled')),
      updated && !ev.cancelled && h('span', { class: 'tag updated', 'data-t': 'tag-updated' }, t('updated')),
      ended && h('span', { class: 'tag ended' }, t('ended'))),
    h('h1', { 'data-t': 'ev-title' }, ev.title),
    h('dl', { class: 'facts' },
      h('dt', {}, t('when')),
      h('dd', {},
        h('span', { class: updated ? 'changed' : '', 'data-t': 'ev-when' }, whenText(ev.starts_at, ev.ends_at)),
        updated && h('span', { class: 'was', 'data-t': 'ev-was' },
          `${t('was')} ${whenText(ev.old_starts_at || ev.starts_at, ev.old_ends_at || ev.ends_at)}`)),
      ev.place && [h('dt', {}, t('where')), h('dd', {}, ev.place, ' ',
        h('a', { class: 'small-note', target: '_blank', rel: 'noopener',
          href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ev.place)}` }, t('map')))],
      ev.cost_note && [h('dt', {}, t('cost')), h('dd', {}, ev.cost_note)],
      ev.notes && [h('dt', {}, t('notes')), h('dd', {}, ev.notes)]),
    h('div', { class: 'cal-row' },
      h('button', { class: 'cal-link', type: 'button', 'data-t': 'cal-link', onclick: e => { e.stopPropagation(); menu.hidden = !menu.hidden; } }, t('addCal')),
      menu),
    h('div', { class: 'count' },
      h('span', { class: 'big', 'data-t': 'headcount' }, t('headcount', going, ev.cap)),
      going > ev.cap && h('span', { class: 'over' }, t('overCap')),
      ev.deadline && h('span', { class: 'small-note', 'data-t': 'deadline' },
        t('deadline', `${fmtDay(ev.deadline)} ${fmtTime(ev.deadline)}`), deadlinePassed ? ' ✓' : '')));
}
document.addEventListener('click', () => document.querySelectorAll('.cal-menu').forEach(m => (m.hidden = true)));

// ------------------------------------------------------------ invite + RSVP
function inviteView(ev, ended) {
  const closed = ev.cancelled || (ev.deadline && Date.now() >= Date.parse(ev.deadline));
  let rsvp = null;
  if (ev.cancelled) rsvp = h('section', { class: 'card' }, h('p', { class: 'err', style: 'margin:0' }, t('cancelledNote')));
  else if (!ended && closed) rsvp = h('section', { class: 'card', 'data-t': 'closed' }, h('p', { style: 'margin:0' }, t('closed')));
  else if (!ended) rsvp = rsvpCard();
  return [rsvp, whoCard()];
}

function rsvpCard() {
  const me = S.me, ui = S.ui;
  const nameInput = h('input', { type: 'text', maxlength: 40, value: ui.name, placeholder: t('namePh'),
    autocomplete: 'given-name', 'data-t': 'rsvp-name', oninput: e => { ui.name = e.target.value; } });
  const btn = s => h('button', { type: 'button', 'data-s': s, 'data-t': `rsvp-${s}`,
    class: me && me.status === s ? 'on' : '', onclick: () => doRsvp(s) }, t(s));
  return h('section', { class: 'card', 'data-t': 'rsvp' },
    h('h2', { style: 'margin-bottom:10px' }, t('rsvpTitle')),
    me ? h('div', { class: 'me-line' }, h('strong', { 'data-t': 'me' }, t('youAre', me.name)),
      h('button', { class: 'linkish', type: 'button', 'data-t': 'not-me', onclick: () => {
        store.set(`bj.me.${S.id}`, null); S.me = null; ui.name = ''; ui.taken = null; paintEvent();
      } }, t('notMe')))
      : h('label', { class: 'f', style: 'margin:0' }, h('span', {}, t('yourName')), nameInput),
    ui.hint && h('p', { class: 'small-note', style: 'margin:6px 0 0', 'data-t': 'hint' }, ui.hint),
    ui.taken ? h('div', { class: 'prompt', 'data-t': 'taken' },
      h('p', {}, t('isThisYou', ui.taken.name)),
      h('div', { class: 'row' },
        h('button', { class: 'btn small', type: 'button', 'data-t': 'claim-yes', onclick: claimYes }, t('yesMe')),
        h('button', { class: 'btn small quiet', type: 'button', 'data-t': 'claim-no', onclick: () => {
          ui.taken = null; ui.hint = t('pickOther'); paintEvent();
          document.querySelector('[data-t=rsvp-name]')?.focus();
        } }, t('noOther'))))
      : h('div', { class: 'rsvp-btns' }, btn('in'), btn('maybe'), btn('out')),
    ui.flash && h('p', { class: 'flash', 'data-t': 'flash' }, ui.flash),
    ui.err && h('p', { class: 'err' }, ui.err));
}

async function doRsvp(status) {
  const ui = S.ui;
  const name = (S.me ? S.me.name : ui.name || '').trim();
  ui.err = ui.flash = ui.hint = null;
  if (!name) { ui.err = t('needName'); return paintEvent(); }
  try {
    const r = await rpc('rsvp', { p_event: S.id, p_name: name, p_status: status, p_device: deviceId() });
    if (r.result === 'ok') {
      store.set(`bj.me.${S.id}`, r.attendee_id); store.set('bj.name', name);
      ui.flash = t('sent');
    } else if (r.result === 'taken') {
      ui.taken = { name, status };
    } else ui.err = t('closed');
    await reload();
  } catch (e) { fail(e); }
}

async function claimYes() {
  const ui = S.ui, { name, status } = ui.taken;
  try {
    const r = await rpc('claim_name', { p_event: S.id, p_name: name, p_status: status, p_device: deviceId() });
    store.set(`bj.me.${S.id}`, r.attendee_id); store.set('bj.name', r.name);
    ui.taken = null; ui.flash = r.result === 'ok' ? t('sent') : null;
    if (r.result !== 'ok') ui.err = t('closed');
    await reload();
  } catch (e) { fail(e); }
}

function whoCard() {
  const groups = [['in', 'listIn'], ['maybe', 'listMaybe'], ['out', 'listOut']];
  const chip = a => h('span', { class: `name-chip${S.me && S.me.id === a.id ? ' me' : ''}`, 'data-t': 'chip' },
    a.name, a.is_host && h('span', { class: 'h' }, t('host')));
  const onlyHost = S.atts.length <= 1 && S.atts.every(a => a.is_host);
  return h('section', { class: 'card who', 'data-t': 'who' },
    groups.map(([s, label]) => {
      const list = S.atts.filter(a => a.status === s);
      if (!list.length) return null;
      return h('div', { class: `status-${s}`, 'data-t': `list-${s}` },
        h('h3', {}, `${t(label)} · ${list.length}`), h('div', { class: 'names' }, list.map(chip)));
    }),
    onlyHost && empty(t('onlyHost')),
    addPersonForm('who'));
}

// Add a late or forgotten friend. Anyone may, unless the host chose "only the host".
// Works after the deadline and after the event ended, so the split can be fixed.
function addPersonForm(where) {
  if (!S.ev || S.ev.cancelled) return null;
  if (S.ev.who_adds === 'host' && !S.role) return null;
  const v = (S.ui.add ||= {}), st = (v[where] ||= { name: '', status: 'in', open: false });
  if (!st.open) {
    return h('div', { class: 'form-actions', style: 'margin-top:12px' },
      h('button', { class: 'linkish', type: 'button', 'data-t': `add-person-${where}`,
        onclick: () => { st.open = true; paintEvent(); document.querySelector(`[data-t=ap-name-${where}]`)?.focus(); } },
      '+ ' + t('addPerson')));
  }
  const err = h('p', { class: 'err', hidden: true });
  return h('form', { class: 'add-person', 'data-t': `add-person-form-${where}`, onsubmit: async e => {
    e.preventDefault();
    const name = st.name.trim();
    if (!name) return;
    try {
      const r = await rpc('add_participant', { p_event: S.id, p_name: name, p_status: st.status, p_code: S.code });
      if (r.result === 'taken') { err.textContent = t('nameTaken'); err.hidden = false; return; }
      if (r.result === 'not_allowed') { err.textContent = t('notAllowed'); err.hidden = false; return; }
      v[where] = null; toast(t('added', name)); await reload();
    } catch (x) { fail(x); }
  } },
    h('p', { class: 'small-note', style: 'margin:12px 0 6px' }, t('addPersonHelp')),
    h('div', { class: 'guest-row' },
      h('input', { type: 'text', maxlength: 40, value: st.name, placeholder: t('namePh'), 'data-t': `ap-name-${where}`,
        oninput: e => (st.name = e.target.value) }),
      h('select', { value: st.status, 'data-t': `ap-status-${where}`, onchange: e => (st.status = e.target.value) },
        ['in', 'maybe', 'out'].map(s => h('option', { value: s }, t(s)))),
      h('button', { class: 'btn small', type: 'submit', 'data-t': `ap-add-${where}` }, t('addGuest'))),
    err);
}

// ------------------------------------------------------------ host tools
function hostTools(ev) {
  const ui = S.ui;
  if (ui.toolsOpen == null) ui.toolsOpen = !!ui.justCreated;
  const d = h('details', { class: 'tools', 'data-t': 'host-tools', open: ui.toolsOpen,
    ontoggle: e => { ui.toolsOpen = e.target.open; } },
    h('summary', {}, `${S.role === 'master' ? '★ ' : ''}${t('hostTools')}`));
  const inner = h('div', { class: 'inner' });
  d.append(inner);

  if (ui.justCreated) inner.append(h('div', { class: 'card created', 'data-t': 'created' },
    h('h2', {}, t('createdTitle')), h('p', { class: 'small-note', style: 'margin:4px 0 0' }, t('createdHelp'))));

  inner.append(...copyRow(t('shareLink'), shareUrl(ev.id), 'share-link'));
  if (S.role === 'host') {
    inner.append(...copyRow(t('hostLink'), hostUrl(ev.id, S.code), 'host-link'),
      h('p', { class: 'small-note', style: 'margin:0 0 4px' }, t('hostLinkHelp')));
  } else if (ui.shownHostCode) {
    inner.append(...copyRow(t('hostLink'), hostUrl(ev.id, ui.shownHostCode), 'host-link'));
  } else {
    inner.append(h('button', { class: 'btn small quiet', type: 'button', 'data-t': 'show-host-link', onclick: async () => {
      try { ui.shownHostCode = await rpc('get_host_code', { p_event: ev.id, p_code: S.code }); paintEvent(); } catch (e) { fail(e); }
    } }, t('showHostLink')));
  }

  // edit details
  ui.editVals ||= {
    title: ev.title, date: localDate(ev.starts_at), start: localTime(ev.starts_at), end: localTime(ev.ends_at),
    place: ev.place, cost_note: ev.cost_note, notes: ev.notes, cap: ev.cap,
    useDeadline: !!ev.deadline, deadline: ev.deadline ? localDT(ev.deadline) : '',
    who_adds: ev.who_adds || 'anyone',
  };
  ui.open ||= {};
  const sub = (key, ...content) => h('details', { class: 'sub', open: !!ui.open[key], 'data-t': `sub-${key}`,
    ontoggle: e => { ui.open[key] = e.target.open; } }, h('summary', {}, t(key)), h('div', { class: 'sub-inner' }, content));
  inner.append(sub('editDetails', eventForm(ui.editVals, {
    isNew: false, submitLabel: t('save'),
    onSubmit: async p => {
      await rpc('update_event', { p_event: ev.id, p_code: S.code, p });
      ui.editVals = null; ui.open.editDetails = false; toast(t('saved')); await reload();
    },
  })));

  // guest list
  const statusSel = (a, onchange) => h('select', { value: a.status, onchange, 'data-t': 'g-status' },
    ['in', 'maybe', 'out'].map(s => h('option', { value: s }, t(s))));
  const upd = (a, p) => rpc('host_update_attendee', { p_event: ev.id, p_code: S.code, p_id: a.id, p }).then(reload).catch(fail);
  const add = { name: '', status: 'in' };
  inner.append(sub('guestList',
    h('div', { 'data-t': 'guest-list' }, S.atts.map(a => h('div', { class: 'guest-row', 'data-t': 'guest-row' },
      h('input', { type: 'text', value: a.name, maxlength: 40, 'aria-label': t('yourName'), 'data-t': 'g-name',
        onchange: e => e.target.value.trim() && e.target.value.trim() !== a.name && upd(a, { name: e.target.value.trim() }) }),
      statusSel(a, e => upd(a, { status: e.target.value })),
      twoTap(t('remove'), () => rpc('host_remove_attendee', { p_event: ev.id, p_code: S.code, p_id: a.id }).then(reload).catch(fail),
        'btn small danger', 'g-remove'),
      S.role === 'master' && h('div', { class: 'guest-extra' },
        h('button', { class: 'linkish', type: 'button', 'data-t': 'g-reset', onclick: () =>
          rpc('master_reset_claims', { p_event: ev.id, p_code: S.code, p_id: a.id }).then(() => toast(t('claimsReset'))).catch(fail) },
        t('resetClaims')))))),
    h('form', { class: 'guest-row', 'data-t': 'guest-add', onsubmit: async e => {
    e.preventDefault();
    if (!add.name.trim()) return;
    try { await rpc('host_add_attendee', { p_event: ev.id, p_code: S.code, p_name: add.name.trim(), p_status: add.status }); await reload(); }
    catch (x) { fail(x); }
  } },
    h('input', { type: 'text', maxlength: 40, placeholder: t('namePh'), oninput: e => (add.name = e.target.value), 'data-t': 'g-add-name' }),
    statusSel(add, e => (add.status = e.target.value)),
    h('button', { class: 'btn small', type: 'submit', 'data-t': 'g-add' }, t('addGuest')))));

  // cancel / delete
  inner.append(h('div', { class: 'form-actions', style: 'margin-top:18px' },
    ev.cancelled
      ? h('button', { class: 'btn small quiet', type: 'button', 'data-t': 'restore', onclick: () =>
        rpc('update_event', { p_event: ev.id, p_code: S.code, p: { cancelled: false } }).then(reload).catch(fail) }, t('restoreEvent'))
      : twoTap(t('cancelEvent'), () => rpc('update_event', { p_event: ev.id, p_code: S.code, p: { cancelled: true } }).then(reload).catch(fail),
        'btn small danger', 'cancel-event'),
    S.role === 'master' && twoTap(t('deleteEvent'), async () => {
      try {
        await rpc('delete_event', { p_event: ev.id, p_code: S.code });
        await fnCall({ action: 'sweep', event: ev.id, code: S.code }).catch(() => {});
        toast(t('deleted'));
        setTimeout(() => (location.href = BASE), 600);
      } catch (e) { fail(e); }
    }, 'btn small danger', 'delete-event')));
  return d;
}

// ------------------------------------------------------------ money view
function moneyView(ev) {
  const m = eventMoney({ attendees: S.atts, expenses: S.exps, optouts: S.outs, marks: S.marks });
  const name = id => S.atts.find(a => a.id === id)?.name ?? '?';
  const isHost = !!S.role;
  const ui = S.ui;

  // spending
  const spending = h('section', { class: 'card', 'data-t': 'spending' }, h('h2', { style: 'margin-bottom:10px' }, t('spending')));
  if (!S.exps.length && !ui.expForm) spending.append(empty(isHost ? t('noExpensesHost') : t('noExpenses')));
  for (const x of S.exps) {
    if (ui.expForm && ui.expForm.id === x.id) { spending.append(expenseForm(m)); continue; }
    const outs = S.outs.filter(o => o.expense_id === x.id).map(o => name(o.attendee_id));
    const recs = S.recs.filter(r => r.expense_id === x.id);
    spending.append(h('div', { class: 'exp', 'data-t': 'expense' },
      h('div', { class: 'top-line' },
        h('div', {}, h('strong', {}, x.item || '—'), h('div', { class: 'sub' }, t('paidBy', name(x.payer_id)))),
        h('span', { class: 'amt' }, money(x.amount))),
      outs.length ? h('div', { class: 'sub' }, t('notInList', outs.join('、'))) : null,
      recs.length || isHost ? h('div', { class: 'thumbs' },
        recs.map(r => h('button', { type: 'button', 'data-t': 'thumb', 'aria-label': t('photos'), onclick: () => zoom(photoUrl(r.path)) },
          h('img', { src: photoUrl(r.path), alt: '', loading: 'lazy' }),
          isHost && h('span', { class: 'x', 'data-t': 'thumb-del', onclick: async e => {
            e.stopPropagation();
            try { await fnCall({ action: 'delete', event: ev.id, code: S.code, receipt: r.id }); await reload(); } catch (x2) { fail(x2); }
          } }, '×'))),
        isHost && photoPicker(x.id)) : null,
      isHost && h('div', { class: 'form-actions' },
        h('button', { class: 'linkish', type: 'button', 'data-t': 'exp-edit', onclick: () => {
          ui.expForm = { id: x.id, payer: x.payer_id, amount: String(x.amount), item: x.item || '',
            optouts: new Set(S.outs.filter(o => o.expense_id === x.id).map(o => o.attendee_id)), files: [] };
          paintEvent();
        } }, t('edit')))));
  }
  if (S.exps.length) spending.append(h('div', { class: 'total-line' }, h('span', {}, t('total')), h('span', { 'data-t': 'total' }, money(m.total))));
  if (isHost && ui.expForm && !ui.expForm.id) spending.append(expenseForm(m));
  else if (isHost && !ui.expForm) spending.append(h('div', { class: 'form-actions', style: 'margin-top:12px' },
    h('button', { class: 'btn ghosty block', type: 'button', 'data-t': 'add-expense', onclick: () => {
      const host = S.atts.find(a => a.is_host) || S.atts[0];
      ui.expForm = { id: null, payer: host?.id, amount: '', item: '', optouts: new Set(), files: [] };
      paintEvent();
    } }, '+ ' + t('addExpense'))));

  // split
  const inSplit = S.atts.filter(counted);
  const split = S.exps.length ? h('section', { class: 'card', 'data-t': 'split' },
    h('h2', { style: 'margin-bottom:4px' }, t('split')),
    isHost && h('p', { class: 'small-note', style: 'margin:0 0 8px' }, t('splitHelpHost')),
    inSplit.map(a => h('div', { class: `share-row${a.in_split ? '' : ' off'}`, 'data-t': 'share-row' },
      isHost
        ? h('label', { class: 'check', style: 'margin:0' },
          h('input', { type: 'checkbox', checked: a.in_split, 'data-t': 'in-split', onchange: e =>
            rpc('host_update_attendee', { p_event: ev.id, p_code: S.code, p_id: a.id, p: { in_split: e.target.checked } }).then(reload).catch(fail) }),
          h('span', {}, a.name))
        : h('span', {}, a.name),
      h('span', {}, m.absorber === a.id && h('span', { class: 'small-note' }, `${t('absorbs')} · `),
        h('span', { class: 'n', 'data-t': 'share' }, money(m.owed[a.id] || 0))))),
    addPersonForm('split')) : null;

  // settle-up
  const settle = S.exps.length ? h('section', { class: 'card', 'data-t': 'settle' },
    h('h2', { style: 'margin-bottom:8px' }, t('settleUp')),
    m.lines.length === 0 ? h('p', { class: 'small-note' }, t('nobodyOwes')) : null,
    m.lines.map(l => h('div', { class: `line${l.paid ? ' done' : ''}`, 'data-t': 'line' },
      h('div', { class: 'what' }, h('span', { 'data-t': 'line-text' }, t('pays', name(l.from), name(l.to))),
        h('span', { class: 'n' }, money(l.amount))),
      h('div', { class: 'acts' }, l.paid
        ? h('button', { class: 'btn small quiet', type: 'button', 'data-t': 'undo', onclick: () =>
          rpc('unmark_paid', { p_event: ev.id, p_id: l.markId }).then(reload).catch(fail) }, t('undo'))
        : [h('button', { class: 'btn small quiet', type: 'button', 'data-t': 'not-yet' }, t('notYet')),
          h('button', { class: 'btn small', type: 'button', 'data-t': 'paid', onclick: () =>
            rpc('mark_paid', { p_event: ev.id, p_from: l.from, p_to: l.to, p_amount: l.amount }).then(reload).catch(fail) }, t('paid'))]))),
    m.lines.length > 0 && m.unpaid === 0 ? empty(t('allSettled')) : null) : null;

  return [spending, split, settle];
}

function photoPicker(expenseId) {
  const input = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, 'data-t': 'photo-input',
    onchange: async e => {
      const files = [...e.target.files];
      if (!files.length) return;
      S.ui.busy = true; toast(t('uploading'));
      try { for (const f of files) await fnCall({ action: 'upload', event: S.id, code: S.code, expense: expenseId }, await shrink(f)); }
      catch (x) { fail(x); }
      S.ui.busy = false; await reload();
    } });
  return h('label', { class: 'btn small quiet', style: 'width:56px;height:56px;padding:0;font-size:.75rem;text-align:center', 'data-t': 'add-photo' },
    '+', h('br'), t('addPhoto'), input);
}

function expenseForm() {
  const f = S.ui.expForm, ev = S.ev;
  const err = h('p', { class: 'err', hidden: true });
  const participants = S.atts.filter(a => counted(a) && a.in_split);
  const payers = [...S.atts].sort((a, b) => (counted(b) - counted(a)) || (b.is_host - a.is_host));
  const form = h('form', { class: 'exp', 'data-t': 'expense-form', novalidate: true },
    h('label', { class: 'f' }, h('span', {}, t('payer')),
      h('select', { value: f.payer, 'data-t': 'x-payer', onchange: e => (f.payer = e.target.value) },
        payers.map(a => h('option', { value: a.id }, a.name)))),
    h('div', { class: 'row2' },
      h('label', { class: 'f' }, h('span', {}, t('amount')),
        h('input', { type: 'number', inputmode: 'numeric', min: 1, step: 1, value: f.amount, 'data-t': 'x-amount',
          oninput: e => (f.amount = e.target.value) })),
      h('label', { class: 'f' }, h('span', {}, t('item')),
        h('input', { type: 'text', maxlength: 200, value: f.item, placeholder: t('itemPh'), 'data-t': 'x-item',
          oninput: e => (f.item = e.target.value) }))),
    participants.length > 1 && h('div', { class: 'f' }, h('span', { class: 'small-note' }, t('notIn')),
      participants.map(a => h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: f.optouts.has(a.id), 'data-t': 'x-optout',
          onchange: e => (e.target.checked ? f.optouts.add(a.id) : f.optouts.delete(a.id)) }),
        h('span', {}, a.name)))),
    !f.id && h('label', { class: 'f' }, h('span', {}, t('photos')),
      h('input', { type: 'file', accept: 'image/*', multiple: true, 'data-t': 'x-photos', onchange: e => (f.files = [...e.target.files]) })),
    err,
    h('div', { class: 'form-actions' },
      h('button', { class: 'btn', type: 'submit', 'data-t': 'x-save' }, t('save')),
      h('button', { class: 'btn quiet', type: 'button', onclick: () => { S.ui.expForm = null; paintEvent(); } }, t('cancel')),
      f.id && twoTap(t('del'), async () => {
        try {
          await rpc('delete_expense', { p_event: ev.id, p_code: S.code, p_id: f.id });
          await fnCall({ action: 'sweep', event: ev.id, code: S.code }).catch(() => {});
          S.ui.expForm = null; await reload();
        } catch (x) { fail(x); }
      }, 'btn small danger', 'x-delete')));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const amount = Math.round(Number(f.amount));
    if (!amount || amount < 1) { err.textContent = t('needAmount'); err.hidden = false; return; }
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true; S.ui.busy = true;
    try {
      const optouts = [...f.optouts].filter(id => participants.some(a => a.id === id));
      let id = f.id;
      if (id) {
        await rpc('update_expense', { p_event: ev.id, p_code: S.code, p_id: id, p_payer: f.payer, p_amount: amount, p_item: f.item, p_optouts: optouts });
      } else {
        const hostName = S.atts.find(a => a.is_host)?.name || '';
        id = await rpc('add_expense', { p_event: ev.id, p_code: S.code, p_payer: f.payer, p_amount: amount, p_item: f.item,
          p_logged_by: S.role === 'master' ? 'master' : hostName, p_optouts: optouts });
        if (f.files.length) toast(t('uploading'));
        for (const file of f.files) await fnCall({ action: 'upload', event: ev.id, code: S.code, expense: id }, await shrink(file));
      }
      S.ui.expForm = null;
    } catch (x) { fail(x); }
    S.ui.busy = false; btn.disabled = false;
    await reload();
  });
  return form;
}

boot();
