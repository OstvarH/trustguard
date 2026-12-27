import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMoney, reconcile, TrustBook, TrustError } from '../src/index.ts';
import { random } from './random.ts';

const $ = parseMoney;
const sample = () => {
  const book = new TrustBook();
  book.receive({ date: '2026-04-01', client: 'Oak St', from: 'Lee', amount: $('20,000.00') });
  book.receive({
    date: '2026-04-02',
    client: 'Elm Ave',
    from: 'Roy',
    amount: $('15,000.00'),
    clearsOn: '2026-04-07',
  });
  return book;
};

test("one client's money never pays for another", () => {
  const book = sample();
  assert.throws(
    () => book.pay({ date: '2026-04-08', client: 'Elm Ave', to: 'Seller', amount: $('15,000.01') }),
    (e: Error) => e instanceof TrustError && /belongs to other clients/.test(e.message),
  );
  assert.equal(book.entries.length, 2);
});

test('a deposit cannot be spent before it clears', () => {
  const book = sample();
  const pay = (date: string) =>
    book.pay({ date, client: 'Elm Ave', to: 'Seller', amount: $('15,000.00') });
  assert.throws(() => pay('2026-04-06'), /has not cleared yet/);
  pay('2026-04-07');
  assert.equal(book.balance('Elm Ave'), 0n);
});

test('a returned deposit that was already spent shows as a shortage', () => {
  const book = sample();
  book.pay({ date: '2026-04-03', client: 'Oak St', to: 'Seller', amount: $('5,000.00') });
  book.returned({ date: '2026-04-05', receipt: 'T1' });
  assert.deepEqual(book.shortages(), [{ client: 'Oak St', amount: $('5,000.00') }]);
  assert.equal(book.available('Oak St', '2026-04-09'), 0n);
  assert.throws(() => book.returned({ date: '2026-04-06', receipt: 'T1' }), /already returned/);
  const r = reconcile(book, {
    date: '2026-04-09',
    balance: $('10,000.00'),
    seen: ['T1', 'T2', 'T3', 'T4'],
  });
  assert.equal(r.difference, 0n);
  assert.equal(r.ok, false);
});

test('a returned deposit that never cleared leaves nothing behind', () => {
  const book = sample();
  book.returned({ date: '2026-04-03', receipt: 'T2' });
  assert.equal(book.balance('Elm Ave'), 0n);
  assert.equal(book.available('Elm Ave', '2026-04-03'), 0n);
  book.receive({ date: '2026-04-03', client: 'Elm Ave', from: 'Roy', amount: 500n });
  assert.equal(book.available('Elm Ave', '2026-04-03'), 500n);
});

test('a transfer needs a reason and changes no total', () => {
  const book = sample();
  const p = { date: '2026-04-03', client: 'Oak St', toClient: 'Pine Rd', amount: $('1,000.00') };
  assert.throws(() => book.transfer({ ...p, reason: ' ' }), /reason/);
  const before = book.total();
  book.transfer({ ...p, reason: 'Buyer moved to another property' });
  assert.equal(book.total(), before);
  assert.equal(book.balance('Pine Rd'), $('1,000.00'));
});

test('all three totals agree once items on their way are counted', () => {
  const book = sample();
  book.pay({ date: '2026-04-03', client: 'Oak St', to: 'Seller', amount: $('4,000.00') });
  const r = reconcile(book, { date: '2026-04-30', balance: $('35,000.00'), seen: ['T1', 'T2'] });
  assert.deepEqual([r.bank, r.book, r.clients], [$('31,000.00'), $('31,000.00'), $('31,000.00')]);
  assert.deepEqual(
    r.outstanding.map((e) => e.id),
    ['T3'],
  );
  assert.ok(r.ok);
});

test('it names the likely mistake behind a difference', () => {
  const book = sample();
  book.pay({ date: '2026-04-03', client: 'Oak St', to: 'Seller', amount: $('4,310.00') });
  const all = ['T1', 'T2', 'T3'];
  const right = $('30,690.00');
  const messages = (balance: bigint, seen = all) =>
    reconcile(book, { date: '2026-04-30', balance, seen })
      .findings.map((f) => f.message)
      .join();
  assert.equal(messages(right), '');
  assert.match(messages(right, ['T1', 'T2']), /T3 .*not ticked/);
  assert.match(messages(right + $('4,310.00')), /T3 .*may not have it/);
  assert.match(messages(right - $('4,310.00')), /T3 .*twice/);
  assert.match(messages(right + $('8,620.00')), /T3 .*wrong side/);
  assert.match(messages(right + $('900.00')), /T3 .*4,310.00 in the book, 3,410.00 at the bank/);
  assert.equal(messages(right + 7n), '');
});

test('bad entries are refused and leave no trace', () => {
  const book = sample();
  const ok = { date: '2026-04-05', client: 'Oak St', from: 'x', amount: 1n };
  assert.throws(() => book.receive({ ...ok, date: '2026-02-30' }), /not a date/);
  assert.throws(() => book.receive({ ...ok, date: '2026-03-31' }), /already at/);
  assert.throws(() => book.receive({ ...ok, amount: 0n }), /more than zero/);
  assert.throws(() => book.receive({ ...ok, client: ' ' }), /needs a client/);
  assert.throws(() => book.receive({ ...ok, clearsOn: '2026-04-04' }), /clear before/);
  assert.throws(
    () => reconcile(book, { date: '2026-04-30', balance: 0n, seen: ['T9'] }),
    RangeError,
  );
  assert.equal(book.entries.length, 2);
  assert.throws(() => {
    (book.entries[0] as { amount: bigint }).amount = 0n;
  }, TypeError);
});

test('500 random books: no payment ever takes a client below zero, and the totals agree', () => {
  let refused = 0;
  for (let seed = 1; seed <= 500; seed++) {
    const rng = random(seed);
    const int = (n: number) => Math.floor(rng() * n);
    const book = new TrustBook();
    const names = ['A', 'B', 'C', 'D'];
    let day = 1;
    const date = (d = day) => `2026-05-${String(Math.min(d, 31)).padStart(2, '0')}`;
    for (let i = 0; i < 40; i++) {
      if (rng() < 0.4) day++;
      const client = names[int(4)]!;
      const amount = BigInt(1 + int(90_000));
      const before = new Map(names.map((n) => [n, book.balance(n)]));
      const roll = rng();
      try {
        if (roll < 0.4)
          book.receive({ date: date(), client, from: 'x', amount, clearsOn: date(day + int(4)) });
        else if (roll < 0.8) book.pay({ date: date(), client, to: 'x', amount });
        else book.transfer({ date: date(), client, toClient: names[int(4)]!, amount, reason: 'x' });
      } catch (e) {
        assert.ok(e instanceof TrustError);
        refused++;
        for (const n of names) assert.equal(book.balance(n), before.get(n));
      }
      for (const n of names) assert.ok(book.balance(n) >= 0n, `seed ${seed}`);
    }
    const moves = book.entries.filter((e) => e.kind !== 'transfer');
    const seen = moves.filter(() => rng() < 0.8);
    const balance = seen.reduce((s, e) => s + (e.kind === 'receipt' ? e.amount : -e.amount), 0n);
    const r = reconcile(book, { date: '2026-05-31', balance, seen: seen.map((e) => e.id) });
    assert.ok(r.ok, `seed ${seed}`);
  }
  assert.ok(refused > 1000);
});
