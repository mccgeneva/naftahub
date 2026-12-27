import { TradingDesk } from "@/components/desk/trading-desk"

export const metadata = {
  title: "Trading Desk · NAFTAhub",
  description: "Institutional multi-panel trading desk: market data, charts, news, execution, blotter, risk and messaging.",
}

export default async function DeskPage({
  searchParams,
}: {
  searchParams: Promise<{ solo?: string | string[]; symbol?: string | string[] }>
}) {
  const sp = await searchParams
  const one = (v?: string | string[]) => (Array.isArray(v) ? v[0] : v)
  return <TradingDesk soloPanel={one(sp.solo)} soloSymbol={one(sp.symbol)} />
}
