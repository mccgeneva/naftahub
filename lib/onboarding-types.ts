export const ONBOARDING_STATUSES = ["new", "contacted", "in_progress", "approved", "onboarded", "declined"] as const
export type OnboardingStatus = (typeof ONBOARDING_STATUSES)[number]

export const ONBOARDING_STATUS_LABELS: Record<OnboardingStatus, string> = {
  new: "New",
  contacted: "Contacted",
  in_progress: "In progress",
  approved: "Approved · account on hold",
  onboarded: "Account completed",
  declined: "Rejected",
}

/** Statuses that still need a decision (the Inbox). */
export const ONBOARDING_OPEN_STATUSES: readonly OnboardingStatus[] = ["new", "contacted", "in_progress"]

export interface OnboardingPassportCheck {
  isPassport: boolean
  hasFacePhoto: boolean
  hasMrz: boolean
  passportNo: string
  fullName: string
  country: string
  validUntil: string
  reason: string
}

export interface OnboardingRequest {
  id: string
  createdAt: string
  updatedAt: string
  fullName: string
  email: string
  phone: string
  country: string
  company: string
  message: string
  passportPathname: string
  passportContentType: string
  kycPathname: string | null
  kycContentType: string | null
  kycFilename: string | null
  passportCheck: OnboardingPassportCheck | null
  kycAnalysis: Record<string, unknown> | null
  utilityPathname: string | null
  utilityContentType: string | null
  utilityFilename: string | null
  utilityAnalysis: Record<string, unknown> | null
  analysisStatus: "pending" | "done" | "failed"
  analysisError: string | null
  status: OnboardingStatus
  adminNote: string
  ip: string | null
  tier: OnboardingTier | null
  termsVersion: string | null
  termsAcceptedAt: string | null
  readAt: string | null
  approvedAt: string | null
  accountRequestRef: string | null
  rejectionReason: string | null
  rejectedAt: string | null
  rejectionEmailedAt: string | null
}

export const ONBOARDING_TIERS = ["visitor", "pro", "avantgarde"] as const
export type OnboardingTier = (typeof ONBOARDING_TIERS)[number]

export const ONBOARDING_TIER_LABELS: Record<OnboardingTier, string> = {
  visitor: "Visitor",
  pro: "PRO",
  avantgarde: "Avant-Garde",
}

/** Blob path prefix for every onboarding upload. */
export const ONBOARDING_BLOB_PREFIX = "onboarding/"
