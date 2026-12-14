import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"

import { prisma } from "@/lib/prisma"
import {
  assertCaseWriteAccess,
  getSessionContext,
} from "@/lib/server/access"

const updateEntitySchema = z.object({
  entity: z.string().trim().min(1).max(200).optional(),
  type: z.enum([
    "Person",
    "Organization",
    "Phone Number",
    "Email",
    "Location",
    "Vehicle",
    "IP Address",
    "Account",
  ]).optional(),
  designation: z.string().trim().max(200).nullable().optional(),
  confidence: z.number().min(0).max(1).nullable().optional(),
  directLinks: z.number().int().nonnegative().optional(),
  indirectLinks: z.number().int().nonnegative().optional(),
})

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  const { id } = await params
  const existing = await prisma.entity.findUnique({
    where: { id },
    select: { id: true, caseId: true },
  })
  if (!existing) {
    return NextResponse.json({ error: "Entity not found" }, { status: 404 })
  }

  const access = await assertCaseWriteAccess(existing.caseId, context)
  if (!access.allowed) {
    return NextResponse.json({ error: "Access denied" }, { status: 403 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 })
  }

  const input = updateEntitySchema.safeParse(body)
  if (!input.success) {
    return NextResponse.json(
      { error: "Invalid entity", details: input.error.flatten() },
      { status: 400 }
    )
  }

  const entity = await prisma.entity.update({
    where: { id },
    data: {
      ...(input.data.entity ? { name: input.data.entity } : {}),
      ...(input.data.type ? { type: input.data.type } : {}),
      ...(input.data.designation !== undefined ? { designation: input.data.designation } : {}),
      ...(input.data.confidence !== undefined ? { confidence: input.data.confidence } : {}),
      ...(input.data.directLinks !== undefined ? { directLinks: input.data.directLinks } : {}),
      ...(input.data.indirectLinks !== undefined ? { indirectLinks: input.data.indirectLinks } : {}),
    },
  })

  await prisma.auditEvent.create({
    data: {
      action: "ENTITY_UPDATED",
      targetType: "Entity",
      targetId: id,
      stationId: context.stationId,
      userId: context.userId,
      details: input.data,
    },
  })

  return NextResponse.json({ data: entity })
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  const { id } = await params
  const existing = await prisma.entity.findUnique({
    where: { id },
    select: { id: true, caseId: true },
  })
  if (!existing) {
    return NextResponse.json({ error: "Entity not found" }, { status: 404 })
  }

  const access = await assertCaseWriteAccess(existing.caseId, context)
  if (!access.allowed) {
    return NextResponse.json({ error: "Access denied" }, { status: 403 })
  }

  await prisma.entity.delete({ where: { id } })
  await prisma.auditEvent.create({
    data: {
      action: "ENTITY_DELETED",
      targetType: "Entity",
      targetId: id,
      stationId: context.stationId,
      userId: context.userId,
    },
  })

  return NextResponse.json({ data: { id, deleted: true } })
}
