"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { Building2, ChevronDown, Loader2, Lock, RefreshCw, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { MoneyInput } from "@/components/ui/money-input"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ADMIN_PASSCODE } from "@/lib/admin-config"
import { ACQ_OPEN_STATUSES, ACQ_STATUS_LABELS, acqTxnLabel, type AcqDossier, type AcqStatus } from "@/lib/desk-acquisition"
import { cn } from "@/lib/utils"

type Filter = "open" | "all"

async function call(body: Record<string, unknown>) {
  const res = await fetch("/api/admin/desk-acquisitions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pin: ADMIN_PASSCODE, ...body }),
  })
  const data = await res.json()
  if (!data.ok) throw new Error(data.error || "Action failed.")
  return data
}

const fmt = (n: number | null | undefined, ccy?: string | null) =>
  n == null ? "—" : `${ccy ? `${ccy} ` : ""}${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`

export function DeskAcquisitionManager() {
  const [rows, setRows] = useState<AcqDossier[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<Filter>("open")

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await call({ op: "list" })
      setRows(data.requests)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load requests.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const shown = useMemo(
    () => (filter === "open" ? rows.filter((r) => ACQ_OPEN_STATUSES.includes(r.status)) : rows),
    [rows, filter],
  )

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Lock className="size-5 text-primary" aria-hidden />
            Trading Desk — Treasury Requests
          </CardTitle>
          <CardDescription className="text-pretty">
            Confidential ISIN acquisition & negotiation dossiers. Client identity is visible to Treasury only — external
            institutions see the anonymous reference.
          </CardDescription>
        </div>
        <div className="flex gap-2">
          <Select value={filter} onValueChange={(v) => setFilter(v as Filter)}>
            <SelectTrigger className="h-11 w-32" aria-label="Filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="open">Open</SelectItem>
              <SelectItem value="all">All</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" className="h-11" onClick={load} disabled={loading} aria-label="Refresh">
            <RefreshCw className={cn("size-4", loading && "animate-spin")} aria-hidden />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {loading && rows.length === 0 ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Loading dossiers…
          </div>
        ) : shown.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No {filter === "open" ? "open " : ""}requests.</p>
        ) : (
          shown.map((r) => <Dossier key={r.id} r={r} onChanged={load} />)
        )}
      </CardContent>
    </Card>
  )
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3 py-1 text-sm">
      <span className="text-muted-foreground">{k}</span>
      <span className="min-w-0 truncate text-right font-mono">{v}</span>
    </div>
  )
}

function Dossier({ r, onChanged }: { r: AcqDossier; onChanged: () => void }) {
  const [open, setOpen] = useState(r.status === "pending_review")
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState("")
  const [price, setPrice] = useState(r.terms ? String(r.terms.price) : "")
  const [fee, setFee] = useState(r.terms ? String(r.terms.fee) : "")
  const [tCcy, setTCcy] = useState(r.terms?.currency ?? r.currency)
  const [settle, setSettle] = useState(r.terms?.settlementDate ?? "")
  const [conditions, setConditions] = useState(r.terms?.conditions ?? "")
  const [bank, setBank] = useState("")
  const [bic, setBic] = useState("")
  const [summary, setSummary] = useState("")
  const closed = r.status === "settled" || r.status === "cancelled" || r.status === "client_rejected"

  const run = async (key: string, body: Record<string, unknown>, ok: string, after?: () => void) => {
    setBusy(key)
    try {
      await call({ id: r.id, ...body })
      toast.success(ok)
      after?.()
      onChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed.")
    } finally {
      setBusy(null)
    }
  }

  const setStatus = (s: AcqStatus) => run(`st-${s}`, { op: "status", status: s, note }, `Status set: ${ACQ_STATUS_LABELS[s]}`, () => setNote(""))

  return (
    <article className="rounded-lg border border-border">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-start justify-between gap-3 p-3 text-left"
        aria-expanded={open}
      >
        <div className="min-w-0">
          <p className="font-mono text-sm font-semibold">{r.isin}</p>
          <p className="truncate text-sm font-medium">{r.clientName}</p>
          <p className="truncate text-xs text-muted-foreground">
            {acqTxnLabel(r.txnType)}
            {r.nominal != null ? ` · ${fmt(r.nominal, r.currency)}` : ""} · Ref {r.clientRef}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge variant={closed ? "secondary" : "default"}>{ACQ_STATUS_LABELS[r.status]}</Badge>
          <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden />
        </div>
      </button>

      {open && (
        <div className="flex flex-col gap-4 border-t border-border p-3">
          <section>
            <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Client (Treasury only)</h4>
            <Row k="Name" v={r.clientName} />
            {r.clientCompany && <Row k="Company" v={r.clientCompany} />}
            <p className="break-all py-1 text-right font-mono text-sm">{r.clientEmail || "—"}</p>
            <Row k="External reference" v={r.clientRef} />
          </section>

          <section>
            <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Instrument</h4>
            <Row k="Issuer" v={r.instrument.issuer ?? "—"} />
            <Row k="Type" v={r.instrument.type ?? "—"} />
            <Row k="Maturity" v={r.instrument.maturity ?? "—"} />
            <Row k="Coupon" v={r.instrument.coupon != null ? `${r.instrument.coupon}%` : "—"} />
            <Row k="Custodian" v={r.instrument.custodian ?? "—"} />
            {r.clientNote && <p className="mt-2 rounded bg-muted p-2 text-sm">Client note: {r.clientNote}</p>}
            {r.clientResponseNote && (
              <p className="mt-2 rounded bg-amber-500/10 p-2 text-sm">Client response: {r.clientResponseNote}</p>
            )}
          </section>

          {!closed && (
            <>
              <section className="flex flex-col gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Institutional channel</h4>
                {r.externalContactApproved ? (
                  <>
                    <p className="flex items-center gap-1.5 text-sm text-emerald-600">
                      <ShieldCheck className="size-4" aria-hidden /> External contact approved
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <Input value={bank} onChange={(e) => setBank(e.target.value)} placeholder="Counterparty bank" className="h-11 text-base" aria-label="Counterparty bank" />
                      <Input value={bic} onChange={(e) => setBic(e.target.value.toUpperCase())} placeholder="BIC" className="h-11 font-mono text-base" aria-label="BIC" />
                    </div>
                    <Textarea value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Bank-to-bank interaction summary" rows={2} className="text-base" aria-label="Interaction summary" />
                    <Button
                      variant="outline"
                      className="h-11"
                      disabled={!!busy || !bank.trim() || !summary.trim()}
                      onClick={() =>
                        run("inst", { op: "institutional", bank, bic, summary }, "Institutional interaction logged", () => {
                          setBank("")
                          setBic("")
                          setSummary("")
                        })
                      }
                    >
                      <Building2 className="size-4" aria-hidden /> Log bank-to-bank interaction
                    </Button>
                  </>
                ) : (
                  <Button className="h-11" disabled={!!busy} onClick={() => run("contact", { op: "approve-contact" }, "Institutional contact approved")}>
                    <ShieldCheck className="size-4" aria-hidden /> Approve institutional contact
                  </Button>
                )}
              </section>

              {r.status !== "client_accepted" && (
                <section className="flex flex-col gap-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Propose commercial terms</h4>
                  <div className="flex gap-2">
                    <div className="min-w-0 flex-1">
                      <MoneyInput value={price} onValueChange={setPrice} placeholder="Price" className="h-11 text-base" aria-label="Price" />
                    </div>
                    <Input value={tCcy} onChange={(e) => setTCcy(e.target.value.toUpperCase().slice(0, 3))} className="h-11 w-20 font-mono text-base" aria-label="Currency" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <MoneyInput value={fee} onValueChange={setFee} placeholder="Fee" className="h-11 text-base" aria-label="Fee" />
                    <Input type="date" value={settle} onChange={(e) => setSettle(e.target.value)} className="h-11 text-base" aria-label="Settlement date" />
                  </div>
                  <Textarea value={conditions} onChange={(e) => setConditions(e.target.value)} placeholder="Conditions (subject to DD, compliance, availability…)" rows={2} className="text-base" aria-label="Conditions" />
                  <Button
                    className="h-11"
                    disabled={!!busy || !(Number(price) > 0)}
                    onClick={() =>
                      run("propose", { op: "propose", terms: { price, fee: fee || 0, currency: tCcy, settlementDate: settle, conditions } }, "Terms sent to client")
                    }
                  >
                    {busy === "propose" && <Loader2 className="size-4 animate-spin" aria-hidden />}
                    Send terms to client
                  </Button>
                </section>
              )}

              <section className="flex flex-col gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Approve & issue</h4>
                <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
                  {"Charges the client's Master Account "}
                  <span className="font-mono text-foreground">
                    {fmt((Number(price) > 0 ? Number(price) : (r.nominal ?? 0) * 0.2) + (Number(fee) || 0), tCcy)}
                  </span>
                  {" (price + fee above; price defaults to 20% of face value, and platform-account purchases are always charged at 20%) and adds the instrument to their Bank Instruments."}
                </p>
                <Button
                  className="h-11 bg-emerald-600 text-white hover:bg-emerald-700"
                  disabled={!!busy || !((Number(price) > 0 ? Number(price) : (r.nominal ?? 0) * 0.2) > 0)}
                  onClick={() =>
                    run(
                      "approve",
                      { op: "approve-issue", terms: { price: Number(price) > 0 ? price : r.nominal, fee: fee || 0, currency: tCcy, conditions } },
                      "Approved — instrument issued to the client",
                    )
                  }
                >
                  {busy === "approve" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ShieldCheck className="size-4" aria-hidden />}
                  Approve & issue to client
                </Button>
              </section>

              <section className="flex flex-col gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Notes & status</h4>
                <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Negotiation note / reason" rows={2} className="text-base" aria-label="Note" />
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" className="h-11" disabled={!!busy || !note.trim()} onClick={() => run("note", { op: "note", note }, "Note recorded", () => setNote(""))}>
                    Record note
                  </Button>
                  {r.status === "client_accepted" ? (
                    <Button className="h-11" disabled={!!busy} onClick={() => setStatus("settled")}>
                      Mark settled
                    </Button>
                  ) : (
                    <Button variant="outline" className="h-11" disabled={!!busy} onClick={() => setStatus("negotiating")}>
                      Escalate / negotiate
                    </Button>
                  )}
                  <Button variant="outline" className="col-span-2 h-11 text-destructive" disabled={!!busy} onClick={() => setStatus("cancelled")}>
                    Close / cancel request
                  </Button>
                </div>
              </section>
            </>
          )}

          <section>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Audit lineage · {r.events.length}
            </h4>
            <ol className="flex flex-col gap-2 border-l border-border pl-3">
              {r.events.map((e) => (
                <li key={e.id} className="text-sm">
                  <p className="text-pretty leading-relaxed">
                    <span className="font-medium capitalize">{e.actor}</span> · {e.summary}
                  </p>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    {e.id} · {new Date(e.createdAt).toLocaleString()}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}
    </article>
  )
}
