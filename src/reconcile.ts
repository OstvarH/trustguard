import { formatMoney } from './money.ts';
import { bankEffect, checkDate, type Entry, type TrustBook } from './trust-book.ts';

export interface Bank {
  /** The date of the bank statement. */
  date: string;
  balance: bigint;
  /** Ids of the entries that appear on the statement. */
  seen: readonly string[];
}

/** A possible reason for a difference. It is a lead to check, not a verdict. */
export interface Finding {
  entry: Entry;
  message: string;
}

export interface ThreeWay {
  /** The statement balance, plus deposits on their way and less payments not cashed yet. */
  bank: bigint;
  book: bigint;
  /** The sum of what each client is owed. */
  clients: bigint;
  outstanding: Entry[];
  /** bank - book. Zero when they agree. */
  difference: bigint;
  /** Clients below zero. The three totals can agree while someone's money is missing. */
  shortages: { client: string; amount: bigint }[];
  ok: boolean;
  findings: Finding[];
}

/**
 * The three-way reconciliation of a trust account: bank, book and clients must show one figure. When
 * the bank does not, it looks for the usual mistakes behind the difference.
 */
export function reconcile(book: TrustBook, statement: Bank): ThreeWay {
  checkDate(statement.date);
  const seen = new Set(statement.seen);
  const moves = book.entries.filter((e) => bankEffect(e) !== 0n);
  for (const id of seen) {
    if (!moves.some((e) => e.id === id)) throw new RangeError(`The book has no bank entry ${id}`);
  }
  if (moves.some((e) => e.date > statement.date)) {
    throw new RangeError('The book has entries after the date of the statement');
  }
  const outstanding = moves.filter((e) => !seen.has(e.id));
  const bank = outstanding.reduce((sum, e) => sum + bankEffect(e), statement.balance);
  const total = book.total();
  const clients = book.clients.reduce((sum, c) => sum + book.balance(c), 0n);
  if (clients !== total) throw new Error('The clients do not add up to the book. This is a bug.');
  const difference = bank - total;
  const shortages = book.shortages();
  return {
    bank,
    book: total,
    clients,
    outstanding,
    difference,
    shortages,
    ok: difference === 0n && shortages.length === 0,
    findings: difference === 0n ? [] : explain(difference, moves, seen),
  };
}

function explain(difference: bigint, moves: readonly Entry[], seen: Set<string>): Finding[] {
  const findings: Finding[] = [];
  for (const entry of moves) {
    const effect = bankEffect(entry);
    const what = `${entry.id} (${formatMoney(entry.amount)})`;
    if (!seen.has(entry.id)) {
      if (difference === effect) {
        findings.push({ entry, message: `${what} may be on the statement but not ticked` });
      }
      continue;
    }
    if (difference === -effect) {
      findings.push({ entry, message: `${what} is ticked, but the bank may not have it` });
    }
    if (difference === effect) {
      findings.push({ entry, message: `The bank may have taken ${what} twice` });
    }
    if (difference === -2n * effect) {
      findings.push({ entry, message: `The bank may have put ${what} on the wrong side` });
    }
    // The bank moved a different amount than the book says. Was it the same digits, swapped?
    const atBank = entry.amount + (effect > 0n ? difference : -difference);
    if (isSwap(entry.amount, atBank)) {
      const amounts = `${formatMoney(entry.amount)} in the book, ${formatMoney(atBank)} at the bank`;
      findings.push({ entry, message: `${entry.id} may have two digits swapped: ${amounts}` });
    }
  }
  return findings;
}

/** True when two neighbouring digits changed places. Such a difference always divides by nine. */
function isSwap(a: bigint, b: bigint): boolean {
  if (b <= 0n || a === b || (a - b) % 9n !== 0n) return false;
  const x = a.toString();
  const y = b.toString().padStart(x.length, '0');
  if (x.length !== y.length) return false;
  const i = [...x].findIndex((digit, k) => digit !== y[k]);
  return x[i] === y[i + 1] && x[i + 1] === y[i] && x.slice(i + 2) === y.slice(i + 2);
}
