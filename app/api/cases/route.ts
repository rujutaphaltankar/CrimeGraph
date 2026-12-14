import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"

import { prisma } from "@/lib/prisma"
import {
  canCreateCase,
  getSessionContext,
} from "@/lib/server/access"
import { parsePagination } from "@/lib/server/pagination"

const createCaseSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).optional(),
  category: z.string().trim().max(100).optional(),
  firNumber: z.string().trim().max(100).optional(),
  status: z.enum(["open", "investigating", "pending_closure", "closed", "archived"]).default("open"),
  priority: z.enum(["normal", "high", "critical"]).default("normal"),
  assignedToId: z.string().trim().optional(),
})

export async function GET(request: NextRequest) {
  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  const pagination = parsePagination(request.nextUrl.searchParams)
  const search = request.nextUrl.searchParams.get("search")?.trim()
  const status = request.nextUrl.searchParams.get("status")?.trim()
  const where =
    context.role === "SYSTEM_ADMIN" || !context.stationId
      ? {
          ...(search ? {
            OR: [
              { title: { contains: search, mode: "insensitive" as const } },
              { firNumber: { contains: search, mode: "insensitive" as const } },
            ],
          } : {}),
          ...(status ? { status } : {}),
        }
      : {
          stationId: context.stationId,
          ...(search ? {
            OR: [
              { title: { contains: search, mode: "insensitive" as const } },
              { firNumber: { contains: search, mode: "insensitive" as const } },
            ],
          } : {}),
          ...(status ? { status } : {}),
        }

  const [cases, total] = await Promise.all([
    prisma.case.findMany({
    where,
    include: {
      assignedTo: { select: { id: true, name: true, role: true } },
      _count: { select: { entities: true, documents: true } },
    },
    orderBy: { createdAt: "desc" },
    skip: pagination.skip,
    take: pagination.take,
  }),
    prisma.case.count({ where }),
  ])

  return NextResponse.json({
    data: cases.map((crimeCase) => ({
      id: crimeCase.id,
      firNumber: crimeCase.firNumber,
      title: crimeCase.title,
      status: crimeCase.status,
      priority: crimeCase.priority,
      assignedTo: crimeCase.assignedTo?.name ?? null,
      totalEntities: crimeCase._count.entities,
      totalDocuments: crimeCase._count.documents,
      createdAt: crimeCase.createdAt,
    })),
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
  if (!canCreateCase(context) || !context.stationId) {
    return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 })
  }

  const input = createCaseSchema.safeParse(body)
  if (!input.success) {
    return NextResponse.json(
      { error: "Invalid case", details: input.error.flatten() },
      { status: 400 }
    )
  }

  if (input.data.assignedToId) {
    const assignee = await prisma.user.findUnique({
      where: { id: input.data.assignedToId },
      select: { id: true, stationId: true, active: true },
    })
    if (!assignee || !assignee.active || assignee.stationId !== context.stationId) {
      return NextResponse.json({ error: "Invalid case assignee" }, { status: 400 })
    }
  }

  const crimeCase = await prisma.case.create({
    data: {
      title: input.data.title,
      description: input.data.description,
      category: input.data.category,
      firNumber: input.data.firNumber,
      status: input.data.status,
      priority: input.data.priority,
      assignedToId: input.data.assignedToId,
      stationId: context.stationId,
    },
  })

  await prisma.auditEvent.create({
    data: {
      action: "CASE_CREATED",
      targetType: "Case",
      targetId: crimeCase.id,
      stationId: context.stationId,
      userId: context.userId,
      details: { firNumber: crimeCase.firNumber, title: crimeCase.title },
    },
  })

  return NextResponse.json({ data: crimeCase }, { status: 201 })
}
