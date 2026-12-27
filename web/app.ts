import { formatMoney, parseMoney } from '../src/money.ts';
import { reconcile } from '../src/reconcile.ts';
import { bankEffect, type Entry, TrustBook, TrustError } from '../src/trust-book.ts';

const el = (id: string) => document.getElementById(id)!;
const $ = parseMoney;
const OAK = '12 Oak St';
const ELM = '7 Elm Ave';
const PINE = '40 Pine Rd';
const COLOURS: Record<string, string> = { [OAK]: '#1f6f78', [ELM]: '#96650a', [PINE]: '#7a5ea8' };
const STATEMENT = '2026-04-30';

let book: TrustBook;
let unticked: Set<string>;
/** What the bank did wrong, as a change to its balance. */
let slip: bigint;

function reset(): void {
  book = new TrustBook();
  unticked = new Set();
  slip = 0n;
  book.receive({ date: '2026-04-01', client: OAK, from: 'R. Lee', amount: $('40,000.00') });
  book.receive({ date: '2026-04-02', client: PINE, from: 'S. Khan', amount: $('18,500.00') });
  book.pay({ date: '2026-04-08', client: OAK, to: 'Commission', amount: $('16,350.00') });
  book.receive({
    date: '2026-04-20',
    client: ELM,
    from: 'M. Roy',
    amount: $('25,000.00'),
    clearsOn: '2026-04-27',
  });
}

function show(tone: 'good' | 'bad', text: string, list: string[] = []): void {
  const p = document.createElement('p');
  p.textContent = text;
  const ul = document.createElement('ul');
  for (const item of list) {
    const li = document.createElement('li');
    li.textContent = item;
    ul.append(li);
  }
  el('say').className = tone;
  el('say').replaceChildren(p, ...(list.length ? [ul] : []));
}

/** Runs a request against the book. A refusal is the point of the demo, so it is shown in full. */
function attempt(done: string, action: () => void): void {
  try {
    action();
    draw();
    if (check().ok) show('good', done);
  } catch (error) {
    if (!(error instanceof TrustError)) throw error;
    draw();
    show('bad', `Refused. ${error.message}`);
  }
}

function check() {
  const seen = book.entries.filter((e) => bankEffect(e) !== 0n && !unticked.has(e.id));
  const balance = seen.reduce((sum, e) => sum + bankEffect(e), slip);
  return reconcile(book, { date: STATEMENT, balance, seen: seen.map((e) => e.id) });
}

const ACTIONS: [string, () => void][] = [
  [
    "Pay Pine's bill with Oak's money",
    () =>
      attempt('', () => {
        const amount = book.balance(PINE) + $('5,000.00');
        book.pay({ date: '2026-04-28', client: PINE, to: 'Seller', amount });
      }),
  ],
  [
    "Spend Elm's deposit before it clears",
    () =>
      attempt("Elm's deposit has cleared by now, so this payment was allowed.", () => {
        const late = book.entries.some((e) => e.date > '2026-04-22');
        const date = late ? '2026-04-28' : '2026-04-22';
        book.pay({ date, client: ELM, to: 'Seller', amount: $('10,000.00') });
      }),
  ],
  [
    'Pay Oak 5,000 the right way',
    () =>
      attempt(
        'Paid. Oak had enough of its own cleared money, and all three totals still agree.',
        () => {
          book.pay({ date: '2026-04-28', client: OAK, to: 'Seller', amount: $('5,000.00') });
        },
      ),
  ],
  [
    'Make the bank swap two digits',
    () => {
      // The commission cheque for 16,350.00 is taken as 13,650.00.
      slip = $('2,700.00');
      draw();
    },
  ],
  [
    "Return Oak's deposit",
    () =>
      attempt('', () => {
        const last = book.entries.at(-1)!.date;
        book.returned({ date: last > '2026-04-28' ? last : '2026-04-28', receipt: 'T1' });
      }),
  ],
  [
    'Start again',
    () => {
      reset();
      draw();
    },
  ],
];

function describe(e: Entry): string {
  switch (e.kind) {
    case 'receipt':
      return `Deposit from ${e.from}${e.clearsOn > e.date ? `, clears ${day(e.clearsOn)}` : ''}`;
    case 'payment':
      return `Paid to ${e.to}`;
    case 'transfer':
      return `Moved to ${e.toClient}: ${e.reason}`;
    case 'returned':
      return `Bank returned deposit ${e.receipt}`;
  }
}

const day = (date: string) =>
  new Date(date).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function draw(): void {
  const r = check();
  const held = book.clients
    .map((c) => ({ c, amount: book.balance(c) }))
    .filter((x) => x.amount > 0n);
  const top = [r.bank, r.book, held.reduce((s, x) => s + x.amount, 0n)].reduce(
    (a, b) => (a > b ? a : b),
    1n,
  );
  const height = (n: bigint) => `${Math.max(0, (Number(n) / Number(top)) * 100)}%`;
  const off = r.difference !== 0n ? ' off' : '';
  const column = (title: string, total: bigint, parts: string) =>
    `<div><div class="bar">${parts}</div><p class="cap">${title}<b>${formatMoney(total)}</b></p></div>`;
  el('bars').innerHTML =
    column(
      'Bank, adjusted',
      r.bank,
      `<div class="plain${off}" style="height:${height(r.bank)}"></div>`,
    ) +
    column('Book', r.book, `<div class="plain" style="height:${height(r.book)}"></div>`) +
    column(
      'Clients',
      r.clients,
      held
        .map(
          (x) =>
            `<div style="height:${height(x.amount)};background:${COLOURS[x.c]}">${x.c}<br>${formatMoney(x.amount)}</div>`,
        )
        .join(''),
    );

  el('log').replaceChildren(
    ...book.entries.map((e) => {
      const row = document.createElement('tr');
      const sign = bankEffect(e) < 0n ? '-' : '';
      row.innerHTML = `<td>${day(e.date)}</td><td><span class="dot" style="background:${COLOURS[e.client]}"></span>${e.client}<br><span class="note">${e.id}. ${describe(e)}</span></td><td>${sign}${formatMoney(e.amount)}</td><td></td>`;
      const tick = document.createElement('input');
      tick.type = 'checkbox';
      tick.checked = !unticked.has(e.id);
      tick.setAttribute('aria-label', `${e.id} is on the bank statement`);
      tick.onchange = () => {
        if (tick.checked) unticked.delete(e.id);
        else unticked.add(e.id);
        draw();
      };
      row.lastElementChild!.append(tick);
      return row;
    }),
  );

  if (r.difference !== 0n) {
    const leads = r.findings.map((f) => f.message);
    show(
      'bad',
      `The bank is ${formatMoney(r.difference)} away from the book. ${leads.length ? 'Check this first:' : 'No usual mistake explains it.'}`,
      leads,
    );
  } else if (r.shortages.length > 0) {
    show(
      'bad',
      'The totals agree, but money is missing:',
      r.shortages.map(
        (s) => `${s.client} is short by ${formatMoney(s.amount)}. The office has to cover it.`,
      ),
    );
  } else {
    const waiting = r.outstanding.length;
    show(
      'good',
      waiting
        ? `All three agree, counting ${waiting} ${waiting === 1 ? 'entry' : 'entries'} the bank has not shown yet.`
        : 'All three agree. Every cent belongs to someone.',
    );
  }
}

for (const [label, action] of ACTIONS) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.onclick = action;
  el('try').append(button);
}
reset();
draw();
