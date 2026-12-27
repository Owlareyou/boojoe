// Unit tests for the split + settle-up math. Run: node --test tests/split.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSplit, settle, withMarks, eventMoney } from '../docs/split.js';

const att = (id, status = 'in', extra = {}) => ({ id, status, in_split: true, ...extra });
const sumOf = o => Object.values(o).reduce((a, b) => a + b, 0);

test('even split, one payer', () => {
  const s = computeSplit({ attendees: [att('H', 'in', { is_host: true }), att('A'), att('B')],
    expenses: [{ id: 'x', payer_id: 'H', amount: 900 }] });
  assert.deepEqual(s.owed, { H: 300, A: 300, B: 300 });
  assert.deepEqual(s.net, { H: 600, A: -300, B: -300 });
  assert.deepEqual(settle(s.net), [
    { from: 'A', to: 'H', amount: 300 }, { from: 'B', to: 'H', amount: 300 }]);
});

test('rounding: whole NT$, host absorbs the leftover', () => {
  const s = computeSplit({ attendees: [att('H', 'in', { is_host: true }), att('A'), att('B')],
    expenses: [{ id: 'x', payer_id: 'A', amount: 1000 }] });
  assert.equal(s.owed.A, 333);
  assert.equal(s.owed.B, 333);
  assert.equal(s.owed.H, 334, 'host takes the extra dollar');
  assert.equal(sumOf(s.net), 0);
  for (const v of Object.values(s.owed)) assert.ok(Number.isInteger(v));
});

test('rounding goes the other way too (host may pay a dollar less)', () => {
  // 200/3 = 66.67 -> others round up to 67, host gets 66
  const s = computeSplit({ attendees: [att('H', 'in', { is_host: true }), att('A'), att('B')],
    expenses: [{ id: 'x', payer_id: 'A', amount: 200 }] });
  assert.deepEqual(s.owed, { H: 66, A: 67, B: 67 });
  assert.equal(sumOf(s.net), 0);
});

test('maybes are in the split; "can\'t make it" and unticked are not', () => {
  const s = computeSplit({ attendees: [att('H', 'in', { is_host: true }), att('M', 'maybe'), att('O', 'out'),
    att('N', 'in', { in_split: false })],
    expenses: [{ id: 'x', payer_id: 'H', amount: 400 }] });
  assert.deepEqual(s.owed, { H: 200, M: 200, O: 0, N: 0 });
});

test('"not in on this one" per expense', () => {
  const s = computeSplit({
    attendees: [att('H', 'in', { is_host: true }), att('A'), att('B')],
    expenses: [{ id: 'food', payer_id: 'H', amount: 900 }, { id: 'beer', payer_id: 'A', amount: 600 }],
    optouts: [{ expense_id: 'beer', attendee_id: 'B' }] });
  // food 300 each; beer 300 for H and A only
  assert.deepEqual(s.owed, { H: 600, A: 600, B: 300 });
  assert.deepEqual(s.net, { H: 300, A: 0, B: -300 });
  assert.deepEqual(settle(s.net), [{ from: 'B', to: 'H', amount: 300 }]);
});

test('an expense everyone opted out of stays with its payer', () => {
  const s = computeSplit({ attendees: [att('H', 'in', { is_host: true }), att('A')],
    expenses: [{ id: 'x', payer_id: 'A', amount: 500 }],
    optouts: [{ expense_id: 'x', attendee_id: 'H' }, { expense_id: 'x', attendee_id: 'A' }] });
  assert.deepEqual(s.net, { H: 0, A: 0 });
  assert.deepEqual(settle(s.net), []);
});

test('payer who isn\'t in the split still gets paid back', () => {
  const s = computeSplit({ attendees: [att('H', 'in', { is_host: true }), att('A'), att('P', 'out')],
    expenses: [{ id: 'x', payer_id: 'P', amount: 1000 }] });
  assert.deepEqual(s.owed, { H: 500, A: 500, P: 0 });
  assert.equal(settle(s.net).length, 2);
});

test('fewest transfers: finds zero-sum pairs instead of a greedy chain', () => {
  // Greedy (largest first) would need 4; pairing (A,D),(B,E),(C,F)... gives 3.
  const net = { A: -7, B: -5, C: -3, D: 7, E: 5, F: 3 };
  const t = settle(net);
  assert.equal(t.length, 3);
  assert.deepEqual(t, [
    { from: 'A', to: 'D', amount: 7 }, { from: 'B', to: 'E', amount: 5 }, { from: 'C', to: 'F', amount: 3 }]);
});

test('fewest transfers: tricky case where greedy is not optimal', () => {
  const net = { a: -10, b: -10, c: -5, d: 15, e: 6, f: 4 };
  // Optimal groups: {b,c,d} (=0) and {a,e,f} (=0) -> 4 transfers
  assert.equal(settle(net).length, 4);
});

test('settle always balances everyone', () => {
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  for (let round = 0; round < 200; round++) {
    const n = 2 + Math.floor(rand() * 12);
    const attendees = Array.from({ length: n }, (_, i) =>
      att('p' + i, rand() < 0.8 ? 'in' : 'maybe', { is_host: i === 0, in_split: rand() < 0.9 }));
    const expenses = Array.from({ length: 1 + Math.floor(rand() * 6) }, (_, i) =>
      ({ id: 'x' + i, payer_id: 'p' + Math.floor(rand() * n), amount: 1 + Math.floor(rand() * 5000) }));
    const optouts = expenses.flatMap(x => attendees.filter(() => rand() < 0.15)
      .map(a => ({ expense_id: x.id, attendee_id: a.id })));
    const s = computeSplit({ attendees, expenses, optouts });
    assert.equal(sumOf(s.net), 0);
    assert.equal(sumOf(s.owed), s.total);
    const bal = { ...s.net };
    const t = settle(s.net);
    for (const { from, to, amount } of t) {
      assert.ok(amount > 0 && Number.isInteger(amount));
      bal[from] += amount; bal[to] -= amount;
    }
    for (const v of Object.values(bal)) assert.equal(v, 0);
    const nonzero = Object.values(s.net).filter(v => v).length;
    assert.ok(t.length <= Math.max(0, nonzero - 1));
  }
});

test('paid marks cross lines off; unpaid count', () => {
  const lines = withMarks([{ from: 'A', to: 'H', amount: 300 }, { from: 'B', to: 'H', amount: 300 }],
    [{ id: 'm1', from_id: 'B', to_id: 'H', amount: 300 }, { id: 'stale', from_id: 'B', to_id: 'H', amount: 999 }]);
  assert.deepEqual(lines.map(l => l.paid), [false, true]);
  assert.equal(lines[1].markId, 'm1');
  const m = eventMoney({ attendees: [att('H', 'in', { is_host: true }), att('A'), att('B')],
    expenses: [{ id: 'x', payer_id: 'H', amount: 900 }], optouts: [],
    marks: [{ id: 'm1', from_id: 'B', to_id: 'H', amount: 300 }] });
  assert.equal(m.unpaid, 1);
});

test('no expenses: nothing owed', () => {
  const m = eventMoney({ attendees: [att('H', 'in', { is_host: true })], expenses: [], optouts: [], marks: [] });
  assert.equal(m.lines.length, 0);
  assert.equal(m.unpaid, 0);
});
