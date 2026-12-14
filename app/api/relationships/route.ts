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

const relationshipSchema = z.object({
  caseId: z.string().min(1),
  sourceEntityId: z.string().min(1),
  targetEntityId: z.string().min(1),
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
  ]).default("ASSOCIATED_WITH"),
  description: z.string().trim().max(5000).optional(),
  confidence: z.number().min(0).max(1).default(1),
  occurredAt: z.string().datetime().optional(),
  evidenceDocumentId: z.string().optional(),
})

export async function GET(request: NextRequest) {
  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  const caseId = request.nextUrl.searchParams.get("caseId")
  if (!caseId) {
    return NextResponse.json({ error: "caseId is required" }, { status: 400 })
  }

  const access = await assertCaseAccess(caseId, context)
  if (!access.allowed) {
    return NextResponse.json(
      { error: access.reason === "not_found" ? "Case not found" : "Access denied" },
      { status: access.reason === "not_found" ? 404 : 403 }
    )
  }

  const pagination = parsePagination(request.nextUrl.searchParams)
  const type = request.nextUrl.searchParams.get("type")?.trim()
  const relationshipWhere = {
    caseId,
    ...(type ? { type: type as
      "ASSOCIATED_WITH" | "KNOWS" | "WORKS_FOR" | "OWNS" |
      "TRANSFERRED_TO" | "COMMUNICATED_WITH" | "TRAVELLED_TO" |
      "WITNESSED" | "MENTIONED_IN" | "OTHER"
    } : {}),
  }

  const wantsPath =
    Boolean(request.nextUrl.searchParams.get("sourceEntityId")) ||
    Boolean(request.nextUrl.searchParams.get("targetEntityId"))

  const relationships = wantsPath
    ? await prisma.relationship.findMany({
        where: relationshipWhere,
        include: {
          sourceEntity: { select: { id: true, name: true, type: true } },
          targetEntity: { select: { id: true, name: true, type: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 5000,
      })
    : await prisma.relationship.findMany({
        where: relationshipWhere,
        include: {
          sourceEntity: { select: { id: true, name: true, type: true } },
          targetEntity: { select: { id: true, name: true, type: true } },
        },
        orderBy: { createdAt: "desc" },
        skip: pagination.skip,
        take: pagination.take,
      })

  const sourceEntityId = request.nextUrl.searchParams.get("sourceEntityId")
  const targetEntityId = request.nextUrl.searchParams.get("targetEntityId")

  if (sourceEntityId || targetEntityId) {
    if (!sourceEntityId || !targetEntityId) {
      return NextResponse.json(
        { error: "sourceEntityId and targetEntityId are required together" },
        { status: 400 }
      )
    }

    const entityIds = new Set(
      relationships.flatMap((relationship) => [
        relationship.sourceEntityId,
        relationship.targetEntityId,
      ])
    )
    if (!entityIds.has(sourceEntityId) || !entityIds.has(targetEntityId)) {
      return NextResponse.json(
        { error: "One or both path entities are not in this case" },
        { status: 400 }
      )
    }

    const adjacency = new Map<string, string[]>()
    for (const relationship of relationships) {
      const source = relationship.sourceEntityId
      const target = relationship.targetEntityId
      if (!adjacency.has(source)) adjacency.set(source, [])
      if (!adjacency.has(target)) adjacency.set(target, [])
      adjacency.get(source)?.push(target)
      adjacency.get(target)?.push(source)
    }

    const mode = request.nextUrl.searchParams.get("mode") ?? "lowest"
    let path: string[] = []

    if (mode === "highest") {
      const visited = new Set<string>()

      const visit = (current: string, candidate: string[]) => {
        if (candidate.length > 250) return
        visited.add(current)
        const nextCandidate = [...candidate, current]
        if (current === targetEntityId) {
          if (nextCandidate.length > path.length) path = nextCandidate
          return
        }

        for (const next of adjacency.get(current) ?? []) {
          if (!visited.has(next)) visit(next, nextCandidate)
        }

        visited.delete(current)
      }

      visit(sourceEntityId, [])
    } else {
      const queue: string[][] = [[sourceEntityId]]
      const visited = new Set([sourceEntityId])

      while (queue.length > 0) {
        const candidate = queue.shift()
        if (!candidate) break

        if (candidate[candidate.length - 1] === targetEntityId) {
          path = candidate
          break
        }

        for (const next of adjacency.get(candidate[candidate.length - 1]) ?? []) {
          if (!visited.has(next)) {
            visited.add(next)
            queue.push([...candidate, next])
          }
        }
      }
    }

    return NextResponse.json({
      data: relationships,
      path,
    })
  }

  const total = await prisma.relationship.count({ where: relationshipWhere })
  return NextResponse.json({
    data: relationships,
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

  const input = relationshipSchema.safeParse(body)
  if (!input.success) {
    return NextResponse.json(
      { error: "Invalid relationship", details: input.error.flatten() },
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

  const endpoints = await prisma.entity.findMany({
    where: { id: { in: [input.data.sourceEntityId, input.data.targetEntityId] } },
    select: { id: true, caseId: true },
  })

  if (
    endpoints.length !== 2 ||
    endpoints.some((entity) => entity.caseId !== input.data.caseId)
  ) {
    return NextResponse.json(
      { error: "Relationship entities must belong to the selected case" },
      { status: 400 }
    )
  }

  if (input.data.evidenceDocumentId) {
    const document = await prisma.document.findFirst({
      where: { id: input.data.evidenceDocumentId, caseId: input.data.caseId },
      select: { id: true },
    })
    if (!document) {
      return NextResponse.json({ error: "Evidence document not found" }, { status: 400 })
    }
  }

  const relationship = await prisma.relationship.create({
    data: {
      caseId: input.data.caseId,
      sourceEntityId: input.data.sourceEntityId,
      targetEntityId: input.data.targetEntityId,
      type: input.data.type,
      description: input.data.description,
      confidence: input.data.confidence,
      occurredAt: input.data.occurredAt ? new Date(input.data.occurredAt) : null,
      evidenceDocumentId: input.data.evidenceDocumentId,
      createdById: context.userId,
    },
  })

  await prisma.auditEvent.create({
    data: {
      action: "RELATIONSHIP_CREATED",
      targetType: "Relationship",
      targetId: relationship.id,
      stationId: context.stationId,
      userId: context.userId,
      details: { caseId: input.data.caseId, type: input.data.type },
    },
  })

  return NextResponse.json({ data: relationship }, { status: 201 })
}
