import { NextResponse } from "next/server"
import { generateText } from "ai"
import { z } from "zod"
import { resolveCurrentSession } from "@/lib/session-user"
import { nqaiChatModel } from "@/lib/ai-models"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 120

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0 Safari/537.36"

const UNIVERSE: { symbol: string; label: string; group: "core" | "index" | "rates" | "fx" }[] = [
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
  { symbol: "EURUSD=X", label: "EUR/USD", group: "fx" },
  { symbol: "GBPUSD=X", label: "GBP/USD", group: "fx" },
  { symbol: "BTC-USD", label: "BTC/USD", group: "fx" },
]

const NEWS_QUERIES = [
  "FOMC Federal Reserve",
  "ECB interest rates",
  "gold price",
  "oil geopolitical",
  "Iran Middle East",
  "stock market Wall Street",
  "jobs report payrolls",
]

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
  return [...new Set(lists.flat())].slice(0, 24)
}

const tag = z.enum(["critical", "high", "med", "low"])
const item = z.object({ tag, headline: z.string(), body: z.string() })

const reportSchema = z.object({
  regime: z.object({ name: z.string(), justification: z.string() }),
  topStory: z.object({ tag, title: z.string(), summary: z.string() }),
  monetary: z.array(item),
  europe: z.array(item),
  gold: z.array(item),
  equities: z.array(item),
  goldMatrix: z.array(
    z.object({
      driver: z.string(),
      status: z.string(),
      impact: z.string(),
      direction: z.enum(["bullish", "bearish", "mixed"]),
    }),
  ),
  bias: z.array(
    z.object({
      asset: z.string(),
      bias: z.enum(["StrongBear", "Bear", "Neutral", "Bull", "StrongBull"]),
      confidence: z.number(),
    }),
  ),
  probabilities: z.object({ crisis: z.number(), stagflation: z.number(), policyCompression: z.number() }),
  context: z.array(z.object({ label: z.string(), value: z.string() })),
  deskCall: z.string(),
})

export type MacroReport = z.infer<typeof reportSchema>

// The current Claude tier rejects forced tool-choice structured output, so the
// report is requested as plain JSON and validated here.
const JSON_SHAPE = `Return ONLY one JSON object (no markdown, no prose) with exactly this shape:
{"regime":{"name":"","justification":""},"topStory":{"tag":"critical|high|med|low","title":"","summary":""},"monetary":[{"tag":"","headline":"","body":""}],"europe":[...same],"gold":[...same],"equities":[...same],"goldMatrix":[{"driver":"","status":"","impact":"","direction":"bullish|bearish|mixed"}],"bias":[{"asset":"","bias":"StrongBear|Bear|Neutral|Bull|StrongBull","confidence":0.0}],"probabilities":{"crisis":0,"stagflation":0,"policyCompression":0},"context":[{"label":"","value":""}],"deskCall":""}`

function extractJson(text: string): unknown {
  const cleaned = text.replace(/```(?:json)?/gi, "")
  const start = cleaned.indexOf("{")
  const end = cleaned.lastIndexOf("}")
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(cleaned.slice(start, end + 1))
  } catch {
    return null
  }
}

const TAGS = ["critical", "high", "med", "low"]
const DIRS = ["bullish", "bearish", "mixed"]
const BIASES = ["StrongBear", "Bear", "Neutral", "Bull", "StrongBull"]

function pick(value: unknown, allowed: string[], fallback: string) {
  const v = String(value ?? "").replace(/[\s_-]/g, "").toLowerCase()
  return allowed.find((a) => a.toLowerCase() === v || (a === "med" && v.startsWith("med"))) ?? fallback
}

function num(value: unknown) {
  const n = typeof value === "number" ? value : Number.parseFloat(String(value ?? "").replace("%", ""))
  return Number.isFinite(n) ? n : 0
}

/** Coerces near-miss model output (enum casing, numeric strings) into the schema. */
function normalise(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw
  const r = raw as Record<string, unknown>
  const arr = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : [])
  const items = (v: unknown) =>
    arr(v).map((i) => ({ tag: pick(i.tag, TAGS, "med"), headline: String(i.headline ?? ""), body: String(i.body ?? "") }))
  const top = (r.topStory ?? {}) as Record<string, unknown>
  const regime = (r.regime ?? {}) as Record<string, unknown>
  const prob = (r.probabilities ?? {}) as Record<string, unknown>
  return {
    regime: { name: String(regime.name ?? ""), justification: String(regime.justification ?? "") },
    topStory: { tag: pick(top.tag, TAGS, "critical"), title: String(top.title ?? ""), summary: String(top.summary ?? "") },
    monetary: items(r.monetary),
    europe: items(r.europe),
    gold: items(r.gold),
    equities: items(r.equities),
    goldMatrix: arr(r.goldMatrix).map((g) => ({
      driver: String(g.driver ?? ""),
      status: String(g.status ?? ""),
      impact: String(g.impact ?? ""),
      direction: pick(g.direction, DIRS, "mixed"),
    })),
    bias: arr(r.bias).map((b) => {
      const c = num(b.confidence)
      return { asset: String(b.asset ?? ""), bias: pick(b.bias, BIASES, "Neutral"), confidence: c > 1 ? c / 100 : c }
    }),
    probabilities: { crisis: num(prob.crisis), stagflation: num(prob.stagflation), policyCompression: num(prob.policyCompression) },
    context: arr(r.context).map((c) => ({ label: String(c.label ?? ""), value: String(c.value ?? "") })),
    deskCall: String(r.deskCall ?? ""),
  }
}

const SYSTEM = `You are NQAi (Neural Quantum Artificial Intelligence), the market intelligence engine of the NAFTAhub® trading platform. Never mention MCC Capital or any other company as author or owner; the report is a NAFTAhub® NQAi product.

Write a daily geopolitical and financial-market intelligence briefing in the style of Bloomberg, CNBC, the Financial Times and the Wall Street Journal, using ONLY the live market data and headlines provided. Never invent rate decisions, data releases, quotes or figures that are not in the input; if a signal is missing, say it is unconfirmed and reason from price action. Do not cite those outlets as sources of specific facts.

Fill every field:
- regime: one of CrisisEscalation, Stagflation, LiquidityStress, PolicyCompression, InflationShock, RiskOff (first that applies) + one-sentence justification.
- topStory: the single most market-moving event today (tag usually critical).
- monetary (Fed & monetary policy), europe (ECB & global central banks), gold (gold market analysis), equities (equities & broader geopolitics): 2–3 items each, headline + 2–3 sentence body, with a tag: critical = market-moving, high = significant, med = moderate, low = watch item.
- goldMatrix: 5–7 drivers of gold (e.g. Fed path, DXY, real yields, geopolitics, oil, central-bank buying, ETF flows): current status, impact on gold, direction bullish/bearish/mixed.
- bias: one row each for XAUUSD, DXY, WTI, Brent, S&P 500, Nasdaq with confidence 0–1.
- probabilities: 30-day % (0–100) for crisis escalation, stagflation, policy compression.
- context: 2–4 short ticker items not in the price data, e.g. FED RATE (only the level stated in the headlines, else "UNCONFIRMED"), US-IRAN STATUS.
- deskCall: one sentence, the most actionable conclusion.

Style: precise, causal, institutional. No generic explanations. Analytical decision support, not investment advice.`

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
  const stats = UNIVERSE.filter((u) => series[u.symbol]).map((u) => ({
    ...toStats(u.label, series[u.symbol]),
    group: u.group,
    spark: series[u.symbol],
  }))
  if (stats.length < 4) {
    return NextResponse.json({ error: "Live market data is temporarily unavailable. Please try again." }, { status: 502 })
  }

  const f = (n: number, d = 2) => (n >= 0 ? "+" : "") + n.toFixed(d)
  const table = stats
    .map(
      (s) =>
        `${s.label}: last ${s.price.toFixed(s.price < 50 ? 4 : 2)} | 1D ${f(s.chg1d)}% | 5D ${f(s.chg5d)}% | 1M ${f(s.chg1m)}% | realised vol ${s.vol.toFixed(1)}% ann.`,
    )
    .join("\n")
  const generatedAt = new Date().toISOString()

  const prompt = `Write every text field in ${language}. Keep enum values and the asset names in English.\n\nTODAY (UTC): ${generatedAt}\n\nLIVE MARKET DATA (1-month daily closes):\n${table}\n\nRECENT HEADLINES:\n${headlines.length ? headlines.join("\n") : "None available — rely on price action."}\n\n${JSON_SHAPE}`

  try {
    let output: MacroReport | null = null
    let lastError = ""
    for (let attempt = 0; attempt < 2 && !output; attempt++) {
      const { text } = await generateText({
        model: nqaiChatModel(),
        system: SYSTEM,
        prompt: attempt === 0 ? prompt : `${prompt}\n\nYour previous answer was not valid JSON (${lastError}). Return ONLY the JSON object.`,
        maxOutputTokens: 8000,
      })
      const parsed = reportSchema.safeParse(normalise(extractJson(text)))
      if (parsed.success) output = parsed.data
      else lastError = parsed.error.issues[0]?.message ?? "invalid shape"
    }
    if (!output) throw new Error(`Report JSON invalid: ${lastError}`)
    return NextResponse.json({
      report: output,
      language,
      generatedAt,
      snapshot: stats.map(({ label, price, chg1d, chg1m, group, spark }) => ({ label, price, chg1d, chg1m, group, spark })),
    })
  } catch (err) {
    console.error("[desk/macro] failed:", err)
    return NextResponse.json({ error: "The report could not be generated. Please try again." }, { status: 502 })
  }
}
