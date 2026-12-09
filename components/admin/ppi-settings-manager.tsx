"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Loader2, RotateCcw, Save, ShieldCheck, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { MoneyInput } from "@/components/ui/money-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { leveragePpiPremium } from "@/lib/leverage-audit-fee"
import { DEFAULT_PPI_PARAMS, normalizePpiParams, type PpiParams } from "@/lib/ppi-params"

type Client = { id: string; fullName?: string; company?: string; email: string }
type Row = PpiParams & { scope: string; updatedAt: string }

const RATIOS = [100, 150, 200, 250, 300, 350, 400, 450, 500]

function eur(n: number): string {
  return `EUR ${Math.round(n).toLocaleString("en-US")}`
}

function clientLabel(c?: Client): string {
  if (!c) return "Unknown customer"
  return c.company || c.fullName || c.email
}

export function PpiSettingsManager({ passcode }: { passcode: string }) {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [clients, setClients] = useState<Client[]>([])
  const [global, setGlobal] = useState<Row | null>(null)
  const [overrides, setOverrides] = useState<Row[]>([])
  const [scope, setScope] = useState("global")
  const [draft, setDraft] = useState<PpiParams>(DEFAULT_PPI_PARAMS)
  const [equity, setEquity] = useState("1000000")
  const [score, setScore] = useState(10)
  const [exRatio, setExRatio] = useState(500)

  const call = useCallback(
    async (body: Record<string, unknown>) => {
      const res = await fetch("/api/admin/ppi-params", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: passcode, ...body }),
      })
      return res.json()
    },
    [passcode],
  )

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await call({ op: "list" })
      if (!d.ok) throw new Error(d.error || "Could not load PPI settings.")
      setClients(d.clients ?? [])
      setGlobal(d.global ?? null)
      setOverrides(d.overrides ?? [])
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [call])

  useEffect(() => {
    void load()
  }, [load])

  // Effective params for the selected scope (what the customer pays today).
  const effective = useMemo<PpiParams>(() => {
    if (scope !== "global") {
      const o = overrides.find((r) => r.scope === scope)
      if (o) return normalizePpiParams(o)
    }
    return global ? normalizePpiParams(global) : DEFAULT_PPI_PARAMS
  }, [scope, overrides, global])

  const hasOverride = scope !== "global" && overrides.some((r) => r.scope === scope)

  useEffect(() => {
    setDraft(effective)
  }, [effective])

  const eq = Number(equity) || 0
  const rows = RATIOS.map((r) => {
    const now = leveragePpiPremium(eq, r, score, effective)
    const next = leveragePpiPremium(eq, r, score, draft)
    return { r, bp: eq * r, now, next, save: now - next }
  })

  const set = (k: keyof PpiParams, v: number) => setDraft((p) => normalizePpiParams({ ...p, [k]: v }))

  async function save() {
    setSaving(true)
    try {
      const d = await call({ op: "save", scope, params: draft })
      if (!d.ok) throw new Error(d.error || "Save failed.")
      toast.success(scope === "global" ? "PPI pricing saved for all customers" : "Customer PPI pricing saved")
      await load()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    setSaving(true)
    try {
      const d = await call({ op: "delete", scope })
      if (!d.ok) throw new Error(d.error || "Reset failed.")
      toast.success(scope === "global" ? "Global pricing reset to platform defaults" : "Customer override removed")
      await load()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const clientById = (id: string) => clients.find((c) => c.id === id)

  return (
    <div className="flex flex-col gap-6">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-balance">
            <ShieldCheck className="size-5 text-primary" aria-hidden />
            Leverage PPI pricing
          </CardTitle>
          <CardDescription className="text-pretty leading-relaxed">
            Set the PPI insurance price for all customers, or override it for one customer. New leverage
            applications use these settings; applications already submitted keep the price they were quoted.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Loading settings…
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <Label htmlFor="ppi-scope">Apply to</Label>
                <Select value={scope} onValueChange={setScope}>
                  <SelectTrigger id="ppi-scope" className="h-11 w-full text-base">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="global">All customers (global)</SelectItem>
                    {clients.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {clientLabel(c)}
                        {overrides.some((o) => o.scope === c.id) ? " · custom" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {scope === "global"
                    ? global
                      ? "Global pricing is customised."
                      : "Using the platform defaults (0.75% base, 0.60% floor)."
                    : hasOverride
                      ? "This customer has their own pricing."
                      : "This customer currently follows the global pricing."}
                </p>
              </div>

              <div className="flex flex-col gap-4 rounded-lg border border-border bg-muted/40 p-4">
                <p className="text-sm font-semibold">Example customer</p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="ppi-equity">Equity (EUR)</Label>
                    <MoneyInput id="ppi-equity" value={equity} onValueChange={setEquity} className="h-11 text-base" />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="ppi-ratio">Leverage</Label>
                    <Select value={String(exRatio)} onValueChange={(v) => setExRatio(Number(v))}>
                      <SelectTrigger id="ppi-ratio" className="h-11 w-full text-base">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {RATIOS.map((r) => (
                          <SelectItem key={r} value={String(r)}>
                            1:{r}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <ParamSlider
                    label="Trust score"
                    value={score.toFixed(1)}
                    min={0}
                    max={40}
                    step={0.5}
                    current={score}
                    onChange={setScore}
                  />
                </div>
                <ExampleBreakdown equity={eq} ratio={exRatio} score={score} before={effective} after={draft} />
              </div>

              <p className="text-sm font-semibold">Tune the price — the example above updates live</p>

              <ParamSlider
                label="Base PPI rate"
                value={`${(draft.baseRate * 100).toFixed(2)}%`}
                min={0}
                max={0.75}
                step={0.01}
                current={draft.baseRate * 100}
                onChange={(v) => set("baseRate", v / 100)}
                hint={`The main price: % of the insured amount. On the example, every 0.10% = ${eur(
                  breakdown(eq, exRatio, score, draft).insured * 0.001 * breakdown(eq, exRatio, score, draft).taperF,
                )} before the trust score.`}
              />
              <ParamSlider
                label="Minimum floor rate"
                value={`${(draft.floorRate * 100).toFixed(2)}%`}
                min={0}
                max={0.6}
                step={0.01}
                current={draft.floorRate * 100}
                onChange={(v) => set("floorRate", v / 100)}
                hint="The lowest price a very trusted customer can get. A good trust score can never push PPI below this."
              />
              <ParamSlider
                label="Insure up to ratio"
                value={`1:${draft.capRatio}`}
                min={30}
                max={500}
                step={10}
                current={draft.capRatio}
                onChange={(v) => set("capRatio", v)}
                hint={`Buying power above this leverage is not insured (and not charged). Example: 1:${exRatio} with cap 1:${draft.capRatio} insures ${eur(
                  eq * Math.min(exRatio, draft.capRatio),
                )} instead of ${eur(eq * exRatio)}.`}
              />
              <ParamSlider
                label="High-leverage discount"
                value={draft.taper.toFixed(2)}
                min={0}
                max={1}
                step={0.05}
                current={draft.taper}
                onChange={(v) => set("taper", v)}
                hint={`0 = no discount. Higher = cheaper the bigger the leverage. Now the 1:${exRatio} rate is multiplied by ${breakdown(
                  eq,
                  exRatio,
                  score,
                  draft,
                ).taperF.toFixed(3)} (${Math.round((1 - breakdown(eq, exRatio, score, draft).taperF) * 100)}% off).`}
              />

              <div className="flex flex-col gap-2 sm:flex-row">
                <Button onClick={save} disabled={saving} className="h-11 sm:flex-1">
                  {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
                  {scope === "global" ? "Save for all customers" : "Save for this customer"}
                </Button>
                <Button variant="outline" onClick={() => setDraft(DEFAULT_PPI_PARAMS)} disabled={saving} className="h-11">
                  <RotateCcw className="size-4" aria-hidden /> Platform defaults
                </Button>
                {(hasOverride || (scope === "global" && global)) && (
                  <Button variant="ghost" onClick={remove} disabled={saving} className="h-11 text-destructive">
                    <Trash2 className="size-4" aria-hidden />
                    {scope === "global" ? "Reset global" : "Remove override"}
                  </Button>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="text-balance">Cost preview 1:100 to 1:500</CardTitle>
          <CardDescription>Current price vs. the settings above, for a sample application.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-xs leading-relaxed text-muted-foreground">
            Same example customer ({eur(eq)} equity, trust score {score.toFixed(1)}) at every leverage. Crossed-out =
            price today, bold = price with your new settings.
          </p>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {rows.map((row) => (
              <li key={row.r} className="flex items-center justify-between gap-3 px-3 py-3">
                <div className="flex min-w-0 flex-col">
                  <span className="font-medium">1:{row.r}</span>
                  <span className="truncate text-xs text-muted-foreground">Buying power {eur(row.bp)}</span>
                </div>
                <div className="flex flex-col items-end text-right font-mono text-sm tabular-nums">
                  <span className="text-xs text-muted-foreground line-through">{eur(row.now)}</span>
                  <span className="font-semibold">{eur(row.next)}</span>
                  {row.save > 0.5 && <span className="text-xs text-emerald-600">−{eur(row.save)}</span>}
                </div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      {overrides.length > 0 && (
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Customer overrides</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {overrides.map((o) => (
              <button
                key={o.scope}
                type="button"
                onClick={() => setScope(o.scope)}
                className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-left hover:bg-muted"
              >
                <span className="min-w-0 truncate text-sm font-medium">{clientLabel(clientById(o.scope))}</span>
                <Badge variant="secondary" className="shrink-0 font-mono">
                  {(o.baseRate * 100).toFixed(2)}% · 1:{o.capRatio}
                </Badge>
              </button>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  )
}

function breakdown(equity: number, ratio: number, score: number, p: PpiParams) {
  const buyingPower = equity * ratio
  const insured = equity * Math.min(ratio, p.capRatio)
  const taperF = ratio > 30 ? Math.pow(30 / ratio, p.taper) : 1
  const base = p.baseRate * taperF * insured
  const floor = p.floorRate * taperF * insured
  const trustAdjusted = (base / 100) * score
  const total = leveragePpiPremium(equity, ratio, score, p)
  return { buyingPower, insured, taperF, base, floor, trustAdjusted, total }
}

function ExampleBreakdown(props: {
  equity: number
  ratio: number
  score: number
  before: PpiParams
  after: PpiParams
}) {
  const { equity, ratio, score, before, after } = props
  const a = breakdown(equity, ratio, score, after)
  const b = breakdown(equity, ratio, score, before)
  const floorWins = a.floor >= a.trustAdjusted
  const lines: Array<[string, string]> = [
    ["Buying power", `${eur(equity)} × ${ratio} = ${eur(a.buyingPower)}`],
    [
      "Amount insured",
      a.insured < a.buyingPower ? `capped at 1:${after.capRatio} → ${eur(a.insured)}` : `${eur(a.insured)} (all of it)`,
    ],
    [
      "Base premium",
      `${(after.baseRate * 100).toFixed(2)}%${a.taperF < 1 ? ` × ${a.taperF.toFixed(3)} discount` : ""} = ${eur(a.base)}`,
    ],
    ["Trust score adjust", `${eur(a.base)} ÷ 100 × ${score.toFixed(1)} = ${eur(a.trustAdjusted)}`],
    ["Minimum floor", `${(after.floorRate * 100).toFixed(2)}% = ${eur(a.floor)}`],
  ]
  return (
    <div className="flex flex-col gap-3">
      <dl className="flex flex-col gap-2 text-sm">
        {lines.map(([k, v]) => (
          <div key={k} className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="font-mono tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-1 rounded-md border border-primary/30 bg-background p-3">
        <span className="text-xs text-muted-foreground">
          Customer pays the higher of trust-adjusted and floor ({floorWins ? "floor applies" : "trust price applies"})
        </span>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="font-mono text-xs text-muted-foreground line-through tabular-nums">{eur(b.total)} today</span>
          <span className="font-mono text-lg font-semibold text-primary tabular-nums">{eur(a.total)}</span>
        </div>
        {b.total - a.total > 0.5 && (
          <span className="text-xs font-medium text-emerald-600">
            Saves {eur(b.total - a.total)} ({Math.round(((b.total - a.total) / Math.max(b.total, 1)) * 100)}% cheaper)
          </span>
        )}
        <span className="text-xs text-muted-foreground">
          = {a.buyingPower > 0 ? ((a.total / a.buyingPower) * 100).toFixed(3) : "0"}% of buying power
        </span>
      </div>
    </div>
  )
}

function ParamSlider(props: {
  label: string
  value: string
  min: number
  max: number
  step: number
  current: number
  onChange: (v: number) => void
  hint?: string
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-sm">{props.label}</Label>
        <span className="font-mono text-sm font-semibold tabular-nums">{props.value}</span>
      </div>
      <Slider
        min={props.min}
        max={props.max}
        step={props.step}
        value={[props.current]}
        onValueChange={(v) => props.onChange(v[0] ?? props.min)}
        aria-label={props.label}
        className="py-2"
      />
      {props.hint && <p className="text-xs leading-relaxed text-muted-foreground">{props.hint}</p>}
    </div>
  )
}
