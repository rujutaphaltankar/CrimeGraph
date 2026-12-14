import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"

import { prisma } from "@/lib/prisma"
import {
  assertCaseWriteAccess,
  getSessionContext,
} from "@/lib/server/access"

const updateCaseSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  category: z.string().trim().max(100).nullable().optional(),
  firNumber: z.string().trim().max(100).nullable().optional(),
  status: z.enum(["open", "investigating", "pending_closure", "closed", "archived"]).optional(),
  priority: z.enum(["normal", "high", "critical"]).optional(),
  assignedToId: z.string().trim().nullable().optional(),
  closedAt: z.string().datetime().nullable().optional(),
})

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  const { id } = await params
  const access = await assertCaseWriteAccess(id, context)
  if (!access.allowed) {
    return NextResponse.json(
      { error: access.reason === "not_found" ? "Case not found" : "Access denied" },
      { status: access.reason === "not_found" ? 404 : 403 }
    )
  }

  const crimeCase = await prisma.case.findUnique({
    where: { id },
    include: {
      assignedTo: { select: { id: true, name: true, role: true } },
      station: { select: { id: true, name: true, code: true } },
      _count: { select: { entities: true, documents: true, relationships: true } },
    },
  })

  return NextResponse.json({ data: crimeCase })
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  const { id } = await params
  const access = await assertCaseWriteAccess(id, context)
  if (!access.allowed) {
    return NextResponse.json(
      { error: access.reason === "not_found" ? "Case not found" : "Access denied" },
      { status: access.reason === "not_found" ? 404 : 403 }
    )
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 })
  }

  const input = updateCaseSchema.safeParse(body)
  if (!input.success) {
    return NextResponse.json(
      { error: "Invalid case", details: input.error.flatten() },
      { status: 400 }
    )
  }

  if (input.data.assignedToId) {
    const stationId =
      access.allowed && access.crimeCase
        ? access.crimeCase.stationId
        : null
    const assignee = await prisma.user.findUnique({
      where: { id: input.data.assignedToId },
      select: { stationId: true, active: true },
    })
    if (!assignee || !assignee.active || assignee.stationId !== stationId) {
      return NextResponse.json({ error: "Invalid case assignee" }, { status: 400 })
    }
  }

  const crimeCase = await prisma.case.update({
    where: { id },
    data: {
      ...input.data,
      closedAt: input.data.closedAt === undefined
        ? undefined
        : input.data.closedAt
          ? new Date(input.data.closedAt)
          : null,
    },
  })

  await prisma.auditEvent.create({
    data: {
      action: "CASE_UPDATED",
      targetType: "Case",
      targetId: id,
      stationId: context.stationId,
      userId: context.userId,
      details: input.data,
    },
  })

  return NextResponse.json({ data: crimeCase })
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }
  if (context.role !== "SYSTEM_ADMIN" && context.role !== "STATION_ADMIN") {
    return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 })
  }

  const { id } = await params
  const access = await assertCaseWriteAccess(id, context)
  if (!access.allowed) {
    return NextResponse.json(
      { error: access.reason === "not_found" ? "Case not found" : "Access denied" },
      { status: access.reason === "not_found" ? 404 : 403 }
    )
  }

  await prisma.case.update({
    where: { id },
    data: { status: "archived", closedAt: new Date() },
  })

  await prisma.auditEvent.create({
    data: {
      action: "CASE_ARCHIVED",
      targetType: "Case",
      targetId: id,
      stationId: context.stationId,
      userId: context.userId,
    },
  })

  return NextResponse.json({ data: { id, archived: true } })
}
