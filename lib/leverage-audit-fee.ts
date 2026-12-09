/**
 * Leverage audit & compliance fee.
 *
 * Applying for a leveraged trading line always triggers an audit / compliance
 * review and a verification handshake with the Treasury bank partner. The
 * partner bills the platform for this work whether the line is ultimately
 * ACCEPTED or REJECTED, so the cost is charged to the client at the moment they
 * confirm the application — not at approval.
 *
 * Fee = 0.001% × leverage multiplier × the FACE VALUE requested as leverage,
 * where the face value is the buying power (equity × ratio):
 *
 *     buyingPower = equity × ratio
 *     fee         = 0.00001 × ratio × buyingPower
 *                 = 0.00001 × equity × ratio²
 *
 * Worked example: €100,000 equity at 1:10 → buying power €1,000,000 →
 *     fee = 0.00001 × 10 × 1,000,000 = €100.00
 *
 * The fee is charged in the leverage line's own currency to the client's Master
 * Account. Supported multiplier range is 1:2 … 1:30.
 */

import { ppiFromTrustScore } from "@/lib/ppi-trust"
import { MAX_FEE_LEVERAGE_RATIO } from "@/lib/leverage-rates"
import { DEFAULT_PPI_PARAMS, type PpiParams } from "@/lib/ppi-params"

/** 0.001% = 0.00001 as a decimal. */
export const LEVERAGE_AUDIT_FEE_RATE = 0.00001

/** Round half-up to 2 decimals (currency-safe). */
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/**
 * Compute the audit & compliance fee for a leverage application.
 *
 * @param equity  The client's own margin allocated to the line.
 * @param ratio   The leverage multiplier (e.g. 10 for 1:10).
 * @returns       The fee (>= 0), rounded to 2 decimals. Returns 0 for any
 *                non-finite or non-positive input so it can never produce a
 *                bogus charge.
 */
export function leverageAuditFee(equity: number, ratio: number): number {
  if (!Number.isFinite(equity) || !Number.isFinite(ratio)) return 0
  if (equity <= 0 || ratio <= 0) return 0
  const feeRatio = Math.min(ratio, MAX_FEE_LEVERAGE_RATIO)
  const buyingPower = equity * feeRatio
  return round2(LEVERAGE_AUDIT_FEE_RATE * feeRatio * buyingPower)
}

/**
 * Payment Protection Insurance (PPI) premium.
 *
 * A leveraged position is insured at 0.75% of the FULL buying power (the
 * leveraged position being protected) — a leverage-specific rate set below the
 * platform-standard 1% PPI to keep leverage affordable. Charged to the Master
 * Account together with the audit fee on confirmation.
 *
 * Worked example: €100,000 equity at 1:10 → buying power €1,000,000 →
 *     PPI = 0.75% × 1,000,000 = €7,500.00
 */
export const LEVERAGE_PPI_RATE = 0.0075

/**
 * Minimum PPI premium as a share of the FULL insured buying power. Real-world
 * cover for a leveraged position costs at least ~0.6% of the amount insured
 * (e.g. EUR 85M → at least ~EUR 500k), so a good trust score can lower the
 * premium down to this floor but never below it.
 */
export const LEVERAGE_PPI_MIN_RATE = 0.006

/**
 * Compute the PPI premium for a leverage application.
 *
 * The premium insures the FULL buying power (equity × ratio) — unlike the audit
 * fee it is NOT capped at the 1:30 level, because the insured exposure is the
 * whole leveraged position. Base = 0.75% of buying power. When a Guarantees
 * Accumulator `trustScore` is supplied the adopted trust-score formula is
 * applied (base/100 × score), but the result is floored at
 * LEVERAGE_PPI_MIN_RATE × buying power so insurance is never priced below a
 * realistic market minimum. With no score the base premium is returned.
 * Returns 0 for any non-finite or non-positive input.
 */
export function leveragePpiPremium(
  equity: number,
  ratio: number,
  trustScore?: number,
  params?: PpiParams,
): number {
  if (!Number.isFinite(equity) || !Number.isFinite(ratio)) return 0
  if (equity <= 0 || ratio <= 0) return 0
  const p = params ?? { ...DEFAULT_PPI_PARAMS, baseRate: LEVERAGE_PPI_RATE, floorRate: LEVERAGE_PPI_MIN_RATE }
  const insured = equity * Math.min(ratio, p.capRatio)
  const taperF = ratio > 30 && p.taper > 0 ? Math.pow(30 / ratio, p.taper) : 1
  const base = round2(p.baseRate * taperF * insured)
  if (trustScore === undefined) return base
  const floor = round2(p.floorRate * taperF * insured)
  return round2(Math.max(floor, ppiFromTrustScore(base, trustScore)))
}

/** The full set of upfront charges for a leverage application. */
export interface LeverageApplicationCharges {
  /** Buying power the charges are based on (equity × ratio). */
  buyingPower: number
  /** Audit & compliance / Treasury-partner verification fee. */
  auditFee: number
  /** Payment Protection Insurance premium. */
  ppi: number
  /** Combined amount debited to the Master Account on confirmation. */
  total: number
}

/**
 * Compute the complete upfront cost of a leverage application: the audit &
 * compliance fee plus the PPI premium, both charged immediately to the Master
 * Account on confirmation whether the line is accepted or rejected.
 */
export function leverageApplicationCharges(
  equity: number,
  ratio: number,
  trustScore?: number,
  params?: PpiParams,
): LeverageApplicationCharges {
  const auditFee = leverageAuditFee(equity, ratio)
  const ppi = leveragePpiPremium(equity, ratio, trustScore, params)
  const buyingPower = Number.isFinite(equity) && Number.isFinite(ratio) && equity > 0 && ratio > 0 ? equity * ratio : 0
  return { buyingPower, auditFee, ppi, total: round2(auditFee + ppi) }
}
