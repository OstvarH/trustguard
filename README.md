# trustguard

[![CI](https://github.com/OstvarH/trustguard/actions/workflows/ci.yml/badge.svg)](https://github.com/OstvarH/trustguard/actions/workflows/ci.yml)

A trust account that refuses to spend one client's money on another, in TypeScript.

**[Open the live demo](https://ostvarh.github.io/trustguard/)** and try to break it.

[![The bank is off by 2,700.00 and the likely cause is named](docs/demo.png)](https://ostvarh.github.io/trustguard/)

## The problem

Lawyers and real estate brokerages hold deposits for many clients in one bank account. The account
can look healthy while one client's money has quietly paid for another. Two rules prevent that:

1. A payment may only use money of that client which the bank has cleared.
2. The bank, the book and the sum of all clients must show one figure: the three-way reconciliation.

## Use it

```ts
import { parseMoney, reconcile, TrustBook } from './src/index.ts';

const book = new TrustBook();
book.receive({
  date: '2026-04-01',
  client: '12 Oak St',
  from: 'R. Lee',
  amount: parseMoney('40,000.00'),
});
book.pay({
  date: '2026-04-08',
  client: '12 Oak St',
  to: 'Seller',
  amount: parseMoney('16,350.00'),
});

book.pay({ date: '2026-04-09', client: '40 Pine Rd', to: 'Seller', amount: 100n });
// TrustError: 40 Pine Rd has 0.00 available, not 1.00.
//             The other 23,650.00 in the account belongs to other clients.

const month = { date: '2026-04-30', balance: parseMoney('26,350.00'), seen: ['T1', 'T2'] };
reconcile(book, month).findings[0].message;
// "T2 may have two digits swapped: 16,350.00 in the book, 13,650.00 at the bank"
```

When the bank and the book differ, it looks for the usual causes: an item that was not ticked, one
taken twice, one on the wrong side, or two swapped digits. These are leads to check, not verdicts.

A returned deposit is always recorded, even when the money is already spent. The totals still agree
then, so the shortage is reported on its own.

## How it is tested

500 random books of 40 requests each. No payment or transfer may ever take a client below zero, a
refused request must change nothing, and the three totals must agree.

## Scope

It keeps the book in memory and handles one bank account in one currency. Trust rules differ by
place, so check yours: this is a method, not legal advice.

## Develop

```sh
pnpm install
pnpm check   # lint, types, tests, build and demo site
```

Node 22.18 or later. No runtime dependencies. MIT licence.
