import { NextResponse } from "next/server"
import { resolveCurrentSession } from "@/lib/session-user"

// In-app reader for Trading Desk headlines: fetches the article server-side and
// returns clean text, so the client never leaves the platform for the
// aggregator's site. Only the news aggregator's own hosts are fetched (no
// arbitrary URLs → no SSRF).
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0 Safari/537.36"

function allowed(raw: string): URL | null {
  try {
    const u = new URL(raw)
    if (u.protocol !== "https:") return null
    if (u.hostname !== "yahoo.com" && !u.hostname.endsWith(".yahoo.com")) return null
    return u
  } catch {
    return null
  }
}

function decode(s: string) {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim()
}

function meta(html: string, prop: string) {
  const m = html.match(new RegExp(`<meta[^>]+(?:property|name)="${prop}"[^>]+content="([^"]*)"`, "i"))
  return m ? decode(m[1]) : ""
}

export async function GET(request: Request) {
  const session = await resolveCurrentSession()
  if (!session?.id) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })

  const url = allowed(new URL(request.url).searchParams.get("url") ?? "")
  if (!url) return NextResponse.json({ ok: false, error: "Unsupported source" }, { status: 400 })

  try {
    const res = await fetch(url.toString(), {
      headers: { "User-Agent": UA, Accept: "text/html" },
      cache: "no-store",
      redirect: "follow",
      signal: AbortSignal.timeout(12000),
    })
    if (!res.ok) return NextResponse.json({ ok: false, error: "Article unavailable" }, { status: 502 })
    const finalHost = new URL(res.url).hostname
    if (finalHost !== "yahoo.com" && !finalHost.endsWith(".yahoo.com")) {
      return NextResponse.json({ ok: false, error: "Article unavailable" }, { status: 502 })
    }
    const html = await res.text()

    type Block = { type: "p"; text: string } | { type: "img"; src: string; caption: string }
    const blocks: Block[] = []
    const seen = new Set<string>()
    for (const m of html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>|<figure\b[\s\S]*?<\/figure>/g)) {
      if (m[1] !== undefined) {
        const text = decode(m[1].replace(/<[^>]+>/g, ""))
        if (text.length > 40 && !/yahoo/i.test(text) && !/links to .* pays us/i.test(text)) {
          blocks.push({ type: "p", text })
        }
        continue
      }
      const fig = m[0]
      const img = fig.match(/<img\b[^>]*>/i)?.[0] ?? ""
      const src = decode(img.match(/\b(?:data-src|src)="(https:\/\/[^"]+)"/i)?.[1] ?? "")
      if (!src || seen.has(src) || /logo|icon|avatar|loading/i.test(src)) continue
      seen.add(src)
      const caption = decode(
        (fig.match(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/i)?.[1] ?? "").replace(/<[^>]+>|<!--.*?-->/g, ""),
      )
      blocks.push({ type: "img", src, caption: /yahoo/i.test(caption) ? "" : caption })
    }
    const ogImage = meta(html, "og:image")
    if (ogImage.startsWith("https://") && !blocks.some((b) => b.type === "img")) {
      blocks.unshift({ type: "img", src: ogImage, caption: "" })
    }
    const limited = blocks.slice(0, 100)

    const author = meta(html, "author")
    const published = meta(html, "article:published_time")

    return NextResponse.json({
      ok: true,
      title: meta(html, "og:title"),
      author: /yahoo/i.test(author) ? "" : author,
      publishedAt: published || null,
      paragraphs: limited.flatMap((b) => (b.type === "p" ? [b.text] : [])),
      blocks: limited,
    })
  } catch {
    return NextResponse.json({ ok: false, error: "Article unavailable" }, { status: 502 })
  }
}
