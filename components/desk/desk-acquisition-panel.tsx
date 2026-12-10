"use client"

import { useEffect, useState } from "react"
import useSWR from "swr"
import { toast } from "sonner"
import { Check, Loader2, Lock, MessageSquare, Search, ShieldCheck, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { MoneyInput } from "@/components/ui/money-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { InstrumentInspection } from "@/lib/instrument-inspection"
import {
  ACQ_STAGES,
  ACQ_STATUS_LABELS,
  ACQ_TXN_TYPES,
  acqStageFor,
  acqTxnLabel,
  type AcqClientView,
  type AcqInstrument,
  type AcqTxnType,
} from "@/lib/desk-acquisition"
import type { DeskLog } from "@/components/desk/desk-panels"
import { cn } from "@/lib/utils"

const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}\d$/
const CURRENCIES = ["EUR", "USD", "GBP", "CHF"]
const getJson = (u: string) => fetch(u, { cache: "no-store" }).then((r) => r.json())

const fmt = (n: number | null | undefined, ccy?: string | null) =>
  n == null ? "—" : `${ccy ? `${ccy} ` : ""}${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`

function custodianFor(ins: InstrumentInspection): string | null {
  if (ins.platform?.bankName) return ins.platform.bankName
  if (ins.isin.startsWith("XS")) return "Euroclear / Clearstream"
  const ex = ins.registry.matches[0]?.exchCode
  return ex ? `Exchange ${ex}` : null
}

function toSnapshot(ins: InstrumentInspection): AcqInstrument {
  const m = ins.registry.matches[0]
  return {
    isin: ins.isin,
    name: m?.name ?? ins.platform?.typeFull ?? null,
    issuer: ins.platform?.bankName ?? m?.name ?? null,
    type: ins.platform?.typeFull ?? m?.securityType2 ?? m?.securityType ?? null,
    maturity: ins.platform?.maturityDate ?? ins.terms.maturity,
    coupon: ins.terms.coupon,
    custodian: custodianFor(ins),
    country: ins.issuingCountry,
    faceValue: ins.platform?.faceValue ?? null,
    currency: ins.platform?.currency ?? null,
  }
}

function Field({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border/50 py-1.5 last:border-0">
      <span className="text-[11px] uppercase tracking-wide text-muted-foreground">{k}</span>
      <span className="min-w-0 truncate text-right font-mono text-sm">{v}</span>
    </div>
  )
}

function Stages({ reached, failed }: { reached: number; failed: boolean }) {
  return (
    <ol className="flex gap-1" aria-label="Workflow progress">
      {ACQ_STAGES.map((s, i) => (
        <li
          key={s}
          title={s}
          className={cn(
            "h-1.5 flex-1 rounded-full",
            i + 1 <= reached ? (failed && i + 1 === reached ? "bg-destructive" : "bg-primary") : "bg-muted",
          )}
        >
          <span className="sr-only">
            {s}
            {i + 1 <= reached ? " (reached)" : ""}
          </span>
        </li>
      ))}
    </ol>
  )
}

export function AcquisitionPanel({ log, initialIsin }: { log: DeskLog; initialIsin?: string }) {
  const [isinInput, setIsinInput] = useState(initialIsin && ISIN_RE.test(initialIsin) ? initialIsin : "")
  const [lookupIsin, setLookupIsin] = useState<string | null>(null)
  const [txnType, setTxnType] = useState<AcqTxnType | "">("")
  const [nominal, setNominal] = useState("")
  const [currency, setCurrency] = useState("EUR")
  const [note, setNote] = useState("")
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (initialIsin && ISIN_RE.test(initialIsin)) {
      setIsinInput(initialIsin)
      setLookupIsin(initialIsin)
    }
  }, [initialIsin])

  const lookup = useSWR<{ ok: boolean; inspection?: InstrumentInspection; error?: string }>(
    lookupIsin ? `/api/desk/inspect?isin=${encodeURIComponent(lookupIsin)}` : null,
    getJson,
    { revalidateOnFocus: false },
  )
  const ins: InstrumentInspection | null = lookup.data?.inspection ?? null
  const snapshot = ins ? toSnapshot(ins) : null

  const list = useSWR<{ ok: boolean; requests: AcqClientView[] }>("/api/desk/acquisitions", getJson, {
    refreshInterval: 15000,
  })
  const requests = list.data?.requests ?? []

  const upper = isinInput.trim().toUpperCase()
  const isinValid = ISIN_RE.test(upper)

  const runLookup = () => {
    if (!isinValid) {
      toast.error("Enter a valid 12-character ISIN.")
      return
    }
    setLookupIsin(upper)
    log("Desk acquisition ISIN lookup", { isin: upper })
  }

  const submit = async () => {
    if (!snapshot || !txnType) return
    setSubmitting(true)
    try {
      const res = await fetch("/api/desk/acquisitions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ isin: snapshot.isin, instrument: snapshot, txnType, nominal: nominal || null, currency, note }),
      })
      const data = await res.json()
      if (!data.ok) throw new Error(data.error || "Submission failed.")
      toast.success("Confidential request sent to Treasury", { description: "Status: Pending Treasury Review." })
      log("Desk acquisition request submitted", { isin: snapshot.isin, txnType })
      setTxnType("")
      setNominal("")
      setNote("")
      list.mutate()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Submission failed.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <div className="flex flex-col gap-4 p-3">
        <div className="flex items-start gap-2 rounded-md border border-border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
          <Lock className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <p>
            Confidential Treasury channel. Your identity is not disclosed to the instrument owner during preliminary
            stages. Identifying an ISIN does not imply ownership or guarantee acquisition — every transaction is subject
            to availability, counterparty acceptance, due diligence, compliance and settlement.
          </p>
        </div>

        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            runLookup()
          }}
        >
          <label htmlFor="acq-isin" className="sr-only">
            ISIN
          </label>
          <Input
            id="acq-isin"
            value={isinInput}
            onChange={(e) => setIsinInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12))}
            placeholder="ISIN e.g. XS0356452929"
            className="h-11 font-mono text-base"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
          />
          <Button type="submit" className="h-11 shrink-0" disabled={!isinValid || lookup.isLoading}>
            {lookup.isLoading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Search className="size-4" aria-hidden />}
            <span>Look up</span>
          </Button>
        </form>

        {lookupIsin && lookup.data && !ins && (
          <p className="text-sm text-destructive">{lookup.data.error || "This ISIN could not be identified."}</p>
        )}

        {snapshot && ins && (
          <section className="rounded-md border border-border">
            <header className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
              <h3 className="font-mono text-sm font-semibold text-primary">{snapshot.isin}</h3>
              <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <ShieldCheck className={cn("size-3.5", ins.checkDigitValid ? "text-emerald-500" : "text-destructive")} aria-hidden />
                {ins.checkDigitValid ? "Check digit valid" : "Check digit invalid"}
              </span>
            </header>
            <div className="px-3 py-1">
              <Field k="Issuer" v={snapshot.issuer ?? "—"} />
              <Field k="Type" v={snapshot.type ?? "—"} />
              <Field k="Maturity" v={snapshot.maturity ?? "—"} />
              <Field k="Coupon" v={snapshot.coupon != null ? `${snapshot.coupon}%` : "—"} />
              <Field k="Custodian" v={snapshot.custodian ?? "—"} />
              <Field k="Country" v={snapshot.country ?? "—"} />
              {snapshot.faceValue != null && <Field k="Face value" v={fmt(snapshot.faceValue, snapshot.currency)} />}
            </div>

            <div className="flex flex-col gap-3 border-t border-border p-3">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium">Transaction type</label>
                <Select value={txnType} onValueChange={(v) => setTxnType(v as AcqTxnType)}>
                  <SelectTrigger className="h-11 w-full text-base" aria-label="Transaction type">
                    <SelectValue placeholder="Select transaction type" />
                  </SelectTrigger>
                  <SelectContent>
                    {ACQ_TXN_TYPES.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex gap-2">
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <label htmlFor="acq-nominal" className="text-xs font-medium">
                    Nominal (optional)
                  </label>
                  <MoneyInput id="acq-nominal" value={nominal} onValueChange={setNominal} placeholder="10,000,000" className="h-11 text-base" />
                </div>
                <div className="flex w-24 flex-col gap-1.5">
                  <label className="text-xs font-medium">Currency</label>
                  <Select value={currency} onValueChange={setCurrency}>
                    <SelectTrigger className="h-11 text-base" aria-label="Currency">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CURRENCIES.map((c) => (
                        <SelectItem key={c} value={c}>
                          {c}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="acq-note" className="text-xs font-medium">
                  Note to Treasury (optional)
                </label>
                <Textarea id="acq-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} className="text-base" />
              </div>
              <Button className="h-11" onClick={submit} disabled={!txnType || submitting}>
                {submitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Lock className="size-4" aria-hidden />}
                Submit confidential request
              </Button>
            </div>
          </section>
        )}

        <section className="flex flex-col gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            My Treasury requests · {requests.length}
          </h3>
          {list.isLoading ? (
            <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Loading…
            </div>
          ) : requests.length === 0 ? (
            <p className="py-2 text-xs text-muted-foreground">No requests yet. Look up an ISIN to start.</p>
          ) : (
            requests.map((r) => <RequestCard key={r.id} r={r} onChanged={() => list.mutate()} log={log} />)
          )}
        </section>
      </div>
    </div>
  )
}

function RequestCard({ r, onChanged, log }: { r: AcqClientView; onChanged: () => void; log: DeskLog }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [negotiating, setNegotiating] = useState(false)
  const [msg, setMsg] = useState("")
  const failed = r.status === "client_rejected" || r.status === "cancelled"
  const canWithdraw = ["pending_review", "channel_exploration", "terms_proposed", "negotiating"].includes(r.status)

  const respond = async (decision: "accept" | "reject" | "negotiate" | "cancel") => {
    setBusy(decision)
    try {
      const res = await fetch("/api/desk/acquisitions/respond", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: r.id, decision, note: msg }),
      })
      const data = await res.json()
      if (!data.ok) throw new Error(data.error || "Action failed.")
      toast.success(
        decision === "accept" ? "Terms accepted" : decision === "reject" ? "Terms rejected" : decision === "negotiate" ? "Sent back to Treasury" : "Request withdrawn",
      )
      log(`Desk acquisition ${decision}`, { id: r.id, isin: r.isin })
      setNegotiating(false)
      setMsg("")
      onChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed.")
    } finally {
      setBusy(null)
    }
  }

  return (
    <article className="flex flex-col gap-2 rounded-md border border-border p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-sm font-semibold">{r.isin}</p>
          <p className="truncate text-xs text-muted-foreground">
            {acqTxnLabel(r.txnType)}
            {r.nominal != null ? ` · ${fmt(r.nominal, r.currency)}` : ""}
          </p>
        </div>
        <span
          className={cn(
            "shrink-0 rounded px-2 py-0.5 text-[11px] font-medium",
            failed ? "bg-destructive/10 text-destructive" : r.status === "settled" ? "bg-emerald-500/10 text-emerald-600" : "bg-primary/10 text-primary",
          )}
        >
          {ACQ_STATUS_LABELS[r.status]}
        </span>
      </div>
      <Stages reached={acqStageFor(r.status)} failed={failed} />

      {r.terms && (
        <div className="rounded-md bg-muted/50 p-3 text-sm">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Proposed terms</p>
          <Field k="Price" v={fmt(r.terms.price, r.terms.currency)} />
          <Field k="Fee" v={fmt(r.terms.fee, r.terms.currency)} />
          <Field k="Total" v={fmt(r.terms.price + r.terms.fee, r.terms.currency)} />
          {r.terms.settlementDate && <Field k="Settlement" v={r.terms.settlementDate} />}
          {r.terms.conditions && <p className="mt-2 text-xs leading-relaxed text-pretty">{r.terms.conditions}</p>}
        </div>
      )}

      {r.status === "terms_proposed" && (
        <div className="flex flex-col gap-2">
          {negotiating && (
            <Textarea
              value={msg}
              onChange={(e) => setMsg(e.target.value)}
              placeholder="What would you like to change?"
              rows={2}
              className="text-base"
              aria-label="Negotiation message"
            />
          )}
          <div className="grid grid-cols-3 gap-2">
            <Button className="h-11" onClick={() => respond("accept")} disabled={!!busy}>
              {busy === "accept" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
              Accept
            </Button>
            <Button
              variant="outline"
              className="h-11"
              onClick={() => (negotiating ? respond("negotiate") : setNegotiating(true))}
              disabled={!!busy || (negotiating && !msg.trim())}
            >
              <MessageSquare className="size-4" aria-hidden />
              {negotiating ? "Send" : "Negotiate"}
            </Button>
            <Button variant="outline" className="h-11 text-destructive" onClick={() => respond("reject")} disabled={!!busy}>
              <X className="size-4" aria-hidden />
              Reject
            </Button>
          </div>
        </div>
      )}

      {canWithdraw && r.status !== "terms_proposed" && (
        <Button variant="ghost" size="sm" className="h-11 self-start text-muted-foreground" onClick={() => respond("cancel")} disabled={!!busy}>
          Withdraw request
        </Button>
      )}
      <p className="text-[11px] text-muted-foreground">Submitted {new Date(r.createdAt).toLocaleString()}</p>
    </article>
  )
}
