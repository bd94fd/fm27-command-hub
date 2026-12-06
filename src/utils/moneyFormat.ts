/**
 * Single consistent compact currency formatter used across every card, bullet,
 * KPI strip, and analyst summary.
 */
export function formatClubMoney(
  amount: number | null | undefined,
  currencySymbol = '£'
): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return '--';
  }
  const abs = Math.abs(amount);
  const formatted =
    abs >= 1_000_000
      ? `${currencySymbol}${(abs / 1_000_000).toFixed(2)}M`
      : abs >= 1_000
        ? `${currencySymbol}${Math.round(abs / 1_000).toLocaleString()}K`
        : `${currencySymbol}${Math.round(abs).toLocaleString()}`;
  return amount < 0 ? `-${formatted}` : formatted;
}

/** Exact weekly amount, e.g. `£1,234/wk`. Returns `--` when the save has no figure. */
export function formatWeeklyAmount(
  amount: number | null | undefined,
  currencySymbol = '£'
): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '--';
  return `${currencySymbol}${Math.round(amount).toLocaleString()}/wk`;
}

/** Compact money with an explicit sign, for change labels such as `+£12K` or `-£1.20M`. */
export function formatSignedClubMoney(
  amount: number | null | undefined,
  currencySymbol = '£'
): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '--';
  const sign = amount >= 0 ? '+' : '-';
  return `${sign}${formatClubMoney(Math.abs(amount), currencySymbol)}`;
}
