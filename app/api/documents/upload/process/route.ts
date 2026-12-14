import { NextRequest, NextResponse } from "next/server"

import { prisma } from "@/lib/prisma"
import { assertCaseWriteAccess, getSessionContext } from "@/lib/server/access"

export async function POST(request: NextRequest) {
  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  const documentId = request.nextUrl.searchParams.get("id")
  if (!documentId) {
    return NextResponse.json({ error: "id is required" }, { status: 400 })
  }

  const document = await prisma.document.findUnique({
    where: { id: documentId },
  })
  if (!document) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 })
  }

  const access = await assertCaseWriteAccess(document.caseId, context)
  if (!access.allowed) {
    return NextResponse.json({ error: "Access denied" }, { status: 403 })
  }

  await prisma.document.update({
    where: { id: documentId },
    data: { status: "PROCESSING", processingError: null },
  })

  try {
    if (!document.storageUrl) {
      throw new Error("The document has no private storage URL")
    }

    if (document.mimeType !== "text/plain" && document.mimeType !== "text/csv" && document.mimeType !== "application/csv") {
      throw new Error(
        "Automatic extraction is not configured for this format. Configure OCR/document extraction and retry."
      )
    }

    const response = await fetch(document.storageUrl)
    if (!response.ok) {
      throw new Error(`Storage retrieval failed with status ${response.status}`)
    }

    const extractedText = await response.text()
    const updated = await prisma.document.update({
      where: { id: documentId },
      data: {
        status: "COMPLETED",
        extractedText: extractedText.slice(0, 5_000_000),
        processingError: null,
      },
    })

    await prisma.auditEvent.create({
      data: {
        action: "DOCUMENT_PROCESSING_COMPLETED",
        targetType: "Document",
        targetId: documentId,
        stationId: context.stationId,
        userId: context.userId,
      },
    })

    return NextResponse.json({ data: updated })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Document processing failed"
    const updated = await prisma.document.update({
      where: { id: documentId },
      data: { status: "FAILED", processingError: message },
    })

    await prisma.auditEvent.create({
      data: {
        action: "DOCUMENT_PROCESSING_FAILED",
        targetType: "Document",
        targetId: documentId,
        stationId: context.stationId,
        userId: context.userId,
        details: { error: message },
      },
    })

    return NextResponse.json({ data: updated, error: message }, { status: 422 })
  }
}
