import { NextResponse } from "next/server"
import { generateText } from "ai"
import { resolveCurrentSession } from "@/lib/session-user"
import { nqaiChatModel } from "@/lib/ai-models"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 120

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0 Safari/537.36"

const UNIVERSE: { symbol: string; label: string; group: "core" | "index" | "rates" }[] = [
  { symbol: "GC=F", label: "XAUUSD (Gold)", group: "core" },
  { symbol: "DX-Y.NYB", label: "DXY (US Dollar Index)", group: "core" },
  { symbol: "CL=F", label: "USOIL (WTI Crude)", group: "core" },
  { symbol: "BZ=F", label: "UKOIL (Brent Crude)", group: "core" },
  { symbol: "^GSPC", label: "S&P 500", group: "index" },
  { symbol: "^IXIC", label: "Nasdaq Composite", group: "index" },
  { symbol: "^DJI", label: "Dow Jones", group: "index" },
  { symbol: "^NYA", label: "NYSE Composite", group: "index" },
  { symbol: "^FTSE", label: "FTSE 100 (LSEG)", group: "index" },
  { symbol: "^FCHI", label: "CAC 40", group: "index" },
  { symbol: "FTSEMIB.MI", label: "FTSE MIB (Italy)", group: "index" },
  { symbol: "^TNX", label: "US 10Y Treasury yield", group: "rates" },
]

const NEWS_QUERIES = ["FOMC Federal Reserve", "ECB interest rates", "oil geopolitical", "jobs report payrolls"]

type Stats = {
  label: string
  price: number
  chg1d: number
  chg5d: number
  chg1m: number
  vol: number
}

const pct = (a: number, b: number) => (b > 0 ? ((a - b) / b) * 100 : 0)

async function fetchSeries(symbols: string[]): Promise<Record<string, number[]>> {
  const out: Record<string, number[]> = {}
  const q = symbols.map(encodeURIComponent).join(",")
  for (const host of ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]) {
    try {
      const res = await fetch(`https://${host}/v7/finance/spark?symbols=${q}&interval=1d&range=1mo`, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        cache: "no-store",
      })
      if (!res.ok) continue
      const json = (await res.json()) as {
        spark?: { result?: { symbol?: string; response?: { meta?: { regularMarketPrice?: number }; indicators?: { quote?: { close?: (number | null)[] }[] } }[] }[] }
      }
      for (const r of json.spark?.result ?? []) {
        const resp = r.response?.[0]
        const closes = (resp?.indicators?.quote?.[0]?.close ?? []).filter((x): x is number => typeof x === "number")
        const last = resp?.meta?.regularMarketPrice
        if (r.symbol && closes.length > 1) {
          if (typeof last === "number") closes[closes.length - 1] = last
          out[r.symbol] = closes
        }
      }
      if (Object.keys(out).length >= symbols.length) break
    } catch {
      // try the alternate host
    }
  }
  return out
}

function toStats(label: string, c: number[]): Stats {
  const last = c[c.length - 1]
  const rets = c.slice(1).map((v, i) => Math.log(v / c[i]))
  const mean = rets.reduce((s, r) => s + r, 0) / rets.length
  const sd = Math.sqrt(rets.reduce((s, r) => s + (r - mean) ** 2, 0) / Math.max(1, rets.length - 1))
  return {
    label,
    price: last,
    chg1d: pct(last, c[c.length - 2]),
    chg5d: pct(last, c[Math.max(0, c.length - 6)]),
    chg1m: pct(last, c[0]),
    vol: sd * Math.sqrt(252) * 100,
  }
}

async function fetchHeadlines(): Promise<string[]> {
  const lists = await Promise.all(
    NEWS_QUERIES.map(async (query) => {
      try {
        const res = await fetch(
          `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=0&newsCount=5`,
          { headers: { "User-Agent": UA }, cache: "no-store" },
        )
        if (!res.ok) return []
        const json = (await res.json()) as { news?: { title?: string; providerPublishTime?: number }[] }
        return (json.news ?? [])
          .filter((n) => n.title && !/yahoo/i.test(n.title))
          .map((n) => {
            const d = n.providerPublishTime ? new Date(n.providerPublishTime * 1000).toISOString().slice(0, 10) : ""
            return `${d} — ${n.title}`
          })
      } catch {
        return []
      }
    }),
  )
  return [...new Set(lists.flat())].slice(0, 16)
}

const SYSTEM = `You are NQAi (Neural Quantum AI), the institutional-grade macro trading intelligence engine of the NAFTAhub® trading platform. Never mention MCC Capital or any other company as the author or owner; the report is a NAFTAhub® NQAi product.

Model and forecast markets with a cross-asset, event-driven, regime-based approach, using ONLY the live market data and headlines provided. Never invent data releases, rate decisions or figures that are not in the input; where an input is missing, say the signal is unconfirmed and reason from price action.

Core assets: XAUUSD, DXY, USOIL, UKOIL. Equity layer: S&P 500, Nasdaq, Dow Jones, NYSE Composite, FTSE (LSEG), CAC 40, FTSE MIB.
Macro drivers: FOMC and Fed policy, ECB policy, geopolitics and war scenarios (escalation/containment), US and European labor data.

Per asset derive momentum, volatility, macro stress, liquidity conditions, safe-haven rotation and event-shock impact, then a directional bias (StrongBear, Bear, Neutral, Bull, StrongBull) and a confidence 0–1.

Regime hierarchy (pick the first that applies):
1 CrisisEscalation — war escalation + oil shock
2 Stagflation — inflation stress + oil strength + strong USD
3 LiquidityStress — DXY bullish AND gold bearish AND tightening liquidity
4 PolicyCompression — strong Fed/FOMC tightening signals
5 InflationShock — high macro-event composite without full crisis
6 RiskOff — default

Cross-asset logic: DXY up + gold down = liquidity-driven stress (not panic); DXY up + gold up = systemic fear / capital flight; oil up = inflation + geopolitical risk; equities down + DXY up = tightening financial conditions.

OUTPUT (plain text, no markdown symbols like # or *, use the section letters as headings in capitals):
A. MARKET REGIME — classification + brief justification.
B. ASSET BIAS TABLE — one line per core asset: Asset | Bias | Confidence | Key drivers.
C. INDEX OUTLOOK — one line per index: bias + sensitivity (rates, energy, liquidity).
D. SCENARIO MATRIX (30 DAYS) — per core asset: Bull case / Base case / Bear case with price levels derived from the data, and expected volatility behaviour.
E. PROBABILITY MODEL — Crisis %, Stagflation %, Policy compression % with one-line rationale each.
F. CROSS-MARKET INSIGHT — capital flows (USD vs gold vs oil), liquidity conditions, risk alignment.
End with one line: "Desk call:" and the single most actionable conclusion.

Style: hedge-fund macro desk. Concise, precise, causal. No generic explanations. This is decision support, not a summary. Close with a one-line disclaimer that this is analytical decision support, not investment advice.`

export async function POST(req: Request) {
  const session = await resolveCurrentSession().catch(() => null)
  if (!session) return NextResponse.json({ error: "Sign in required." }, { status: 401 })

  let language = "English"
  try {
    const body = (await req.json()) as { language?: unknown }
    if (typeof body.language === "string" && /^[\p{L}\p{M} ()-]{1,40}$/u.test(body.language.trim())) {
      language = body.language.trim()
    }
  } catch {
    // default language
  }

  const [series, headlines] = await Promise.all([fetchSeries(UNIVERSE.map((u) => u.symbol)), fetchHeadlines()])
  const stats = UNIVERSE.filter((u) => series[u.symbol]).map((u) => ({ ...toStats(u.label, series[u.symbol]), group: u.group }))
  if (stats.length < 4) {
    return NextResponse.json({ error: "Live market data is temporarily unavailable. Please try again." }, { status: 502 })
  }

  const f = (n: number, d = 2) => (n >= 0 ? "+" : "") + n.toFixed(d)
  const table = stats
    .map(
      (s) =>
        `${s.label}: last ${s.price.toFixed(s.price < 50 ? 3 : 2)} | 1D ${f(s.chg1d)}% | 5D ${f(s.chg5d)}% | 1M ${f(s.chg1m)}% | realised vol ${s.vol.toFixed(1)}% ann.`,
    )
    .join("\n")
  const generatedAt = new Date().toISOString()

  try {
    const { text } = await generateText({
      model: nqaiChatModel(),
      system: SYSTEM,
      prompt: `Write the full report in ${language}.\n\nTIMESTAMP (UTC): ${generatedAt}\n\nLIVE MARKET DATA (1-month daily closes):\n${table}\n\nRECENT MACRO HEADLINES:\n${headlines.length ? headlines.join("\n") : "None available — rely on price action."}\n\nAnalyze current market conditions and generate the full NQAi report.`,
    })
    return NextResponse.json({
      report: text.trim(),
      language,
      generatedAt,
      snapshot: stats.map(({ label, price, chg1d, chg1m, group }) => ({ label, price, chg1d, chg1m, group })),
    })
  } catch (err) {
    console.error("[desk/macro] failed:", err)
    return NextResponse.json({ error: "The report could not be generated. Please try again." }, { status: 502 })
  }
}
