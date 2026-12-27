import { NextResponse } from "next/server"
import { generateText } from "ai"
import { resolveCurrentSession } from "@/lib/session-user"
import { nqaiChatModel } from "@/lib/ai-models"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

const MAX_TEXT = 24_000

export async function POST(req: Request) {
  const session = await resolveCurrentSession().catch(() => null)
  if (!session) return NextResponse.json({ error: "Sign in required." }, { status: 401 })

  let body: { title?: unknown; text?: unknown; language?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 })
  }

  const title = typeof body.title === "string" ? body.title.slice(0, 400) : ""
  const text = typeof body.text === "string" ? body.text.slice(0, MAX_TEXT) : ""
  const language =
    typeof body.language === "string" && /^[\p{L}\p{M} ()-]{1,40}$/u.test(body.language.trim())
      ? body.language.trim()
      : "English"
  if (!text.trim() && !title.trim()) {
    return NextResponse.json({ error: "Nothing to summarize." }, { status: 400 })
  }

  try {
    const { text: summary } = await generateText({
      model: nqaiChatModel(),
      system:
        "You are a financial news analyst for an institutional trading desk. Summarize the article faithfully: " +
        "only use facts stated in it, never invent figures, names or ratings. Write in plain text (no markdown symbols). " +
        "Format: one short headline line, then 3 to 6 concise bullet points starting with '• ', then one line starting " +
        "with 'Market takeaway:' giving the practical implication for investors.",
      prompt: `Write the summary in ${language}.\n\nTITLE: ${title}\n\nARTICLE:\n${text}`,
    })
    return NextResponse.json({ summary: summary.trim(), language })
  } catch (err) {
    console.error("[desk/summarize] failed:", err)
    return NextResponse.json({ error: "The summary could not be generated. Please try again." }, { status: 502 })
  }
}
