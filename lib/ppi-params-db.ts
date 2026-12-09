import "server-only"
import { query } from "@/lib/db"
import { DEFAULT_PPI_PARAMS, normalizePpiParams, type PpiParams } from "@/lib/ppi-params"

/**
 * Persisted leverage PPI pricing. One row per scope:
 *   scope = 'global'   → applies to every customer
 *   scope = <ownerId>  → override for one customer (data owner / master)
 * Resolution: customer override → global → built-in defaults.
 */

let ready: Promise<void> | null = null
function ensureTable(): Promise<void> {
  if (!ready) {
    ready = query(
      `CREATE TABLE IF NOT EXISTS ppi_params (
         scope       text PRIMARY KEY,
         base_rate   numeric NOT NULL,
         floor_rate  numeric NOT NULL,
         cap_ratio   integer NOT NULL,
         taper       numeric NOT NULL,
         updated_at  timestamptz NOT NULL DEFAULT now()
       )`,
    ).then(() => undefined)
    ready.catch(() => {
      ready = null
    })
  }
  return ready
}

type Row = { scope: string; base_rate: string; floor_rate: string; cap_ratio: number; taper: string; updated_at: string }

function rowToParams(r: Row): PpiParams {
  return normalizePpiParams({
    baseRate: Number(r.base_rate),
    floorRate: Number(r.floor_rate),
    capRatio: Number(r.cap_ratio),
    taper: Number(r.taper),
  })
}

export interface PpiParamsRow extends PpiParams {
  scope: string
  updatedAt: string
}

export async function listPpiParams(): Promise<PpiParamsRow[]> {
  await ensureTable()
  const res = await query<Row>(`SELECT * FROM ppi_params ORDER BY updated_at DESC`)
  return res.rows.map((r) => ({ scope: r.scope, updatedAt: String(r.updated_at), ...rowToParams(r) }))
}

/** Never throws — falls back to defaults so fee calculation always works. */
export async function getPpiParamsForOwner(ownerId: string | null | undefined): Promise<PpiParams> {
  try {
    await ensureTable()
    const scopes = ownerId ? [ownerId, "global"] : ["global"]
    const res = await query<Row>(`SELECT * FROM ppi_params WHERE scope = ANY($1)`, [scopes])
    const byScope = new Map(res.rows.map((r) => [r.scope, r]))
    const hit = (ownerId && byScope.get(ownerId)) || byScope.get("global")
    return hit ? rowToParams(hit) : { ...DEFAULT_PPI_PARAMS }
  } catch (err) {
    console.log("[v0] PPI params read failed (using defaults):", (err as Error).message)
    return { ...DEFAULT_PPI_PARAMS }
  }
}

export async function savePpiParams(scope: string, params: PpiParams): Promise<PpiParams> {
  await ensureTable()
  const p = normalizePpiParams(params)
  await query(
    `INSERT INTO ppi_params (scope, base_rate, floor_rate, cap_ratio, taper, updated_at)
     VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (scope) DO UPDATE SET
       base_rate = EXCLUDED.base_rate, floor_rate = EXCLUDED.floor_rate,
       cap_ratio = EXCLUDED.cap_ratio, taper = EXCLUDED.taper, updated_at = now()`,
    [scope, p.baseRate, p.floorRate, p.capRatio, p.taper],
  )
  return p
}

export async function deletePpiParams(scope: string): Promise<void> {
  await ensureTable()
  await query(`DELETE FROM ppi_params WHERE scope = $1`, [scope])
}
