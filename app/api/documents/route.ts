import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"

import { prisma } from "@/lib/prisma"
import {
  assertCaseAccess,
  assertCaseWriteAccess,
  canManageCase,
  getSessionContext,
} from "@/lib/server/access"
import { parsePagination } from "@/lib/server/pagination"

const documentSchema = z.object({
  title: z.string().trim().min(1).max(200),
  fileName: z.string().trim().min(1).max(255),
  originalName: z.string().trim().max(255).optional(),
  mimeType: z.string().trim().max(150).optional(),
  fileSize: z.number().int().nonnegative().max(25 * 1024 * 1024).optional(),
  storageKey: z.string().trim().max(500).optional(),
  storageUrl: z.string().trim().max(2000).optional(),
  caseId: z.string().min(1),
})

export async function GET(request: NextRequest) {
  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  const caseId = request.nextUrl.searchParams.get("caseId")
  if (caseId) {
    const access = await assertCaseAccess(caseId, context)
    if (!access.allowed) {
      return NextResponse.json(
        { error: access.reason === "not_found" ? "Case not found" : "Access denied" },
        { status: access.reason === "not_found" ? 404 : 403 }
      )
    }
  }

  const stationFilter =
    context.role === "SYSTEM_ADMIN" || !context.stationId
      ? undefined
      : context.stationId

  const pagination = parsePagination(request.nextUrl.searchParams)
  const search = request.nextUrl.searchParams.get("search")?.trim()
  const where = {
      ...(caseId ? { caseId } : {}),
      ...(stationFilter ? { case: { stationId: stationFilter } } : {}),
      status: { not: "DELETED" as const },
      ...(search ? {
        OR: [
          { title: { contains: search, mode: "insensitive" as const } },
          { fileName: { contains: search, mode: "insensitive" as const } },
        ],
      } : {}),
    }

  const [documents, total] = await Promise.all([
    prisma.document.findMany({
    where,
    include: { case: { select: { id: true, firNumber: true } } },
    orderBy: { createdAt: "desc" },
    skip: pagination.skip,
    take: pagination.take,
  }),
    prisma.document.count({ where }),
  ])

  return NextResponse.json({
    data: documents,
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

  const input = documentSchema.safeParse(body)
  if (!input.success) {
    return NextResponse.json(
      { error: "Invalid document", details: input.error.flatten() },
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

  const document = await prisma.document.create({
    data: {
      ...input.data,
      status: "UPLOADED",
    },
  })

  await prisma.auditEvent.create({
    data: {
      action: "DOCUMENT_CREATED",
      targetType: "Document",
      targetId: document.id,
      stationId: context.stationId,
      userId: context.userId,
      details: { caseId: input.data.caseId, fileName: input.data.fileName },
    },
  })

  return NextResponse.json({ data: document }, { status: 201 })
}
