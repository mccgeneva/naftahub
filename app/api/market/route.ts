import { NextResponse } from "next/server"
import { YAHOO_SYMBOLS, type MarketQuoteMap } from "@/lib/market-symbols"

// Numeric market data (used by the currency converter and trade tickets) is
// fetched server-side from Yahoo Finance's public *batch* spark endpoint — one
// request returns every requested symbol, which avoids the per-symbol rate
// limiting (HTTP 429) we hit when calling the chart endpoint in parallel.
// Results are cached in-memory for a short window so repeated client polls and
// multiple users share a single upstream call.
export const runtime = "nodejs"

const CACHE_TTL_MS = 15_000
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0 Safari/537.36"

type SparkResponse = {
  spark?: {
    result?: Array<{
      symbol?: string
      response?: Array<{
        meta?: {
          regularMarketPrice?: number
          chartPreviousClose?: number
          previousClose?: number
        }
      }>
    }>
  }
}

// Module-level cache shared across requests on the same server instance.
const cache = new Map<string, { quote: { price: number; changePct: number }; ts: number }>()

type SparkMeta = NonNullable<
  NonNullable<NonNullable<SparkResponse["spark"]>["result"]>[number]["response"]
>[number]["meta"]

function toQuote(meta: SparkMeta) {
  if (!meta || typeof meta.regularMarketPrice !== "number") return null
  const price = meta.regularMarketPrice
  const prevClose =
    typeof meta.chartPreviousClose === "number"
      ? meta.chartPreviousClose
      : typeof meta.previousClose === "number"
        ? meta.previousClose
        : price
  const changePct = prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0
  return { price, changePct: Number(changePct.toFixed(2)) }
}

// Yahoo's spark endpoint silently truncates large symbol lists (it returns only
// ~10 results when 20+ are requested), so we split into small chunks and fetch
// them in parallel. Each chunk retries on the alternate Yahoo host.
const CHUNK_SIZE = 8

async function fetchChunk(yahooSymbols: string[]): Promise<Record<string, { price: number; changePct: number }>> {
  const out: Record<string, { price: number; changePct: number }> = {}
  if (yahooSymbols.length === 0) return out
  const query = yahooSymbols.map((s) => encodeURIComponent(s)).join(",")
  const hosts = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]

  for (const host of hosts) {
    try {
      const res = await fetch(`https://${host}/v7/finance/spark?symbols=${query}&interval=1d&range=1d`, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        cache: "no-store",
      })
      if (!res.ok) continue
      const json = (await res.json()) as SparkResponse
      const results = json.spark?.result ?? []
      for (const r of results) {
        const meta = r.response?.[0]?.meta
        const quote = toQuote(meta)
        if (r.symbol && quote) out[r.symbol] = quote
      }
      // Got everything we asked for — no need to try the fallback host.
      if (Object.keys(out).length >= yahooSymbols.length) return out
    } catch {
      // try next host
    }
  }
  return out
}

// Fetch every requested Yahoo symbol by chunking the list and merging results.
async function fetchBatch(yahooSymbols: string[]): Promise<Record<string, { price: number; changePct: number }>> {
  if (yahooSymbols.length === 0) return {}
  const chunks: string[][] = []
  for (let i = 0; i < yahooSymbols.length; i += CHUNK_SIZE) {
    chunks.push(yahooSymbols.slice(i, i + CHUNK_SIZE))
  }
  const results = await Promise.all(chunks.map((c) => fetchChunk(c)))
  return Object.assign({}, ...results)
}

const SPOT_METALS: Record<string, string> = { "XAU/USD": "XAU", "XAG/USD": "XAG" }
const spotCache = new Map<string, { price: number; ts: number }>()
// futures / spot ratio, learned whenever both prices are available.
const basisCache = new Map<string, number>()
const DEFAULT_FUTURES_PREMIUM = 1.0075

async function fetchSpotMetal(code: string): Promise<number | null> {
  const hit = spotCache.get(code)
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) return hit.price
  try {
    const res = await fetch(`https://api.gold-api.com/price/${code}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    })
    if (!res.ok) return hit?.price ?? null
    const json = (await res.json()) as { price?: number }
    if (typeof json.price !== "number" || !(json.price > 0)) return hit?.price ?? null
    const price = Number(json.price.toFixed(2))
    spotCache.set(code, { price, ts: Date.now() })
    return price
  } catch {
    return hit?.price ?? null
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const requested = (searchParams.get("symbols") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)

  const displaySymbols = requested.length > 0 ? requested : Object.keys(YAHOO_SYMBOLS)
  // Resolve a display symbol to its upstream Yahoo symbol. Curated platform
  // symbols use the mapping; any other symbol (e.g. a ticker the user searched
  // and added to their watchlist) is passed through to Yahoo as-is.
  const yahooFor = (display: string) => YAHOO_SYMBOLS[display] ?? display
  const unique = Array.from(new Set(displaySymbols))

  const now = Date.now()
  const quotes: MarketQuoteMap = {}
  const staleYahoo: string[] = []

  // Serve fresh cache hits immediately; collect the rest for a batch fetch.
  for (const display of unique) {
    const yahoo = yahooFor(display)
    const cached = cache.get(yahoo)
    if (cached && now - cached.ts < CACHE_TTL_MS) {
      quotes[display] = cached.quote
    } else {
      staleYahoo.push(yahoo)
    }
  }

  if (staleYahoo.length > 0) {
    const fetched = await fetchBatch(staleYahoo)
    for (const display of unique) {
      const yahoo = yahooFor(display)
      const q = fetched[yahoo]
      if (q) {
        cache.set(yahoo, { quote: q, ts: now })
        quotes[display] = q
      } else {
        // Fall back to the last known value if the upstream omitted it.
        const cached = cache.get(yahoo)
        if (cached) quotes[display] = cached.quote
      }
    }
  }

  // Yahoo only offers COMEX gold FUTURES (GC=F), which trade at a premium to
  // spot. Override the spot metals with a real spot price; keep the futures
  // daily % change (same intraday move) and fall back to futures on failure.
  await Promise.all(
    unique
      .filter((d) => SPOT_METALS[d])
      .map(async (display) => {
        const code = SPOT_METALS[display]
        const futures = quotes[display]?.price
        const spot = await fetchSpotMetal(code)
        if (spot != null) {
          // Remember the futures premium so a later spot outage still yields spot.
          if (typeof futures === "number" && futures > 0) basisCache.set(code, futures / spot)
          quotes[display] = { price: spot, changePct: quotes[display]?.changePct ?? 0 }
        } else if (typeof futures === "number" && futures > 0) {
          // Never show raw COMEX futures as spot: strip the last known premium.
          const ratio = basisCache.get(code) ?? DEFAULT_FUTURES_PREMIUM
          quotes[display] = {
            price: Number((futures / ratio).toFixed(2)),
            changePct: quotes[display]?.changePct ?? 0,
          }
        }
      }),
  )

  return NextResponse.json(
    { quotes, updatedAt: new Date().toISOString() },
    {
      headers: {
        "Cache-Control": "public, s-maxage=15, stale-while-revalidate=60",
      },
    },
  )
}
