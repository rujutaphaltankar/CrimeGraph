export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024

export const ALLOWED_DOCUMENT_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/csv",
  "application/csv",
])

export function getDocumentTypeLabel(mimeType: string | null) {
  if (!mimeType) return "Text"
  if (mimeType === "application/pdf") return "PDF"
  if (mimeType.startsWith("image/")) return "Image"
  if (mimeType.includes("wordprocessing")) return "Word"
  if (mimeType.includes("sheet") || mimeType === "text/csv" || mimeType === "application/csv") {
    return "Spreadsheet"
  }
  return "Text"
}
