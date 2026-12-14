import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"

import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { assertCaseWriteAccess, canManageCase, getSessionContext } from "@/lib/server/access"
import { parsePagination } from "@/lib/server/pagination"

const entityTypeSchema = z.enum([
  "Person",
  "Organization",
  "Phone Number",
  "Email",
  "Location",
  "Vehicle",
  "IP Address",
  "Account",
])

const querySchema = z.object({
  search: z.string().optional(),
  type: entityTypeSchema.optional(),
  caseId: z.string().optional(),
})

const createEntitySchema = z.object({
  entity: z.string().trim().min(1).max(200),
  type: entityTypeSchema,
  caseId: z.string().trim().min(1).max(100),
})

export async function GET(request: NextRequest) {
  const session = await auth()
  if (!session?.user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  const query = querySchema.safeParse({
    search: request.nextUrl.searchParams.get("search") ?? undefined,
    type: request.nextUrl.searchParams.get("type") ?? undefined,
    caseId: request.nextUrl.searchParams.get("caseId") ?? undefined,
  })

  if (!query.success) {
    return NextResponse.json(
      { error: "Invalid entity filters", details: query.error.flatten() },
      { status: 400 }
    )
  }

  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  const stationFilter =
    context.role === "SYSTEM_ADMIN" || !context.stationId
      ? undefined
      : context.stationId

  const pagination = parsePagination(request.nextUrl.searchParams)
  const where = {
      ...(query.data.caseId ? { caseId: query.data.caseId } : {}),
      ...(query.data.type ? { type: query.data.type } : {}),
      ...(query.data.search
        ? {
            OR: [
              { name: { contains: query.data.search, mode: "insensitive" as const } },
              { id: { contains: query.data.search, mode: "insensitive" as const } },
            ],
          }
        : {}),
      ...(stationFilter ? { case: { stationId: stationFilter } } : {}),
    }

  const [entities, total] = await Promise.all([
    prisma.entity.findMany({
    where,
    include: { case: { select: { id: true, firNumber: true } } },
    orderBy: { createdAt: "desc" },
    skip: pagination.skip,
    take: pagination.take,
  }),
    prisma.entity.count({ where }),
  ])

  return NextResponse.json({
    data: entities.map((entity) => ({
      id: entity.id,
      entity: entity.name,
      type: entity.type,
      directLinks: entity.directLinks,
      indirectLinks: entity.indirectLinks,
      caseId: entity.caseId,
      firNumber: entity.case.firNumber,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt,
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
  if (!canManageCase(context)) {
    return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 })
  }

  let body: unknown

  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 })
  }

  const input = createEntitySchema.safeParse(body)

  if (!input.success) {
    return NextResponse.json(
      { error: "Invalid entity", details: input.error.flatten() },
      { status: 400 }
    )
  }

  const access = await assertCaseWriteAccess(input.data.caseId, context)
  if (!access.allowed) {
    return NextResponse.json(
      { error: access.reason === "not_found" ? "Case not found" : "Access denied" },
      { status: access.reason === "not_found" ? 404 : 403 }
    )
  }

  const entity = await prisma.entity.create({
    data: {
      name: input.data.entity,
      type: input.data.type,
      caseId: input.data.caseId,
    },
  })

  await prisma.auditEvent.create({
    data: {
      action: "ENTITY_CREATED",
      targetType: "Entity",
      targetId: entity.id,
      stationId: context.stationId,
      userId: context.userId,
      details: { caseId: input.data.caseId, type: input.data.type },
    },
  })

  return NextResponse.json({ data: entity }, { status: 201 })
}