import "server-only"

export const DD_MAX_FILES = 4
export const DD_MAX_FILE_BYTES = 10 * 1024 * 1024

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
const DOC = "application/msword"
const NATIVE = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"])

export function ddMediaType(file: File): string | null {
  const name = file.name.toLowerCase()
  if (NATIVE.has(file.type)) return file.type
  if (file.type === DOCX || name.endsWith(".docx")) return DOCX
  if (file.type === DOC || name.endsWith(".doc")) return DOC
  if (name.endsWith(".pdf")) return "application/pdf"
  if (/\.(jpe?g)$/.test(name)) return "image/jpeg"
  if (name.endsWith(".png")) return "image/png"
  if (name.endsWith(".webp")) return "image/webp"
  return null
}

export function validateDdFiles(files: File[]): string | null {
  if (files.length > DD_MAX_FILES) return `Attach at most ${DD_MAX_FILES} documents.`
  for (const f of files) {
    if (!ddMediaType(f)) return `${f.name}: only PDF, Word (DOC/DOCX), JPG, PNG or WEBP.`
    if (f.size > DD_MAX_FILE_BYTES) return `${f.name} is larger than 10 MB.`
  }
  return null
}

export type DdModelPart =
  | { type: "file"; data: Uint8Array; mediaType: string; filename: string }
  | { type: "text"; text: string }

async function wordText(buffer: Buffer, mediaType: string): Promise<string> {
  if (mediaType === DOCX) {
    const mammoth = await import("mammoth")
    const { value } = await mammoth.extractRawText({ buffer })
    return value
  }
  const WordExtractor = (await import("word-extractor")).default
  const doc = await new WordExtractor().extract(buffer)
  return doc.getBody()
}

/** Turns an upload into something the model can read: PDFs/images natively, Word files as extracted text. */
export async function toDdModelPart(file: File): Promise<DdModelPart> {
  const mediaType = ddMediaType(file) ?? file.type
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (mediaType === DOCX || mediaType === DOC) {
    let text = ""
    try {
      text = (await wordText(Buffer.from(bytes), mediaType)).trim()
    } catch {
      text = ""
    }
    return {
      type: "text",
      text: `DOCUMENT "${file.name}" (Word file, extracted text):\n${text ? text.slice(0, 40000) : "[The text of this Word file could not be read.]"}`,
    }
  }
  return { type: "file", data: bytes, mediaType, filename: file.name }
}
