import { NextResponse } from "next/server"
import { YAHOO_SYMBOLS } from "@/lib/market-symbols"

// Fast single-symbol quote for the Heartbeat Monitor. Yahoo updates every few
// seconds; for spot metals the futures move is re-based onto the real spot
// level (gold-api refreshes only ~once a minute), so the trace keeps ticking
// while the price level stays spot.
export const runtime = "nodejs"

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0 Safari/537.36"
const FAST_TTL_MS = 1500
const SPOT_TTL_MS = 30_000
const SPOT_METALS: Record<string, string> = { "XAU/USD": "XAU", "XAG/USD": "XAG" }
const DEFAULT_FUTURES_PREMIUM = 1.0075

const fastCache = new Map<string, { price: number; ts: number }>()
const spotCache = new Map<string, { price: number; ts: number }>()
const ratioCache = new Map<string, number>()

async function fetchYahoo(symbol: string): Promise<number | null> {
  const hit = fastCache.get(symbol)
  if (hit && Date.now() - hit.ts < FAST_TTL_MS) return hit.price
  for (const host of ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]) {
    try {
      const res = await fetch(
        `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1m&range=1d&_=${Date.now()}`,
        { headers: { "User-Agent": UA, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(4000) },
      )
      if (!res.ok) continue
      const json = (await res.json()) as {
        chart?: { result?: Array<{ meta?: { regularMarketPrice?: number } }> }
      }
      const price = json.chart?.result?.[0]?.meta?.regularMarketPrice
      if (typeof price === "number" && price > 0) {
        fastCache.set(symbol, { price, ts: Date.now() })
        return price
      }
    } catch {
      // try next host
    }
  }
  return hit?.price ?? null
}

async function fetchSpot(code: string): Promise<{ price: number; fresh: boolean } | null> {
  const hit = spotCache.get(code)
  if (hit && Date.now() - hit.ts < SPOT_TTL_MS) return { price: hit.price, fresh: false }
  try {
    const res = await fetch(`https://api.gold-api.com/price/${code}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    })
    if (res.ok) {
      const json = (await res.json()) as { price?: number }
      if (typeof json.price === "number" && json.price > 0) {
        spotCache.set(code, { price: json.price, ts: Date.now() })
        return { price: json.price, fresh: true }
      }
    }
  } catch {
    // fall through
  }
  return hit ? { price: hit.price, fresh: false } : null
}

export async function GET(request: Request) {
  const symbol = new URL(request.url).searchParams.get("symbol")?.trim()
  if (!symbol) return NextResponse.json({ error: "symbol required" }, { status: 400 })

  const yahoo = YAHOO_SYMBOLS[symbol] ?? symbol
  const metal = SPOT_METALS[symbol]
  const [futures, spot] = await Promise.all([fetchYahoo(yahoo), metal ? fetchSpot(metal) : Promise.resolve(null)])

  let price: number | null = futures
  if (metal) {
    if (futures != null && spot?.fresh) ratioCache.set(metal, futures / spot.price)
    if (futures != null) {
      const ratio = ratioCache.get(metal) ?? (spot ? futures / spot.price : DEFAULT_FUTURES_PREMIUM)
      price = futures / ratio
    } else {
      price = spot?.price ?? null
    }
  }

  if (price == null) return NextResponse.json({ error: "unavailable" }, { status: 503 })
  return NextResponse.json(
    { symbol, price: Number(price.toFixed(symbol.includes("JPY") ? 3 : price > 50 ? 2 : 5)), ts: Date.now() },
    { headers: { "Cache-Control": "no-store" } },
  )
}
