// Terminal function mnemonics adapted from the desk training handbook.
// Client-safe: parsed by the Trading Desk command line.

export type DeskFnView = "MENU" | "DES" | "FA" | "WEI" | "GLCO" | "WB" | "FX" | "MOST" | "ECO"

export type DeskFnAction =
  | { kind: "view"; view: DeskFnView }
  | { kind: "panel"; panel: "chart" | "messages" | "instruments" | "quotes" }
  | { kind: "headlines"; query: (symbol: string, arg: string) => string }
  | { kind: "search"; query: (symbol: string, arg: string) => string }
  | { kind: "unavailable" }

export type DeskFn = { code: string; title: string; group: string; desc: string; action: DeskFnAction }

const view = (v: DeskFnView): DeskFnAction => ({ kind: "view", view: v })
const news = (fixed: string): DeskFnAction => ({ kind: "headlines", query: (_s, arg) => arg || fixed })

export const DESK_FUNCTIONS: DeskFn[] = [
  { code: "MENU", title: "Function directory", group: "General", desc: "List every desk function", action: view("MENU") },
  { code: "MSG", title: "Desk messages", group: "General", desc: "Message the desk", action: { kind: "panel", panel: "messages" } },

  { code: "TOP", title: "Top news", group: "News", desc: "Main market headlines", action: news("markets") },
  { code: "N", title: "News", group: "News", desc: "Market headlines", action: news("markets") },
  { code: "READ", title: "Most read", group: "News", desc: "Popular market stories", action: news("stock market") },
  { code: "NSE", title: "News search", group: "News", desc: "NSE <keyword> — filter news by topic", action: news("earnings") },
  { code: "CN", title: "Company news", group: "News", desc: "News for the loaded security", action: { kind: "headlines", query: (s) => s.replace("/", "") } },
  { code: "NI", title: "News by topic", group: "News", desc: "NI ERN — earnings news monitor", action: { kind: "headlines", query: (_s, a) => (a === "ERN" ? "earnings" : a || "markets") } },
  { code: "BI", title: "Industry intelligence", group: "News", desc: "BI <sector> — industry headlines", action: { kind: "headlines", query: (_s, a) => (a ? `${a} industry` : "industry outlook") } },

  { code: "WEI", title: "World equity indices", group: "Equities", desc: "Global indices: Americas, Europe, Asia", action: view("WEI") },
  { code: "MOST", title: "Most active", group: "Equities", desc: "Volume leaders, gainers and losers", action: view("MOST") },
  { code: "MOV", title: "Top movers", group: "Equities", desc: "Largest movers up and down", action: view("MOST") },
  { code: "LVI", title: "Volume leaders", group: "Equities", desc: "Largest volume movers", action: view("MOST") },
  { code: "EQS", title: "Equity search", group: "Equities", desc: "EQS <name> — find listed companies", action: { kind: "search", query: (_s, a) => a } },

  { code: "DES", title: "Description", group: "Fundamentals", desc: "Company profile of the loaded security", action: view("DES") },
  { code: "FA", title: "Financial analysis", group: "Fundamentals", desc: "Statements, ratios, revenue, EPS", action: view("FA") },
  { code: "ERN", title: "Earnings", group: "Fundamentals", desc: "Reported EPS and revenue", action: view("FA") },
  { code: "EE", title: "Earnings & estimates", group: "Fundamentals", desc: "Earnings figures", action: view("FA") },
  { code: "DVD", title: "Dividends", group: "Fundamentals", desc: "Dividend data in the financials", action: view("FA") },
  { code: "ANR", title: "Analyst ratings", group: "Fundamentals", desc: "Analyst rating headlines", action: { kind: "headlines", query: (s) => `${s.replace("/", "")} analyst rating` } },
  { code: "RV", title: "Relative valuation", group: "Fundamentals", desc: "Requires a licensed terminal", action: { kind: "unavailable" } },
  { code: "SPLC", title: "Supply chain", group: "Fundamentals", desc: "Requires a licensed terminal", action: { kind: "unavailable" } },
  { code: "OWN", title: "Ownership", group: "Fundamentals", desc: "Requires a licensed terminal", action: { kind: "unavailable" } },

  { code: "GP", title: "Price graph", group: "Technical", desc: "Chart of the loaded security", action: { kind: "panel", panel: "chart" } },
  { code: "G", title: "Chart", group: "Technical", desc: "Chart with studies", action: { kind: "panel", panel: "chart" } },
  { code: "TECH", title: "Technical studies", group: "Technical", desc: "Add SMA, RSI, MACD in the chart", action: { kind: "panel", panel: "chart" } },
  { code: "HP", title: "Historical pricing", group: "Technical", desc: "Daily/weekly/monthly history", action: { kind: "panel", panel: "chart" } },

  { code: "WB", title: "World bonds", group: "Fixed income", desc: "Sovereign 2Y/10Y/30Y yields", action: view("WB") },
  { code: "BTMM", title: "Treasury & money markets", group: "Fixed income", desc: "Rates and treasury yields", action: view("WB") },
  { code: "FOMC", title: "Federal Reserve", group: "Fixed income", desc: "Fed headlines", action: news("Federal Reserve FOMC") },
  { code: "SECF", title: "Security finder", group: "Fixed income", desc: "SECF <issuer> — find securities", action: { kind: "search", query: (_s, a) => a } },
  { code: "BOND", title: "Bank instruments", group: "Fixed income", desc: "SBLC, BG, MTN catalogue", action: { kind: "panel", panel: "instruments" } },

  { code: "ECO", title: "Economic calendar", group: "Economics", desc: "Upcoming releases and events", action: view("ECO") },
  { code: "EVTS", title: "Events calendar", group: "Economics", desc: "Upcoming events", action: view("ECO") },
  { code: "ECFC", title: "Economic forecasts", group: "Economics", desc: "Forecast headlines", action: news("economic forecast") },

  { code: "GLCO", title: "Global commodities", group: "Commodities", desc: "Energy, metals, agriculture prices", action: view("GLCO") },
  { code: "FXC", title: "FX cross rates", group: "Currency", desc: "Major currency cross matrix", action: view("FX") },
  { code: "WCRS", title: "World currencies", group: "Currency", desc: "Major currency cross matrix", action: view("FX") },
]

// Yellow keys: market-sector suffixes from the handbook (AAPL EQUITY, CL1 CMDTY).
export const YELLOW_KEYS = new Set(["GOVT", "CORP", "MTGE", "M-MKT", "MUNI", "PFD", "EQUITY", "CMDTY", "COMDTY", "INDEX", "CRNCY", "CURNCY", "PORT"])

// Handbook tickers mapped to desk symbols.
const TICKER_ALIASES: Record<string, string> = {
  CL1: "WTI",
  CO1: "BRENT",
  NG1: "NG",
  XAU: "XAU/USD",
  XAG: "XAG/USD",
  EURUSD: "EUR/USD",
  USDJPY: "USD/JPY",
  BTCUSD: "BTC/USD",
  ETHUSD: "ETH/USD",
}

const FN_BY_CODE = new Map(DESK_FUNCTIONS.map((f) => [f.code, f]))

// Bloomberg exchange codes ("VOD LN Equity") mapped to the market-data ticker suffix.
const EXCHANGE_SUFFIX: Record<string, string> = {
  US: "", UN: "", UW: "", UQ: "", UA: "", UR: "",
  LN: ".L", GY: ".DE", GR: ".DE", GF: ".F", FP: ".PA", NA: ".AS", BB: ".BR", SM: ".MC",
  IM: ".MI", SW: ".SW", SE: ".SW", VX: ".SW", AV: ".VI", ID: ".IR", PL: ".LS",
  SS: ".ST", DC: ".CO", NO: ".OL", FH: ".HE",
  JP: ".T", JT: ".T", HK: ".HK", CH: ".SS", CS: ".SZ", KS: ".KS", TT: ".TW",
  SP: ".SI", AU: ".AX", AT: ".AX", NZ: ".NZ", IN: ".NS", IB: ".BO",
  CN: ".TO", CT: ".TO", MM: ".MX", BZ: ".SA", SJ: ".JO", AB: ".SR", UH: ".AD", DH: ".AE",
}

// Bloomberg index tickers ("SPX Index") mapped to market-data index symbols.
const INDEX_ALIASES: Record<string, string> = {
  SPX: "^GSPC", INDU: "^DJI", CCMP: "^IXIC", NDX: "^NDX", RTY: "^RUT", VIX: "^VIX",
  UKX: "^FTSE", DAX: "^GDAXI", CAC: "^FCHI", SX5E: "^STOXX50E", SMI: "^SSMI", IBEX: "^IBEX",
  FTSEMIB: "FTSEMIB.MI", AEX: "^AEX", NKY: "^N225", HSI: "^HSI", SHCOMP: "000001.SS",
  KOSPI: "^KS11", AS51: "^AXJO", SENSEX: "^BSESN", NIFTY: "^NSEI", SPTSX: "^GSPTSE",
}

const CURRENCY_KEYS = new Set(["CRNCY", "CURNCY"])
const INDEX_KEYS = new Set(["INDEX"])

export type ParsedCommand = { symbol?: string; fn?: DeskFn; arg: string }

/**
 * Accepts Bloomberg syntax: "AAPL US Equity DES <GO>", "VOD LN <Equity> GP",
 * "SPX Index GP", "EURUSD Curncy", "CL1 Comdty", plus "TOP CMD", "NSE oil", "HSBC".
 */
export function parseDeskCommand(raw: string): ParsedCommand {
  const tokens = raw
    .toUpperCase()
    .replace(/[<>]/g, " ")
    .replace(/\bGO\b\s*$/, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (tokens.length === 0) return { arg: "" }

  const first = FN_BY_CODE.get(tokens[0])
  if (first) {
    const rest = tokens.slice(1)
    const topSuffix: Record<string, string> = { CMD: "commodities", BON: "bond market", ECO: "economy" }
    if (first.code === "TOP" && rest[0] && topSuffix[rest[0]]) return { fn: first, arg: topSuffix[rest[0]] }
    return { fn: first, arg: rest.join(" ") }
  }

  const ticker = tokens[0]
  const menuFn = FN_BY_CODE.get("MENU")
  if (menuFn && tokens.length === 1 && ["HELP", "BLOOMBERG", "BBG", "BLP", "FUNCTIONS"].includes(ticker)) {
    return { fn: menuFn, arg: "" }
  }
  let i = 1
  let suffix: string | undefined
  // An exchange code wins over a same-named function only when a yellow key follows ("RY CN Equity").
  const exch = tokens[i]
  if (exch && exch in EXCHANGE_SUFFIX && (!FN_BY_CODE.has(exch) || YELLOW_KEYS.has(tokens[i + 1] ?? ""))) {
    suffix = EXCHANGE_SUFFIX[exch]
    i++
  }
  const yellow = tokens[i] && YELLOW_KEYS.has(tokens[i]) ? tokens[i] : undefined
  if (yellow) i++

  let symbol: string
  if (yellow && INDEX_KEYS.has(yellow)) symbol = INDEX_ALIASES[ticker] ?? ticker
  else if (yellow && CURRENCY_KEYS.has(yellow) && /^[A-Z]{6}$/.test(ticker)) symbol = `${ticker.slice(0, 3)}/${ticker.slice(3)}`
  else if (TICKER_ALIASES[ticker]) symbol = TICKER_ALIASES[ticker]
  else if (!yellow && !suffix && INDEX_ALIASES[ticker]) symbol = INDEX_ALIASES[ticker]
  else symbol = `${ticker}${suffix ?? ""}`

  const fn = tokens[i] ? FN_BY_CODE.get(tokens[i]) : undefined

  // A company name ("APPLE", "DEUTSCHE BANK") is not a ticker: search for it instead of loading a dead symbol.
  const searchFn = FN_BY_CODE.get("EQS")
  const known = Boolean(yellow || suffix || TICKER_ALIASES[ticker] || INDEX_ALIASES[ticker])
  const looksLikeName = /^[A-Z]{6,}$/.test(ticker) || (!fn && tokens.length > i)
  if (searchFn && !known && !fn && looksLikeName) {
    return { fn: searchFn, arg: raw.replace(/[<>]/g, " ").replace(/\bGO\b\s*$/i, "").trim() }
  }

  return { symbol, fn, arg: tokens.slice(fn ? i + 1 : i).join(" ") }
}
