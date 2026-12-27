import { formatMoney } from './money.ts';

interface Base {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  amount: bigint;
}
export type Entry = Base &
  (
    | { kind: 'receipt'; client: string; from: string; clearsOn: string }
    | { kind: 'payment'; client: string; to: string }
    | { kind: 'transfer'; client: string; toClient: string; reason: string }
    | { kind: 'returned'; client: string; receipt: string }
  );

/** A request the book refused. Nothing was recorded. */
export class TrustError extends Error {
  override name = 'TrustError';
}

/**
 * Money held for other people. All of it sits in one bank account, but every cent belongs to one
 * client, and a payment can only use money of that client which the bank has cleared.
 *
 * Entries are only ever added. A mistake is corrected with a new entry, never by changing an old one.
 */
export class TrustBook {
  private readonly log: Entry[] = [];

  get entries(): readonly Entry[] {
    return this.log;
  }

  get clients(): string[] {
    const names = this.log.flatMap((e) =>
      e.kind === 'transfer' ? [e.client, e.toClient] : [e.client],
    );
    return [...new Set(names)];
  }

  /** Records a deposit. It counts as held at once, but can be spent only from the clearing date. */
  receive(p: {
    date: string;
    client: string;
    from: string;
    amount: bigint;
    clearsOn?: string;
  }): Entry {
    const clearsOn = p.clearsOn ?? p.date;
    this.check(p.date, p.amount, p.client);
    checkDate(clearsOn);
    if (clearsOn < p.date) throw new TrustError('A deposit cannot clear before it arrives');
    return this.record({ ...p, kind: 'receipt', clearsOn });
  }

  pay(p: { date: string; client: string; to: string; amount: bigint }): Entry {
    this.check(p.date, p.amount, p.client);
    this.requireFunds(p.client, p.amount, p.date);
    return this.record({ ...p, kind: 'payment' });
  }

  /** Moves money between clients inside the account. The reason is required: an auditor will ask. */
  transfer(p: {
    date: string;
    client: string;
    toClient: string;
    amount: bigint;
    reason: string;
  }): Entry {
    this.check(p.date, p.amount, p.client);
    if (!p.toClient.trim() || p.toClient === p.client) {
      throw new TrustError('A transfer needs two different clients');
    }
    if (!p.reason.trim()) throw new TrustError('A transfer needs a written reason');
    this.requireFunds(p.client, p.amount, p.date);
    return this.record({ ...p, kind: 'transfer' });
  }

  /**
   * The bank returned a deposit. This is always recorded, because it has happened. If the money was
   * already spent the client goes below zero, and shortages() reports it until someone covers it.
   */
  returned(p: { date: string; receipt: string }): Entry {
    const receipt = this.log.find((e) => e.id === p.receipt);
    if (receipt?.kind !== 'receipt') throw new TrustError(`There is no deposit ${p.receipt}`);
    if (this.isReturned(receipt.id))
      throw new TrustError(`Deposit ${p.receipt} was already returned`);
    this.check(p.date, receipt.amount, receipt.client);
    const { amount, client } = receipt;
    return this.record({ ...p, kind: 'returned', amount, client });
  }

  /** Everything held for a client, cleared or not. */
  balance(client: string): bigint {
    return this.sum(client, () => true);
  }

  /** What may be paid out for a client on a date. */
  available(client: string, date: string): bigint {
    const cleared = this.sum(client, (r) => r.clearsOn <= date || this.isReturned(r.id));
    return cleared > 0n ? cleared : 0n;
  }

  /** The balance of the account according to the book. Transfers do not change it. */
  total(): bigint {
    return this.log.reduce((sum, e) => sum + bankEffect(e), 0n);
  }

  shortages(): { client: string; amount: bigint }[] {
    return this.clients
      .map((client) => ({ client, amount: -this.balance(client) }))
      .filter((s) => s.amount > 0n);
  }

  private sum(client: string, counts: (r: Entry & { kind: 'receipt' }) => boolean): bigint {
    let sum = 0n;
    for (const e of this.log) {
      if (e.kind === 'transfer') {
        if (e.client === client) sum -= e.amount;
        if (e.toClient === client) sum += e.amount;
      } else if (e.client === client && (e.kind !== 'receipt' || counts(e))) sum += bankEffect(e);
    }
    return sum;
  }

  private isReturned(receipt: string): boolean {
    return this.log.some((e) => e.kind === 'returned' && e.receipt === receipt);
  }

  private requireFunds(client: string, amount: bigint, date: string): void {
    const available = this.available(client, date);
    if (amount <= available) return;
    const waiting = this.balance(client) - available;
    const others = this.total() - this.balance(client);
    throw new TrustError(
      [
        `${client} has ${formatMoney(available)} available, not ${formatMoney(amount)}.`,
        waiting > 0n ? `${formatMoney(waiting)} has not cleared yet.` : '',
        others > 0n
          ? `The other ${formatMoney(others)} in the account belongs to other clients.`
          : '',
      ]
        .filter(Boolean)
        .join(' '),
    );
  }

  private check(date: string, amount: bigint, client: string): void {
    checkDate(date);
    const last = this.log.at(-1)?.date;
    if (last && date < last)
      throw new TrustError(`The book is already at ${last}. Use that date or later`);
    if (amount <= 0n) throw new TrustError('The amount must be more than zero');
    if (!client.trim()) throw new TrustError('Every entry needs a client');
  }

  private record(entry: DistributiveOmit<Entry, 'id'>): Entry {
    const recorded = Object.freeze({ ...entry, id: `T${this.log.length + 1}` }) as Entry;
    this.log.push(recorded);
    return recorded;
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** How an entry changes the bank account. */
export function bankEffect(e: Entry): bigint {
  if (e.kind === 'receipt') return e.amount;
  return e.kind === 'transfer' ? 0n : -e.amount;
}

export function checkDate(date: string): void {
  const time = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== date) {
    throw new TrustError(`"${date}" is not a date`);
  }
}
