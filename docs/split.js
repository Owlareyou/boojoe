// BooJoe split + settle-up math. Pure functions, shared by the page and the tests.
//
// Who's in the split: attendees whose status is "in" or "maybe" and whose
// in_split flag is on (the host can untick no-shows). Each expense can also
// leave people out ("not in on this one").
// Shares are rounded to whole NT$ per person; the host absorbs the leftover.

const EPS = 1e-7;

/**
 * @param {object} d
 * @param {{id:string,status:string,in_split:boolean,is_host?:boolean}[]} d.attendees
 * @param {{id:string,payer_id:string,amount:number}[]} d.expenses
 * @param {{expense_id:string,attendee_id:string}[]} [d.optouts]
 * @returns {{paid:Object<string,number>, owed:Object<string,number>, net:Object<string,number>,
 *            perExpense:Object<string,string[]>, absorber:string|null, total:number}}
 */
export function computeSplit({ attendees, expenses, optouts = [] }) {
  const ids = attendees.map(a => a.id);
  const known = new Set(ids);
  const base = attendees.filter(a => a.in_split && (a.status === 'in' || a.status === 'maybe')).map(a => a.id);
  const out = new Map();
  for (const o of optouts) {
    if (!out.has(o.expense_id)) out.set(o.expense_id, new Set());
    out.get(o.expense_id).add(o.attendee_id);
  }

  const paid = {}, exact = {};
  for (const id of ids) { paid[id] = 0; exact[id] = 0; }
  const perExpense = {};
  let total = 0;

  for (const x of expenses) {
    if (!known.has(x.payer_id)) continue;
    const amount = Math.round(x.amount);
    total += amount;
    paid[x.payer_id] += amount;
    const skip = out.get(x.id) || new Set();
    let who = base.filter(id => !skip.has(id));
    if (who.length === 0) who = [x.payer_id];     // nobody to share with: the payer keeps it
    perExpense[x.id] = who;
    for (const id of who) exact[id] += amount / who.length;
  }

  // The host absorbs the rounding leftover. Without a host, the biggest payer does.
  const host = attendees.find(a => a.is_host);
  let absorber = host ? host.id : null;
  if (!absorber && expenses.length) {
    absorber = ids.reduce((best, id) => (paid[id] > (paid[best] ?? -1) ? id : best), null);
  }

  const owed = {};
  let others = 0;
  for (const id of ids) {
    if (id === absorber) continue;
    owed[id] = Math.round(exact[id] + EPS);       // round half up
    others += owed[id];
  }
  if (absorber) owed[absorber] = total - others;

  const net = {};
  for (const id of ids) net[id] = paid[id] - (owed[id] || 0);
  return { paid, owed, net, perExpense, absorber, total };
}

/**
 * Fewest transfers that settle the balances (net > 0: gets money back).
 * Exact for up to 18 people with a non-zero balance, greedy above that.
 * @param {Object<string,number>} net
 * @returns {{from:string,to:string,amount:number}[]}
 */
export function settle(net) {
  const people = Object.entries(net).filter(([, v]) => v !== 0)
    .sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
  if (people.length === 0) return [];
  const groups = people.length <= 18 ? zeroSumGroups(people) : [people];
  const transfers = [];
  for (const g of groups) transfers.push(...greedy(g));
  return transfers.sort((a, b) => b.amount - a.amount || (a.from < b.from ? -1 : 1));
}

// Split people into as many zero-sum groups as possible; each group of k
// people then settles in k-1 transfers, which gives the minimum overall.
function zeroSumGroups(people) {
  const n = people.length, full = (1 << n) - 1;
  const sum = new Int32Array(1 << n), dp = new Int8Array(1 << n), from = new Int8Array(1 << n);
  for (let m = 1; m <= full; m++) {
    const low = 31 - Math.clz32(m & -m);
    sum[m] = sum[m & (m - 1)] + people[low][1];
    let best = -1, arg = 0;
    for (let i = 0; i < n; i++) {
      if (!(m & (1 << i))) continue;
      const v = dp[m ^ (1 << i)];
      if (v > best) { best = v; arg = i; }
    }
    dp[m] = best + (sum[m] === 0 ? 1 : 0);
    from[m] = arg;
  }
  const groups = [];
  let cur = [], m = full;
  while (m) {
    const i = from[m];
    cur.push(people[i]);
    m ^= 1 << i;
    if (sum[m] === 0) { groups.push(cur); cur = []; }
  }
  if (cur.length) groups.push(cur);
  return groups;
}

function greedy(group) {
  const debt = group.filter(p => p[1] < 0).map(([id, v]) => ({ id, v: -v }));
  const cred = group.filter(p => p[1] > 0).map(([id, v]) => ({ id, v }));
  const out = [];
  while (debt.length && cred.length) {
    debt.sort((a, b) => b.v - a.v); cred.sort((a, b) => b.v - a.v);
    const d = debt[0], c = cred[0], amt = Math.min(d.v, c.v);
    out.push({ from: d.id, to: c.id, amount: amt });
    d.v -= amt; c.v -= amt;
    if (!d.v) debt.shift();
    if (!c.v) cred.shift();
  }
  return out;
}

/** Attach paid marks to transfer lines: a line is crossed off when a mark with the same from, to and amount exists. */
export function withMarks(transfers, marks = []) {
  const pool = [...marks];
  return transfers.map(t => {
    const i = pool.findIndex(m => m.from_id === t.from && m.to_id === t.to && m.amount === t.amount);
    const mark = i >= 0 ? pool.splice(i, 1)[0] : null;
    return { ...t, paid: !!mark, markId: mark ? mark.id : null };
  });
}

/** Everything the money view and the hub need for one event. */
export function eventMoney({ attendees, expenses, optouts, marks }) {
  const split = computeSplit({ attendees, expenses, optouts });
  const lines = withMarks(settle(split.net), marks);
  return { ...split, lines, unpaid: lines.filter(l => !l.paid).length };
}
