import { type NextRequest, NextResponse } from "next/server"
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client"
import { resolveCurrentSession } from "@/lib/session-user"

// Token endpoint for storing a generated Paymaster agreement PDF in the
// signed-in user's document repository.
export const runtime = "nodejs"

export async function POST(request: NextRequest): Promise<NextResponse> {
  const body = (await request.json()) as HandleUploadBody
  try {
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        const session = await resolveCurrentSession()
        if (!session) throw new Error("Unauthorized")
        if (!pathname.startsWith("paymaster/")) throw new Error("Invalid upload path")
        // Letterhead and signature images are kept so a saved agreement can be
        // reopened and regenerated with the same branding.
        const isAsset = pathname.startsWith("paymaster/assets/")
        return {
          allowedContentTypes: isAsset ? ["image/png", "image/jpeg"] : ["application/pdf"],
          maximumSizeInBytes: 15 * 1024 * 1024,
          addRandomSuffix: true,
        }
      },
      onUploadCompleted: async () => {},
    })
    return NextResponse.json(jsonResponse)
  } catch (error) {
    const message = error instanceof Error ? error.message : "Upload authorization failed."
    return NextResponse.json({ error: message }, { status: 400 })
  }
}
