/**
 * Run the fixed steps one frame owes, but stop once they have taken budgetMs,
 * so a big colony at high speed slows the simulation instead of freezing the
 * page. Always runs at least one due tick. Returns the time left to carry over;
 * whole steps that did not fit are dropped, not owed. Only the pace depends on
 * the clock: the sequence of ticks is the same.
 */
export function runDueTicks(accumulator, stepSeconds, budgetMs, tick, now = () => performance.now()) {
  const start = now();
  let left = accumulator;
  while (left >= stepSeconds) {
    tick();
    left -= stepSeconds;
    if (now() - start >= budgetMs) return left % stepSeconds;
  }
  return left;
}
