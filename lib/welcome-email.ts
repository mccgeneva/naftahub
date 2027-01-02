import "server-only"
import { Resend } from "resend"

const FROM_EMAIL = process.env.ACTIVITY_LOG_FROM_EMAIL || "MCC Capital Alerts <alerts@mccgva.ch>"
export const PLATFORM_LOGIN_URL = "https://mcc-btp.app"

function esc(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

interface WelcomeInput {
  to: string
  name: string
  username: string
  password: string
  tier?: string
}

function buildHtml(i: WelcomeInput): string {
  const row = (label: string, value: string) => `
    <tr>
      <td style="padding:10px 14px;color:#a1a1aa;font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;width:110px;border-bottom:1px solid #2a2a31;">${label}</td>
      <td style="padding:10px 14px;color:#f4f4f5;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:14px;border-bottom:1px solid #2a2a31;word-break:break-all;">${esc(value)}</td>
    </tr>`
  return `<!doctype html><html><body style="margin:0;background:#0b0b0d;padding:24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:560px;margin:0 auto;background:#16161a;border:1px solid #2a2a31;border-radius:12px;overflow:hidden;">
    <div style="background:#1f1f25;padding:18px 24px;border-bottom:1px solid #2a2a31;">
      <div style="color:#e7b15a;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;">Welcome to MCC</div>
      <div style="color:#f4f4f5;font-size:18px;font-weight:700;margin-top:4px;">Your account is ready</div>
    </div>
    <div style="padding:24px;color:#d4d4d8;font-size:14px;line-height:1.6;">
      <p style="margin:0 0 12px;">Dear ${esc(i.name)},</p>
      <p style="margin:0 0 12px;">Thank you for choosing the MCC Bank Trading Platform. We are pleased to confirm that your ${i.tier ? `<strong style="color:#f4f4f5;">${esc(i.tier)}</strong>` : "client account"} has been opened and is ready to use.</p>
      <p style="margin:0 0 12px;">Below are your sign-in details.</p>
      <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;background:#1f1f25;border:1px solid #2a2a31;border-radius:8px;margin:0 0 20px;">
        ${row("Platform", PLATFORM_LOGIN_URL)}
        ${row("Username", i.username)}
        ${row("Password", i.password)}
      </table>
      <div style="text-align:center;margin:0 0 20px;">
        <a href="${PLATFORM_LOGIN_URL}" style="display:inline-block;background:#e7b15a;color:#16161a;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:8px;">Sign in to your account</a>
      </div>
      <p style="margin:0 0 8px;color:#f4f4f5;font-weight:700;">How to sign in</p>
      <ol style="margin:0 0 20px;padding-left:20px;">
        <li style="margin-bottom:4px;">Open <a href="${PLATFORM_LOGIN_URL}" style="color:#e7b15a;">${PLATFORM_LOGIN_URL}</a>.</li>
        <li style="margin-bottom:4px;">Enter the username and password shown above.</li>
        <li style="margin-bottom:4px;">Once signed in, open <strong style="color:#f4f4f5;">Profile</strong> and change your password.</li>
      </ol>
      <div style="margin:0 0 20px;padding:14px 16px;background:#2a1f12;border-left:3px solid #e7b15a;border-radius:6px;color:#f4f4f5;">
        <strong>Please change your password as soon as possible.</strong> This temporary password was created by our team. Choose a new one that only you know, and never share it with anyone, including MCC staff.
      </div>
      <p style="margin:0 0 12px;">If you did not expect this email, or need help signing in, please reply to this message and our team will assist you.</p>
      <p style="margin:0;">Kind regards,<br>The MCC Client Services Team</p>
    </div>
    <div style="padding:14px 24px;border-top:1px solid #2a2a31;color:#71717a;font-size:11px;">This email contains confidential sign-in details. Please delete it after you have changed your password.</div>
  </div></body></html>`
}

function buildText(i: WelcomeInput): string {
  return [
    `Dear ${i.name},`,
    "",
    "Thank you for choosing the MCC Bank Trading Platform. Your account has been opened and is ready to use.",
    "",
    `Platform: ${PLATFORM_LOGIN_URL}`,
    `Username: ${i.username}`,
    `Password: ${i.password}`,
    "",
    "How to sign in:",
    `1. Open ${PLATFORM_LOGIN_URL}`,
    "2. Enter the username and password above.",
    "3. Once signed in, open Profile and change your password.",
    "",
    "IMPORTANT: please change your password as soon as possible. Never share it with anyone, including MCC staff.",
    "",
    "Kind regards,",
    "The MCC Client Services Team",
  ].join("\n")
}

/** Welcome email with sign-in details for a newly created client. Returns false when it could not be sent. */
export async function sendWelcomeEmail(input: WelcomeInput): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) return false
  try {
    const resend = new Resend(apiKey)
    const payload = { ...input, name: input.name || "Client" }
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: input.to,
      subject: "Welcome to MCC — your account is ready",
      html: buildHtml(payload),
      text: buildText(payload),
    })
    if (error) {
      console.error("welcome email error:", JSON.stringify(error))
      return false
    }
    return true
  } catch (err) {
    console.error("welcome email exception:", (err as Error).message)
    return false
  }
}
