import { after, NextResponse } from "next/server"
import { randomUUID } from "node:crypto"
import { analyzeDocumentCompliance, verifyPassportImage } from "@/lib/kyc-analyze"
import {
  countRecentOnboardingFromIp,
  insertOnboardingRequest,
  saveOnboardingAnalysis,
} from "@/lib/onboarding-db"
import {
  ONBOARDING_BLOB_PREFIX,
  ONBOARDING_TIERS,
  ONBOARDING_TIER_LABELS,
  type OnboardingTier,
} from "@/lib/onboarding-types"
import { TERMS_META } from "@/lib/terms-content"
import { COST_CATALOGUE_META } from "@/lib/cost-catalogue"
import { notifyAllAdminsOfClientRequest } from "@/lib/notify-admins"

export const runtime = "nodejs"
export const maxDuration = 120

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const WORD_TYPES = new Set([
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
])
const isImageType = (t: string) => /^image\/[a-z0-9.+-]+$/.test(t) && t !== "image/svg+xml"
const isPassportType = (t: string) => isImageType(t) || t === "application/pdf"
// Any document type is stored for manual review; only these are auto-analysed.
const isKycType = (t: string) => /^(image|application|text)\/[a-z0-9.+-]+$/.test(t) && t !== "image/svg+xml"
const isAnalyzableKyc = (t: string) => isPassportType(t) || WORD_TYPES.has(t)

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "")

function validPath(p: string) {
  return p.startsWith(ONBOARDING_BLOB_PREFIX) && !p.includes("..")
}

export async function POST(req: Request) {
  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 })
  }

  const fullName = clean(body.fullName, 120)
  const email = clean(body.email, 160).toLowerCase()
  const phone = clean(body.phone, 40)
  const country = clean(body.country, 80)
  const company = clean(body.company, 160)
  const message = clean(body.message, 2000)
  const passportPathname = clean(body.passportPathname, 400)
  const passportContentType = clean(body.passportContentType, 60).toLowerCase() || "image/jpeg"
  const kycPathname = clean(body.kycPathname, 400) || null
  const kycContentType = kycPathname ? clean(body.kycContentType, 60).toLowerCase() || "application/pdf" : null
  const kycFilename = kycPathname ? clean(body.kycFilename, 200) || "KYC document" : null
  const utilityPathname = clean(body.utilityPathname, 400)
  const utilityContentType = clean(body.utilityContentType, 60).toLowerCase() || "application/pdf"
  const utilityFilename = clean(body.utilityFilename, 200) || "Proof of address"

  if (!fullName) return NextResponse.json({ ok: false, error: "Please enter your full name." }, { status: 400 })
  if (!EMAIL_RE.test(email))
    return NextResponse.json({ ok: false, error: "Please enter a valid email address." }, { status: 400 })
  if (!phone) return NextResponse.json({ ok: false, error: "Please enter a phone number." }, { status: 400 })
  if (!passportPathname || !validPath(passportPathname) || !isPassportType(passportContentType))
    return NextResponse.json({ ok: false, error: "Please upload a copy of your passport." }, { status: 400 })
  if (kycPathname && (!validPath(kycPathname) || !isKycType(kycContentType ?? "")))
    return NextResponse.json({ ok: false, error: "The KYC document could not be accepted." }, { status: 400 })
  if (!utilityPathname || !validPath(utilityPathname) || !isKycType(utilityContentType))
    return NextResponse.json(
      {
        ok: false,
        error: "Please upload a proof of address: a bank statement, an energy invoice or a tax declaration for your home.",
      },
      { status: 400 },
    )
  if (body.consent !== true)
    return NextResponse.json({ ok: false, error: "Please confirm you agree to the review of your documents." }, { status: 400 })
  const tier = clean(body.tier, 20) as OnboardingTier
  if (!(ONBOARDING_TIERS as readonly string[]).includes(tier))
    return NextResponse.json({ ok: false, error: "Please choose a membership tier." }, { status: 400 })
  if (body.termsAccepted !== true)
    return NextResponse.json(
      { ok: false, error: "Please read and accept the platform agreement, terms and costs." },
      { status: 400 },
    )
  const termsVersion = `Terms ${TERMS_META.version} · Costs ${COST_CATALOGUE_META.version}`

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || null
  const userAgent = req.headers.get("user-agent")?.slice(0, 300) ?? null

  try {
    if (ip && (await countRecentOnboardingFromIp(ip, 60)) >= 5) {
      return NextResponse.json(
        { ok: false, error: "Too many requests from this connection. Please try again later." },
        { status: 429 },
      )
    }

    const id = `ONB-${randomUUID().slice(0, 8).toUpperCase()}`
    await insertOnboardingRequest({
      id,
      fullName,
      email,
      phone,
      country,
      company,
      message,
      passportPathname,
      passportContentType,
      kycPathname,
      kycContentType,
      kycFilename,
      utilityPathname,
      utilityContentType,
      utilityFilename,
      ip,
      userAgent,
      tier,
      termsVersion,
    })

    // Analyse after the response so the applicant isn't kept waiting.
    after(async () => {
      let passportCheck: unknown = null
      let kycAnalysis: unknown = null
      const errors: string[] = []
      try {
        passportCheck = await verifyPassportImage(passportPathname, passportContentType)
      } catch (err) {
        errors.push(`Passport: ${(err as Error)?.message ?? "analysis failed"}`)
      }
      if (kycPathname && !isAnalyzableKyc(kycContentType ?? "")) {
        errors.push(
          "KYC document: this file format can't be read automatically — it is saved for manual review (open it below).",
        )
      } else if (kycPathname) {
        try {
          kycAnalysis = await analyzeDocumentCompliance(
            {
              id: `${id}-kyc`,
              label: "KYC document",
              filename: kycFilename ?? "KYC document",
              pathname: kycPathname,
              contentType: kycContentType ?? "application/pdf",
              isImage: (kycContentType ?? "").startsWith("image/"),
            },
            { fullName, country },
          )
        } catch (err) {
          errors.push(`KYC document: ${(err as Error)?.message ?? "analysis failed"}`)
        }
      }
      let utilityAnalysis: unknown = null
      if (!isAnalyzableKyc(utilityContentType)) {
        errors.push(
          "Proof of address: this file format can't be read automatically — it is saved for manual review (open it below).",
        )
      } else {
        try {
          utilityAnalysis = await analyzeDocumentCompliance(
            {
              id: `${id}-utility`,
              label: "Proof of address (bank statement, energy invoice or home tax declaration)",
              filename: utilityFilename,
              pathname: utilityPathname,
              contentType: utilityContentType,
              isImage: utilityContentType.startsWith("image/"),
            },
            { fullName, country },
          )
        } catch (err) {
          errors.push(`Proof of address: ${(err as Error)?.message ?? "analysis failed"}`)
        }
      }
      await saveOnboardingAnalysis(id, {
        passportCheck,
        kycAnalysis,
        utilityAnalysis,
        error: errors.length ? errors.join(" · ") : null,
      }).catch(() => undefined)

      await notifyAllAdminsOfClientRequest({
        customerName: fullName,
        title: `New ${ONBOARDING_TIER_LABELS[tier]} enrolment request — ${fullName}`,
        body: `${fullName}${company ? ` (${company})` : ""} · ${email} · ${phone} submitted a passport, a proof of address${
          kycPathname ? " and a KYC document" : ""
        } to join the platform. Review and contact them to complete onboarding.`,
        href: "/dashboard/admin?view=onboarding",
      })
    })

    return NextResponse.json({ ok: true, reference: id })
  } catch (err) {
    console.error("[onboarding] submit failed:", err)
    return NextResponse.json(
      { ok: false, error: "We couldn't save your request. Please try again." },
      { status: 500 },
    )
  }
}
