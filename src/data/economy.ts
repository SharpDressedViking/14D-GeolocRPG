/**
 * Global coin balance knobs (playtest 20/12: "too many coins, nothing to spend them on").
 * Everything you pay goes through cost(), every coin you receive through income().
 */
export const ECONOMY = { cost: 1.3, income: 0.7 };

/** A price/cost after the global multiplier. */
export function cost(n: number): number {
  return n <= 0 ? 0 : Math.max(1, Math.round(n * ECONOMY.cost));
}
/** Coins received after the global multiplier. */
export function income(n: number): number {
  return n <= 0 ? 0 : Math.max(1, Math.round(n * ECONOMY.income));
}
