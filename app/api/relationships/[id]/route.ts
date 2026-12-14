import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"

import { prisma } from "@/lib/prisma"
import { assertCaseWriteAccess, getSessionContext } from "@/lib/server/access"

const updateSchema = z.object({
  type: z.enum([
    "ASSOCIATED_WITH",
    "KNOWS",
    "WORKS_FOR",
    "OWNS",
    "TRANSFERRED_TO",
    "COMMUNICATED_WITH",
    "TRAVELLED_TO",
    "WITNESSED",
    "MENTIONED_IN",
    "OTHER",
  ]).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  confidence: z.number().min(0).max(1).optional(),
  occurredAt: z.string().datetime().nullable().optional(),
  evidenceDocumentId: z.string().nullable().optional(),
})

async function getAuthorizedRelationship(id: string) {
  const context = await getSessionContext()
  if (!context) return { context: null, relationship: null, access: null }

  const relationship = await prisma.relationship.findUnique({
    where: { id },
    select: { id: true, caseId: true },
  })
  if (!relationship) return { context, relationship: null, access: null }

  const access = await assertCaseWriteAccess(relationship.caseId, context)
  return { context, relationship, access }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const { context, relationship, access } = await getAuthorizedRelationship(id)
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }
  if (!relationship) {
    return NextResponse.json({ error: "Relationship not found" }, { status: 404 })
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
      { error: "Invalid relationship", details: input.error.flatten() },
      { status: 400 }
    )
  }

  if (input.data.evidenceDocumentId) {
    const document = await prisma.document.findFirst({
      where: { id: input.data.evidenceDocumentId, caseId: relationship.caseId },
    })
    if (!document) {
      return NextResponse.json({ error: "Evidence document not found" }, { status: 400 })
    }
  }

  const updated = await prisma.relationship.update({
    where: { id },
    data: {
      ...input.data,
      occurredAt: input.data.occurredAt === undefined
        ? undefined
        : input.data.occurredAt
          ? new Date(input.data.occurredAt)
          : null,
    },
  })

  await prisma.auditEvent.create({
    data: {
      action: "RELATIONSHIP_UPDATED",
      targetType: "Relationship",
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
  const { context, relationship, access } = await getAuthorizedRelationship(id)
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }
  if (!relationship) {
    return NextResponse.json({ error: "Relationship not found" }, { status: 404 })
  }
  if (!access?.allowed) {
    return NextResponse.json({ error: "Access denied" }, { status: 403 })
  }

  await prisma.relationship.delete({ where: { id } })
  await prisma.auditEvent.create({
    data: {
      action: "RELATIONSHIP_DELETED",
      targetType: "Relationship",
      targetId: id,
      stationId: context.stationId,
      userId: context.userId,
    },
  })

  return NextResponse.json({ data: { id, deleted: true } })
}
