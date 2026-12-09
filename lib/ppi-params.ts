/**
 * Admin-tunable leverage PPI pricing parameters (client-safe, no server imports).
 *
 * Premium for a leverage line (equity × ratio = buying power):
 *
 *     insured  = equity × min(ratio, capRatio)
 *     taperF   = ratio > 30 ? (30 / ratio) ^ taper : 1
 *     base     = baseRate  × taperF × insured
 *     floor    = floorRate × taperF × insured
 *     PPI      = no trust score → base
 *                trust score   → max(floor, base / 100 × score)
 *
 * The defaults reproduce the historical pricing exactly (0.75% base, 0.6% floor,
 * full buying power insured, no taper).
 */

export interface PpiParams {
  /** Base premium as a FRACTION of the insured amount (0.0075 = 0.75%). */
  baseRate: number
  /** Minimum premium as a FRACTION of the insured amount (0.006 = 0.6%). */
  floorRate: number
  /** Leverage ratio above which extra buying power is not insured. */
  capRatio: number
  /** High-leverage discount exponent (0 = none, 1 = strongest). */
  taper: number
}

export const DEFAULT_PPI_PARAMS: PpiParams = {
  baseRate: 0.0075,
  floorRate: 0.006,
  capRatio: 500,
  taper: 0,
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n))
}

/** Coerce any input into a safe, bounded parameter set. */
export function normalizePpiParams(input: unknown): PpiParams {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>
  const num = (v: unknown, d: number) => {
    const n = Number(v)
    return Number.isFinite(n) ? n : d
  }
  const baseRate = clamp(num(raw.baseRate, DEFAULT_PPI_PARAMS.baseRate), 0, 0.05)
  const floorRate = clamp(num(raw.floorRate, DEFAULT_PPI_PARAMS.floorRate), 0, baseRate)
  const capRatio = clamp(Math.round(num(raw.capRatio, DEFAULT_PPI_PARAMS.capRatio)), 2, 500)
  const taper = clamp(num(raw.taper, DEFAULT_PPI_PARAMS.taper), 0, 1)
  return { baseRate, floorRate, capRatio, taper }
}

/**
 * Read the PPI params stamped on an approval record at submission
 * (`record.ppiParams`). Undefined for legacy records → callers fall back to
 * the defaults, so old applications keep the premium they were quoted.
 */
export function readStampedPpiParams(record: unknown): PpiParams | undefined {
  if (!record || typeof record !== "object") return undefined
  const raw = (record as Record<string, unknown>).ppiParams
  if (!raw || typeof raw !== "object") return undefined
  return normalizePpiParams(raw)
}

export function formatRatePct(fraction: number): string {
  return `${(fraction * 100).toFixed(2)}%`
}
