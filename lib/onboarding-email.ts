import "server-only"
import { Resend } from "resend"

const FROM_EMAIL = process.env.ACTIVITY_LOG_FROM_EMAIL || "MCC Capital Alerts <alerts@mccgva.ch>"

function esc(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

function buildHtml(name: string, reason: string): string {
  const reasonHtml = esc(reason).replace(/\n/g, "<br>")
  return `<!doctype html><html><body style="margin:0;background:#0b0b0d;padding:24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:560px;margin:0 auto;background:#16161a;border:1px solid #2a2a31;border-radius:12px;overflow:hidden;">
    <div style="background:#1f1f25;padding:18px 24px;border-bottom:1px solid #2a2a31;">
      <div style="color:#e7b15a;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;">Enrolment application</div>
      <div style="color:#f4f4f5;font-size:18px;font-weight:700;margin-top:4px;">Outcome of your application</div>
    </div>
    <div style="padding:24px;color:#d4d4d8;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;">Dear ${esc(name)},</p>
      <p style="margin:0 0 12px;">Thank you for your interest in the MCC Bank Trading Platform and for the time you took to submit your application and documents.</p>
      <p style="margin:0 0 16px;">We regret to inform you that, after careful review, we are unable to approve your application at this time.</p>
      <div style="margin:0 0 16px;padding:14px 16px;background:#1f1f25;border-left:3px solid #e7b15a;border-radius:6px;">
        <div style="color:#a1a1aa;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;margin-bottom:6px;">Reason</div>
        <div style="color:#f4f4f5;">${reasonHtml}</div>
      </div>
      <p style="margin:0 0 12px;">If your circumstances change, or you can provide information that addresses the reason above, you are welcome to submit a new application.</p>
      <p style="margin:0;">Kind regards,<br>The MCC Onboarding Team</p>
    </div>
    <div style="padding:14px 24px;border-top:1px solid #2a2a31;color:#71717a;font-size:11px;">This is an automated message. Documents you submitted are handled in line with our data-protection obligations.</div>
  </div></body></html>`
}

function buildText(name: string, reason: string): string {
  return [
    `Dear ${name},`,
    "",
    "Thank you for your interest in the MCC Bank Trading Platform and for submitting your application.",
    "We regret to inform you that, after careful review, we are unable to approve your application at this time.",
    "",
    `Reason: ${reason}`,
    "",
    "If your circumstances change, or you can address the reason above, you are welcome to apply again.",
    "",
    "Kind regards,",
    "The MCC Onboarding Team",
  ].join("\n")
}

/** Courtesy email to a rejected applicant. Returns false when it could not be sent. */
export async function sendOnboardingRejectionEmail(input: { to: string; name: string; reason: string }): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    console.log("[v0] onboarding rejection email skipped: RESEND_API_KEY not set")
    return false
  }
  try {
    const resend = new Resend(apiKey)
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: input.to,
      subject: "Your MCC platform application",
      html: buildHtml(input.name || "Applicant", input.reason),
      text: buildText(input.name || "Applicant", input.reason),
    })
    if (error) {
      console.log("[v0] onboarding rejection email error:", JSON.stringify(error))
      return false
    }
    return true
  } catch (err) {
    console.log("[v0] onboarding rejection email exception:", (err as Error).message)
    return false
  }
}
