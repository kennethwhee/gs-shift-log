// Only usage has a zero floor. Keep the measured stocks and receipts unchanged.
export function limestoneNumber(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// Preserve the existing two-decimal truncation and floating-point correction.
export function truncateLimestoneTons(value) {
  const number = limestoneNumber(value);
  if (number === null) return null;
  return Math.trunc((number + Math.sign(number) * 1e-9) * 100) / 100;
}

export function nonnegativeLimestoneUsage(tons) {
  return Number.isFinite(tons) ? Math.max(0, tons) : null;
}

export function calculateLimestoneUsage(start, receipt, end) {
  if (![start, receipt, end].every(Number.isFinite)) return null;
  return nonnegativeLimestoneUsage(truncateLimestoneTons(start + receipt - end));
}
