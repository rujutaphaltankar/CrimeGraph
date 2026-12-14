import { put, del } from "@vercel/blob"

export type StoredDocument = {
  url: string
  pathname: string
}

export function requireDocumentStorage() {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    throw new Error("Private document storage is not configured")
  }
}

export async function uploadPrivateDocument(
  pathname: string,
  file: File
): Promise<StoredDocument> {
  requireDocumentStorage()

  const blob = await put(pathname, file, {
    access: "private",
    addRandomSuffix: false,
    token: process.env.BLOB_READ_WRITE_TOKEN,
  })

  return { url: blob.url, pathname: blob.pathname }
}

export async function archivePrivateDocument(url: string) {
  requireDocumentStorage()
  await del(url, { token: process.env.BLOB_READ_WRITE_TOKEN })
}
