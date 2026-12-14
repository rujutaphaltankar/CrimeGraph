import { NextRequest, NextResponse } from "next/server"
import { createHash } from "node:crypto"

import { prisma } from "@/lib/prisma"
import {
  ALLOWED_DOCUMENT_TYPES,
  MAX_DOCUMENT_BYTES,
} from "@/lib/server/document-files"
import { assertCaseWriteAccess, getSessionContext } from "@/lib/server/access"
import { requireDocumentStorage, uploadPrivateDocument } from "@/lib/server/storage"

export async function POST(request: NextRequest) {
  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  try {
    requireDocumentStorage()
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Storage unavailable" },
      { status: 503 }
    )
  }

  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return NextResponse.json({ error: "Multipart form data is required" }, { status: 400 })
  }

  const file = formData.get("file")
  const caseId = String(formData.get("caseId") ?? "").trim()
  const title = String(formData.get("title") ?? "").trim()

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "A document file is required" }, { status: 400 })
  }
  if (!caseId) {
    return NextResponse.json({ error: "caseId is required" }, { status: 400 })
  }
  if (!title) {
    return NextResponse.json({ error: "Document title is required" }, { status: 400 })
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    return NextResponse.json(
      { error: "Document exceeds the 25 MB upload limit" },
      { status: 413 }
    )
  }
  if (!ALLOWED_DOCUMENT_TYPES.has(file.type)) {
    return NextResponse.json(
      { error: `Unsupported document type: ${file.type || "unknown"}` },
      { status: 415 }
    )
  }

  const access = await assertCaseWriteAccess(caseId, context)
  if (!access.allowed) {
    return NextResponse.json(
      { error: access.reason === "not_found" ? "Case not found" : "Access denied" },
      { status: access.reason === "not_found" ? 404 : 403 }
    )
  }

  const bytes = await file.arrayBuffer()
  const sha256 = createHash("sha256").update(Buffer.from(bytes)).digest("hex")

  const existing = await prisma.document.findUnique({
    where: { sha256 },
  })
  if (existing) {
    return NextResponse.json(
      { error: "This exact document has already been uploaded", data: { id: existing.id } },
      { status: 409 }
    )
  }

  const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 180)
  const pathname = `cases/${caseId}/${crypto.randomUUID()}/${safeName}`

  try {
    const stored = await uploadPrivateDocument(pathname, new File([bytes], safeName, {
      type: file.type,
    }))

    const document = await prisma.document.create({
      data: {
        title,
        fileName: safeName,
        originalName: file.name,
        mimeType: file.type,
        fileSize: file.size,
        sha256,
        storageKey: stored.pathname,
        storageUrl: stored.url,
        status: "UPLOADED",
        caseId,
      },
    })

    await prisma.auditEvent.create({
      data: {
        action: "DOCUMENT_UPLOADED",
        targetType: "Document",
        targetId: document.id,
        stationId: context.stationId,
        userId: context.userId,
        details: { caseId, fileName: file.name, sha256, mimeType: file.type },
      },
    })

    return NextResponse.json({ data: document }, { status: 201 })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Document upload failed" },
      { status: 502 }
    )
  }
}
