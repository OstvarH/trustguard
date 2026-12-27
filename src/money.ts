/** Reads "1,234.56", "-12" or "(80.00)" into whole cents. Anything unclear is refused. */
export function parseMoney(text: string): bigint {
  const match = /^(-|\()?\$?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(\))?$/.exec(text.trim());
  if (!match || (match[1] === '(') !== (match[4] === ')')) {
    throw new Error(`"${text}" is not an amount`);
  }
  const cents = BigInt(match[2]!.replaceAll(',', '')) * 100n + BigInt(match[3] ?? '0');
  return match[1] ? -cents : cents;
}

export function formatMoney(cents: bigint): string {
  const digits = (cents < 0n ? -cents : cents).toString().padStart(3, '0');
  const whole = digits.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ',');
  return `${cents < 0n ? '-' : ''}${whole}.${digits.slice(-2)}`;
}
