import { NextResponse } from "next/server"
import { generateText, type ModelMessage } from "ai"
import { z } from "zod"
import { resolveCurrentSession } from "@/lib/session-user"
import { docAnalysisModel, nqaiChatModel } from "@/lib/ai-models"
import { toDdModelPart, validateDdFiles } from "@/lib/dd-documents"
import { checkMrz } from "@/lib/mrz-check"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 120

const str = z.string().catch("")
const extractSchema = z.object({
  subjectType: z.enum(["corporate", "individual"]).catch("individual"),
  name: str,
  country: str,
  registrationNumber: str,
  email: str,
  website: str,
  documents: z
    .array(
      z.object({
        file: str,
        documentType: str,
        holderName: str,
        documentNumber: str,
        dateOfBirth: str,
        issueDate: str,
        expiryDate: str,
        issuingCountry: str,
        mrzLines: z.array(z.string()).catch([]),
        tamperSigns: z.array(z.string()).catch([]),
        legible: z.boolean().catch(true),
      }),
    )
    .catch([]),
})

const SYSTEM = `You read KYC documents (passports, ID cards, driving licences, company extracts, certificates of incorporation, utility bills, bank letters) and transcribe their data.
Rules:
- Transcribe only what is printed. Never guess or invent. Leave a field "" when it is not shown.
- Dates as YYYY-MM-DD.
- subjectType: "corporate" if the documents are mainly about a company, else "individual".
- name: the company legal name, or the person's full name as printed.
- registrationNumber: company registration number, or the passport/ID number for an individual.
- country: country name in English (company jurisdiction or the person's nationality/issuing country).
- mrzLines: the machine-readable zone lines exactly as printed (with < characters), or [] if there is none.
- tamperSigns: visible signs of editing, mismatched fonts, misaligned text, missing security features, "SPECIMEN"/template marks, screenshots of screens. [] if none seen.
Return ONLY one JSON object, no markdown:
{"subjectType":"individual","name":"","country":"","registrationNumber":"","email":"","website":"","documents":[{"file":"","documentType":"","holderName":"","documentNumber":"","dateOfBirth":"","issueDate":"","expiryDate":"","issuingCountry":"","mrzLines":[],"tamperSigns":[],"legible":true}]}`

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

type InspectionStatus = "pass" | "warn" | "fail" | "info"
interface Inspection {
  check: string
  status: InspectionStatus
  detail: string
}

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .split(/\s+/)
    .filter(Boolean)

function namesAgree(a: string, b: string) {
  const ta = new Set(norm(a))
  const tb = norm(b)
  if (!ta.size || !tb.length) return true
  const shared = tb.filter((t) => ta.has(t)).length
  return shared >= Math.min(2, Math.min(ta.size, tb.length))
}

function mrzDate(yymmdd: string, future: boolean) {
  if (!/^\d{6}$/.test(yymmdd)) return ""
  const yy = Number(yymmdd.slice(0, 2))
  const century = future ? 2000 : yy > (new Date().getFullYear() % 100) ? 1900 : 2000
  return `${century + yy}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`
}

function inspect(data: z.infer<typeof extractSchema>): Inspection[] {
  const out: Inspection[] = []
  const today = new Date().toISOString().slice(0, 10)
  const soon = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10)

  for (const d of data.documents) {
    const label = d.documentType || d.file || "Document"

    if (!d.legible) out.push({ check: `${label}: legibility`, status: "fail", detail: "The document is hard to read. Upload a clearer scan." })

    if (/^\d{4}-\d{2}-\d{2}$/.test(d.expiryDate)) {
      if (d.expiryDate < today) out.push({ check: `${label}: validity`, status: "fail", detail: `Expired on ${d.expiryDate}.` })
      else if (d.expiryDate < soon) out.push({ check: `${label}: validity`, status: "warn", detail: `Expires soon, on ${d.expiryDate}.` })
      else out.push({ check: `${label}: validity`, status: "pass", detail: `Valid until ${d.expiryDate}.` })
    }

    if (d.mrzLines.length) {
      const mrz = checkMrz(d.mrzLines)
      if (!mrz) {
        out.push({ check: `${label}: MRZ`, status: "warn", detail: "Machine-readable zone found but its format could not be read." })
      } else {
        out.push({
          check: `${label}: MRZ check digits`,
          status: mrz.valid ? "pass" : "fail",
          detail: mrz.valid
            ? `${mrz.format} checksums are all correct.`
            : `${mrz.format} checksum failed for: ${mrz.failed.join(", ")}. The document may be altered or misread.`,
        })
        const printedNo = d.documentNumber.replace(/[^A-Z0-9]/gi, "").toUpperCase()
        if (printedNo && mrz.documentNumber && printedNo !== mrz.documentNumber) {
          out.push({ check: `${label}: number match`, status: "fail", detail: `Printed number ${printedNo} differs from the MRZ number ${mrz.documentNumber}.` })
        }
        const mrzExpiry = mrzDate(mrz.expiryDate, true)
        if (mrzExpiry && d.expiryDate && mrzExpiry !== d.expiryDate) {
          out.push({ check: `${label}: expiry match`, status: "fail", detail: `Printed expiry ${d.expiryDate} differs from the MRZ expiry ${mrzExpiry}.` })
        }
        const mrzBirth = mrzDate(mrz.birthDate, false)
        if (mrzBirth && d.dateOfBirth && mrzBirth !== d.dateOfBirth) {
          out.push({ check: `${label}: birth date match`, status: "fail", detail: `Printed birth date ${d.dateOfBirth} differs from the MRZ ${mrzBirth}.` })
        }
      }
    }

    out.push(
      d.tamperSigns.length
        ? { check: `${label}: tampering`, status: "fail", detail: d.tamperSigns.join("; ") }
        : { check: `${label}: tampering`, status: "pass", detail: "No visible signs of editing." },
    )
  }

  const holders = data.documents.map((d) => d.holderName).filter(Boolean)
  if (holders.length >= 2) {
    const mismatch = holders.find((h) => !namesAgree(holders[0], h))
    out.push(
      mismatch
        ? { check: "Name consistency", status: "fail", detail: `"${holders[0]}" and "${mismatch}" do not match across documents.` }
        : { check: "Name consistency", status: "pass", detail: "The name matches across all documents." },
    )
  }

  if (!data.documents.length) out.push({ check: "Documents", status: "fail", detail: "No KYC data could be read from the files." })
  return out
}

export async function POST(req: Request) {
  const session = await resolveCurrentSession()
  if (!session) return NextResponse.json({ error: "Not signed in." }, { status: 401 })

  const form = await req.formData().catch(() => null)
  const files = (form?.getAll("files") ?? []).filter((f): f is File => f instanceof File && f.size > 0)
  if (!files.length) return NextResponse.json({ error: "Attach a KYC document." }, { status: 400 })
  const invalid = validateDdFiles(files)
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 })

  const parts = await Promise.all(files.map(toDdModelPart))
  const content: Exclude<ModelMessage, { role: "system" }>["content"] = [
    { type: "text", text: `Files in order: ${files.map((f) => f.name).join(", ")}. Read every one.` },
    ...parts,
  ]

  let data: z.infer<typeof extractSchema> | null = null
  for (const model of [docAnalysisModel(), nqaiChatModel()]) {
    try {
      const { text } = await generateText({
        model,
        system: SYSTEM,
        messages: [{ role: "user", content } as ModelMessage],
        maxOutputTokens: 3000,
      })
      const parsed = extractSchema.safeParse(extractJson(text))
      if (parsed.success) {
        data = parsed.data
        break
      }
    } catch (err) {
      console.error("[due-diligence] extract attempt failed:", err instanceof Error ? err.message : err)
    }
  }

  if (!data) return NextResponse.json({ error: "The documents could not be read. Please fill the fields manually." }, { status: 502 })

  return NextResponse.json({
    fields: {
      type: data.subjectType,
      name: data.name.trim(),
      country: data.country.trim(),
      registrationNumber: data.registrationNumber.trim(),
      email: data.email.trim(),
      website: data.website.trim(),
    },
    documents: data.documents,
    inspections: inspect(data),
  })
}
