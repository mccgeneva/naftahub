import { NextResponse } from "next/server"
import { generateText, type ModelMessage } from "ai"
import { z } from "zod"
import { resolveCurrentSession } from "@/lib/session-user"
import { docAnalysisModel, nqaiChatModel } from "@/lib/ai-models"
import { readLedgerEntries } from "@/lib/ledger-db"
import { resolveDataOwnerIdFor } from "@/lib/session-user"
import { persistActivityEvent } from "@/lib/activity-persist"
import { ddMediaType, toDdModelPart, validateDdFiles } from "@/lib/dd-documents"
import { isProtectedEntity, PROTECTED_ENTITY_MESSAGE } from "@/lib/dd-entity-block"
import {
  insertDueDiligence,
  listDueDiligenceForUser,
  recordDueDiligenceDecision,
  type DdAuditStep,
  type DdDecision,
  type DdReport,
  type DdSubject,
} from "@/lib/due-diligence-db"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 180

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0 Safari/537.36"

const clip = (v: FormDataEntryValue | null, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "")

function decodeEntities(s: string) {
  return s
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
}

async function searchPublicRecords(name: string, country: string) {
  const red = `"${name}" (fraud OR scam OR sanctions OR lawsuit OR investigation OR arrested OR fine OR bankruptcy)`
  const general = `"${name}"${country ? ` ${country}` : ""}`
  const run = async (q: string) => {
    try {
      const res = await fetch(
        `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`,
        { headers: { "User-Agent": UA }, cache: "no-store", signal: AbortSignal.timeout(10000) },
      )
      if (!res.ok) return []
      const xml = await res.text()
      return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 8).map((m) => {
        const block = m[1]
        const title = decodeEntities(block.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "")
        const link = decodeEntities(block.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? "")
        const date = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] ?? ""
        return { title, link, date: date ? new Date(date).toISOString().slice(0, 10) : "" }
      })
    } catch {
      return null
    }
  }
  const [redFlags, mentions] = await Promise.all([run(red), run(general)])
  return { redFlags, mentions }
}

async function platformHistory(userId: string, name: string) {
  const owner = await resolveDataOwnerIdFor(userId)
  const entries = await readLedgerEntries(owner)
  const needle = name.toLowerCase()
  const hits = entries.filter((e) => (e.counterparty ?? "").toLowerCase().includes(needle))
  if (!hits.length) return { count: 0, summary: "No transactions with this counterparty in your own account history." }
  const totals: Record<string, { in: number; out: number }> = {}
  for (const e of hits) {
    const t = (totals[e.currency] ??= { in: 0, out: 0 })
    if (e.direction === "credit") t.in += e.amount
    else t.out += e.amount
  }
  const dates = hits.map((e) => e.date).sort()
  const statuses = hits.reduce<Record<string, number>>((acc, e) => ((acc[e.status] = (acc[e.status] ?? 0) + 1), acc), {})
  const totalText = Object.entries(totals)
    .map(([c, t]) => `${c} received ${t.in.toFixed(2)} / sent ${t.out.toFixed(2)}`)
    .join("; ")
  return {
    count: hits.length,
    summary: `${hits.length} transaction(s) between ${dates[0]?.slice(0, 10)} and ${dates[dates.length - 1]?.slice(0, 10)}. ${totalText}. Statuses: ${Object.entries(statuses).map(([s, n]) => `${s} ${n}`).join(", ")}.`,
  }
}

const reportSchema = z.object({
  summary: z.string(),
  riskLevel: z.enum(["low", "medium", "high", "critical"]),
  riskScore: z.number().min(0).max(100),
  confidence: z.number().min(0).max(1),
  recommendation: z.enum(["proceed", "review", "reject"]),
  recommendationNotes: z.string(),
  indicators: z.array(
    z.object({
      category: z.string(),
      finding: z.string(),
      severity: z.enum(["info", "low", "medium", "high"]),
      source: z.string(),
    }),
  ),
  documentFindings: z.array(z.object({ document: z.string(), assessment: z.string(), issues: z.array(z.string()) })),
  missingItems: z.array(z.string()),
  nextSteps: z.array(z.string()),
})

const JSON_SHAPE = `Return ONLY one JSON object (no markdown, no prose) with exactly this shape:
{"summary":"","riskLevel":"low|medium|high|critical","riskScore":0,"confidence":0.0,"recommendation":"proceed|review|reject","recommendationNotes":"","indicators":[{"category":"KYC completeness|Identity|Company verification|Public records|Sanctions & adverse media|Platform history|Consistency","finding":"","severity":"info|low|medium|high","source":""}],"documentFindings":[{"document":"","assessment":"","issues":[""]}],"missingItems":[""],"nextSteps":[""]}`

const SYSTEM = `You are NQAi, the due-diligence analyst of the MCC Bank Trading Platform. A platform user asks you to assess THEIR OWN customer or counterparty before doing business.
Rules:
- Use ONLY the evidence provided: the subject details, the attached KYC documents, the public-record search results, and the user's own transaction history with this counterparty. Never invent registry entries, sanctions hits, court cases, people or figures.
- When a check could not be performed or returned nothing, say so plainly and lower your confidence; absence of adverse news is not proof of legitimacy.
- Check documents for completeness, internal consistency (names, dates, numbers, addresses matching across documents and the stated details), expiry, and visible signs of tampering or templating.
- A headline only counts as adverse if it clearly concerns this same subject; flag name-collision uncertainty.
- riskScore: 0 = negligible risk, 100 = extreme. confidence: how much evidence you actually had (0–1).
- source for each indicator: "Uploaded document: <name>", "Public news search", "Your transaction history", or "Subject details".
- This is decision support, not a guarantee of legitimacy.`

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

export async function GET() {
  const session = await resolveCurrentSession()
  if (!session) return NextResponse.json({ error: "Not signed in." }, { status: 401 })
  const records = await listDueDiligenceForUser(session.id)
  return NextResponse.json({ records })
}

export async function POST(req: Request) {
  const session = await resolveCurrentSession()
  if (!session) return NextResponse.json({ error: "Not signed in." }, { status: 401 })

  const form = await req.formData().catch(() => null)
  if (!form) return NextResponse.json({ error: "Invalid request." }, { status: 400 })

  const subject: DdSubject = {
    type: form.get("type") === "individual" ? "individual" : "corporate",
    name: clip(form.get("name"), 160),
    country: clip(form.get("country"), 80) || undefined,
    registrationNumber: clip(form.get("registrationNumber"), 80) || undefined,
    email: clip(form.get("email"), 160) || undefined,
    website: clip(form.get("website"), 200) || undefined,
    notes: clip(form.get("notes"), 2000) || undefined,
  }
  const language = clip(form.get("language"), 40) || "English"
  if (subject.name.length < 2) {
    return NextResponse.json({ error: "Enter the customer or counterparty name." }, { status: 400 })
  }
  if (isProtectedEntity(subject.name)) {
    return NextResponse.json({ error: PROTECTED_ENTITY_MESSAGE }, { status: 403 })
  }

  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0)
  const invalidFiles = validateDdFiles(files)
  if (invalidFiles) return NextResponse.json({ error: invalidFiles }, { status: 400 })

  let inspections: { check: string; status: string; detail: string }[] = []
  try {
    const raw = JSON.parse(clip(form.get("inspections"), 20000) || "[]")
    if (Array.isArray(raw)) {
      inspections = raw
        .filter((i) => i && typeof i.check === "string" && typeof i.detail === "string")
        .slice(0, 40)
        .map((i) => ({ check: String(i.check).slice(0, 120), status: String(i.status ?? "info").slice(0, 8), detail: String(i.detail).slice(0, 300) }))
    }
  } catch {
    inspections = []
  }

  const audit: DdAuditStep[] = []
  const now = () => new Date().toISOString()

  const providedFields = Object.entries({
    "Registration / ID number": subject.registrationNumber,
    Country: subject.country,
    Email: subject.email,
    Website: subject.website,
  })
  audit.push({
    check: "Subject details",
    status: "done",
    detail: `${subject.type === "corporate" ? "Company" : "Individual"} "${subject.name}". Provided: ${
      providedFields.filter(([, v]) => v).map(([k]) => k).join(", ") || "name only"
    }.`,
    at: now(),
  })
  audit.push({
    check: "KYC documents",
    status: files.length ? "done" : "unavailable",
    detail: files.length ? `${files.length} document(s) analysed: ${files.map((f) => f.name).join(", ")}.` : "No documents were attached.",
    at: now(),
  })
  if (inspections.length) {
    const failed = inspections.filter((i) => i.status === "fail").length
    const warned = inspections.filter((i) => i.status === "warn").length
    audit.push({
      check: "Machine document inspection",
      status: "done",
      detail: `${inspections.length} automated check(s): ${failed} failed, ${warned} warning(s). ${inspections
        .filter((i) => i.status === "fail" || i.status === "warn")
        .map((i) => `${i.check}: ${i.detail}`)
        .join(" ")}`.trim(),
      at: now(),
    })
  }

  const [publicRecords, history] = await Promise.all([
    searchPublicRecords(subject.name, subject.country ?? ""),
    platformHistory(session.id, subject.name).catch(() => null),
  ])

  const redFlags = publicRecords.redFlags ?? []
  const mentions = publicRecords.mentions ?? []
  audit.push({
    check: "Public records & adverse media",
    status: publicRecords.redFlags === null && publicRecords.mentions === null ? "unavailable" : "done",
    detail: `${redFlags.length} adverse-keyword result(s), ${mentions.length} general mention(s) found in public news.`,
    at: now(),
    sources: [...redFlags, ...mentions].map((r) => r.link).filter(Boolean).slice(0, 12),
    articles: [
      ...redFlags.map((r) => ({ ...r, adverse: true })),
      ...mentions.filter((m) => !redFlags.some((r) => r.link === m.link)).map((r) => ({ ...r, adverse: false })),
    ]
      .filter((a) => /^https?:\/\//.test(a.link) && a.title)
      .slice(0, 16),
  })
  audit.push({
    check: "Your platform history",
    status: history ? "done" : "unavailable",
    detail: history ? history.summary : "Your transaction history could not be read.",
    at: now(),
  })

  const evidence = `Write every text field in ${language}. Keep enum values in English.

SUBJECT (${subject.type}):
${JSON.stringify(subject, null, 2)}

ATTACHED DOCUMENTS: ${files.length ? files.map((f) => `${f.name} (${ddMediaType(f) ?? f.type})`).join(", ") : "none"}

MACHINE DOCUMENT INSPECTION (deterministic checks run by the platform — MRZ check digits, expiry, cross-document consistency):
${inspections.length ? inspections.map((i) => `[${i.status.toUpperCase()}] ${i.check}: ${i.detail}`).join("\n") : "Not run."}

PUBLIC NEWS — ADVERSE-KEYWORD SEARCH:
${redFlags.length ? redFlags.map((r) => `${r.date} — ${r.title}`).join("\n") : publicRecords.redFlags === null ? "Search unavailable." : "No results."}

PUBLIC NEWS — GENERAL MENTIONS:
${mentions.length ? mentions.map((r) => `${r.date} — ${r.title}`).join("\n") : publicRecords.mentions === null ? "Search unavailable." : "No results."}

YOUR TRANSACTION HISTORY WITH THIS COUNTERPARTY:
${history ? history.summary : "Unavailable."}

${JSON_SHAPE}`

  const content: Exclude<ModelMessage, { role: "system" }>["content"] = [{ type: "text", text: evidence }]
  for (const f of files) content.push(await toDdModelPart(f))

  let report: DdReport | null = null
  let lastError = ""
  const models = [docAnalysisModel(), nqaiChatModel()]
  for (let attempt = 0; attempt < models.length && !report; attempt++) {
    try {
      const { text } = await generateText({
        model: models[attempt],
        system: SYSTEM,
        messages: [{ role: "user", content } as ModelMessage],
        maxOutputTokens: 6000,
      })
      const parsed = reportSchema.safeParse(extractJson(text))
      if (parsed.success) report = parsed.data
      else lastError = parsed.error.issues[0]?.message ?? "invalid shape"
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
    }
  }

  audit.push({
    check: "NQAi analysis",
    status: report ? "done" : "unavailable",
    detail: report ? `Risk ${report.riskLevel} (${Math.round(report.riskScore)}/100), confidence ${Math.round(report.confidence * 100)}%.` : "The analysis could not be completed.",
    at: now(),
  })

  if (!report) console.error("[due-diligence] analysis failed:", lastError)

  const record = await insertDueDiligence({
    id: `DD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    userId: session.id,
    subject,
    documents: files.map((f) => ({ name: f.name, type: ddMediaType(f) ?? f.type, size: f.size })),
    report,
    audit,
    language,
    status: report ? "completed" : "failed",
  })

  await persistActivityEvent({
    action: "Due diligence report generated",
    category: "Due Diligence",
    userId: session.id,
    details: {
      reportId: record.id,
      subject: subject.name,
      subjectType: subject.type,
      riskLevel: report?.riskLevel ?? "n/a",
      recommendation: report?.recommendation ?? "n/a",
    },
  }, { ipAddress: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, userAgent: req.headers.get("user-agent") }).catch(() => null)

  if (!report) {
    return NextResponse.json(
      { error: "The analysis could not be completed. Please try again.", record },
      { status: 502 },
    )
  }
  return NextResponse.json({ record })
}

const decisionSchema = z.object({
  id: z.string().min(1).max(64),
  decision: z.enum(["proceed", "request_info", "reject"]),
  note: z.string().max(1000).optional(),
})

export async function PATCH(req: Request) {
  const session = await resolveCurrentSession()
  if (!session) return NextResponse.json({ error: "Not signed in." }, { status: 401 })
  const parsed = decisionSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid decision." }, { status: 400 })
  const { id, decision, note } = parsed.data
  const record = await recordDueDiligenceDecision(session.id, id, decision as DdDecision, note?.trim() || null)
  if (!record) return NextResponse.json({ error: "Report not found." }, { status: 404 })
  await persistActivityEvent({
    action: "Due diligence decision recorded",
    category: "Due Diligence",
    userId: session.id,
    details: { reportId: id, subject: record.subject.name, decision },
  }, { ipAddress: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, userAgent: req.headers.get("user-agent") }).catch(() => null)
  return NextResponse.json({ record })
}
