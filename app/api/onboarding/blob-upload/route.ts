import { type NextRequest, NextResponse } from "next/server"
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client"
import { ONBOARDING_BLOB_PREFIX } from "@/lib/onboarding-types"

// Public token endpoint for the /onboard enrolment form (the applicant has no
// account yet). Uploads are confined to the onboarding/ prefix, to ID-document
// file types and to 15 MB, with a random suffix so paths can't be guessed.
export const runtime = "nodejs"

export async function POST(request: NextRequest): Promise<NextResponse> {
  const body = (await request.json()) as HandleUploadBody
  try {
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (!pathname.startsWith(ONBOARDING_BLOB_PREFIX) || pathname.includes("..")) {
          throw new Error("Invalid upload path")
        }
        return {
          allowedContentTypes: [
            "image/*",
            "application/pdf",
            "application/msword",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          ],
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
