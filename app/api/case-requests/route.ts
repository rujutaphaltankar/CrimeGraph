import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"

import { prisma } from "@/lib/prisma"
import {
  canManageStation,
  getSessionContext,
} from "@/lib/server/access"
import { parsePagination } from "@/lib/server/pagination"

const requestSchema = z.object({
  title: z.string().trim().min(1).max(200),
  reason: z.string().trim().min(1).max(5000),
  caseId: z.string().min(1),
  expiresAt: z.string().datetime().optional(),
})

export async function GET(request: NextRequest) {
  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  const pagination = parsePagination(request.nextUrl.searchParams)
  const status = request.nextUrl.searchParams.get("status")?.trim()
  const baseWhere = context.role === "SYSTEM_ADMIN"
      ? {}
      : {
          OR: [
            { requesterId: context.userId },
            { case: { stationId: context.stationId ?? "__none__" } },
          ],
        }
  const where = status
    ? {
        ...baseWhere,
        status: status as "PENDING" | "APPROVED" | "REJECTED" | "REVOKED" | "EXPIRED",
      }
    : baseWhere

  const [requests, total] = await Promise.all([
    prisma.caseRequest.findMany({
    where,
    include: {
      requester: { select: { id: true, name: true, role: true } },
      reviewer: { select: { id: true, name: true } },
      case: { select: { id: true, title: true, firNumber: true } },
    },
    orderBy: { requestedAt: "desc" },
    skip: pagination.skip,
    take: pagination.take,
  }),
    prisma.caseRequest.count({ where }),
  ])

  return NextResponse.json({
    data: requests,
    pagination: {
      page: pagination.page,
      pageSize: pagination.pageSize,
      total,
      totalPages: Math.ceil(total / pagination.pageSize),
    },
  })
}

export async function POST(request: NextRequest) {
  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 })
  }

  const input = requestSchema.safeParse(body)
  if (!input.success) {
    return NextResponse.json(
      { error: "Invalid case access request", details: input.error.flatten() },
      { status: 400 }
    )
  }

  const crimeCase = await prisma.case.findUnique({
    where: { id: input.data.caseId },
    select: { id: true, stationId: true },
  })
  if (!crimeCase) {
    return NextResponse.json({ error: "Case not found" }, { status: 404 })
  }
  if (context.stationId === crimeCase.stationId) {
    return NextResponse.json(
      { error: "A case request is only needed for a case outside your station" },
      { status: 400 }
    )
  }

  const caseRequest = await prisma.caseRequest.create({
    data: {
      title: input.data.title,
      reason: input.data.reason,
      caseId: input.data.caseId,
      requesterId: context.userId,
      expiresAt: input.data.expiresAt ? new Date(input.data.expiresAt) : null,
      status: "PENDING",
    },
  })

  await prisma.auditEvent.create({
    data: {
      action: "CASE_ACCESS_REQUESTED",
      targetType: "CaseRequest",
      targetId: caseRequest.id,
      stationId: context.stationId,
      userId: context.userId,
      details: { caseId: input.data.caseId },
    },
  })

  return NextResponse.json({ data: caseRequest }, { status: 201 })
}

export async function PATCH(request: NextRequest) {
  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }
  if (!canManageStation(context)) {
    return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 })
  }

  const body = z.object({
    id: z.string().min(1),
    status: z.enum(["APPROVED", "REJECTED", "REVOKED"]),
    reviewNote: z.string().trim().max(5000).optional(),
  })

  let json: unknown
  try {
    json = await request.json()
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 })
  }

  const input = body.safeParse(json)
  if (!input.success) {
    return NextResponse.json(
      { error: "Invalid review", details: input.error.flatten() },
      { status: 400 }
    )
  }

  const existing = await prisma.caseRequest.findUnique({
    where: { id: input.data.id },
    include: { case: { select: { stationId: true } } },
  })
  if (!existing) {
    return NextResponse.json({ error: "Case request not found" }, { status: 404 })
  }
  if (
    context.role !== "SYSTEM_ADMIN" &&
    existing.case?.stationId !== context.stationId
  ) {
    return NextResponse.json({ error: "Access denied" }, { status: 403 })
  }

  const reviewed = await prisma.caseRequest.update({
    where: { id: input.data.id },
    data: {
      status: input.data.status,
      reviewNote: input.data.reviewNote,
      reviewerId: context.userId,
      reviewedAt: new Date(),
    },
  })

  await prisma.auditEvent.create({
    data: {
      action: `CASE_ACCESS_REQUEST_${input.data.status}`,
      targetType: "CaseRequest",
      targetId: reviewed.id,
      stationId: context.stationId,
      userId: context.userId,
      details: { status: input.data.status, reviewNote: input.data.reviewNote },
    },
  })

  return NextResponse.json({ data: reviewed })
}
