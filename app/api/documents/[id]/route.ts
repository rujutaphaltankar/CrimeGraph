import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"

import { prisma } from "@/lib/prisma"
import {
  assertCaseAccess,
  assertCaseWriteAccess,
  getSessionContext,
} from "@/lib/server/access"
import { archivePrivateDocument } from "@/lib/server/storage"

const updateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  fileName: z.string().trim().min(1).max(255).optional(),
  originalName: z.string().trim().max(255).nullable().optional(),
  mimeType: z.string().trim().max(150).nullable().optional(),
  fileSize: z.number().int().nonnegative().max(25 * 1024 * 1024).nullable().optional(),
  storageKey: z.string().trim().max(500).nullable().optional(),
  storageUrl: z.string().trim().max(2000).nullable().optional(),
})

async function getAuthorizedDocument(id: string) {
  const context = await getSessionContext()
  if (!context) return { context: null, document: null, access: null }

  const document = await prisma.document.findUnique({
    where: { id },
    select: { id: true, caseId: true, status: true },
  })
  if (!document) return { context, document: null, access: null }

  const access = await assertCaseWriteAccess(document.caseId, context)
  return { context, document, access }
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  const { id } = await params
  const document = await prisma.document.findUnique({
    where: { id },
  })
  if (!document) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 })
  }
  if (document.status === "DELETED") {
    return NextResponse.json({ error: "Document is archived" }, { status: 410 })
  }

  const access = await assertCaseAccess(document.caseId, context)
  if (!access.allowed) {
    return NextResponse.json({ error: "Access denied" }, { status: 403 })
  }
  if (!document.storageUrl) {
    return NextResponse.json({ error: "Document storage URL is unavailable" }, { status: 404 })
  }

  await prisma.auditEvent.create({
    data: {
      action: "DOCUMENT_ACCESSED",
      targetType: "Document",
      targetId: id,
      stationId: context.stationId,
      userId: context.userId,
    },
  })

  return NextResponse.redirect(document.storageUrl)
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const { context, document, access } = await getAuthorizedDocument(id)
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }
  if (!document) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 })
  }
  if (!access?.allowed) {
    return NextResponse.json({ error: "Access denied" }, { status: 403 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 })
  }

  const input = updateSchema.safeParse(body)
  if (!input.success) {
    return NextResponse.json(
      { error: "Invalid document", details: input.error.flatten() },
      { status: 400 }
    )
  }

  const updated = await prisma.document.update({
    where: { id },
    data: input.data,
  })

  await prisma.auditEvent.create({
    data: {
      action: "DOCUMENT_UPDATED",
      targetType: "Document",
      targetId: id,
      stationId: context.stationId,
      userId: context.userId,
      details: input.data,
    },
  })

  return NextResponse.json({ data: updated })
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const { context, document, access } = await getAuthorizedDocument(id)
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }
  if (!document) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 })
  }
  if (!access?.allowed) {
    return NextResponse.json({ error: "Access denied" }, { status: 403 })
  }

  if (document.status !== "DELETED") {
    const storedDocument = await prisma.document.findUnique({
      where: { id },
      select: { storageUrl: true },
    })
    if (storedDocument?.storageUrl) {
      try {
        await archivePrivateDocument(storedDocument.storageUrl)
      } catch (error) {
        return NextResponse.json(
          {
            error:
              error instanceof Error
                ? `Remote document archive failed: ${error.message}`
                : "Remote document archive failed",
          },
          { status: 502 }
        )
      }
    }
  }

  await prisma.document.update({
    where: { id },
    data: { status: "DELETED", storageUrl: null },
  })

  await prisma.auditEvent.create({
    data: {
      action: "DOCUMENT_ARCHIVED",
      targetType: "Document",
      targetId: id,
      stationId: context.stationId,
      userId: context.userId,
    },
  })

  return NextResponse.json({ data: { id, archived: true } })
}
