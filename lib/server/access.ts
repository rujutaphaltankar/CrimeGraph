import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"

export type SessionContext = {
  userId: string
  role: string
  stationId: string | null
}

export async function getSessionContext(): Promise<SessionContext | null> {
  const session = await auth()

  if (!session?.user?.id) {
    return null
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, role: true, stationId: true, active: true },
  })

  if (!user || !user.active) {
    return null
  }

  return {
    userId: user.id,
    role: user.role,
    stationId: user.stationId,
  }
}

export function canManageStation(context: SessionContext) {
  return context.role === "STATION_ADMIN" || context.role === "SYSTEM_ADMIN"
}

export function canManageCase(context: SessionContext) {
  return (
    context.role === "SHO" ||
    context.role === "INVESTIGATOR" ||
    context.role === "STATION_ADMIN" ||
    context.role === "SYSTEM_ADMIN"
  )
}

export function canCreateCase(context: SessionContext) {
  return (
    context.role === "SHO" ||
    context.role === "STATION_ADMIN" ||
    context.role === "SYSTEM_ADMIN"
  )
}

export async function assertCaseAccess(caseId: string, context: SessionContext) {
  const crimeCase = await prisma.case.findUnique({
    where: { id: caseId },
    select: { id: true, stationId: true, assignedToId: true },
  })

  if (!crimeCase) {
    return { allowed: false, reason: "not_found" as const }
  }

  if (context.role === "SYSTEM_ADMIN") {
    return { allowed: true as const, crimeCase }
  }

  if (context.stationId && crimeCase.stationId === context.stationId) {
    return { allowed: true as const, crimeCase }
  }

  const approvedRequest = await prisma.caseRequest.findFirst({
    where: {
      caseId,
      requesterId: context.userId,
      status: "APPROVED",
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
  })

  if (approvedRequest) {
    return { allowed: true as const, crimeCase }
  }

  return { allowed: false, reason: "forbidden" as const }
}

export async function assertCaseWriteAccess(caseId: string, context: SessionContext) {
  const readAccess = await assertCaseAccess(caseId, context)
  if (!readAccess.allowed) {
    return readAccess
  }
  const crimeCase = readAccess.crimeCase
  if (!crimeCase) {
    return { allowed: false as const, reason: "not_found" as const }
  }

  if (context.role === "SYSTEM_ADMIN" || context.role === "STATION_ADMIN") {
    return { allowed: true as const, crimeCase }
  }

  if (context.role === "SHO") {
    return crimeCase.stationId === context.stationId
      ? { allowed: true as const, crimeCase }
      : { allowed: false as const, reason: "forbidden" as const }
  }

  if (context.role === "INVESTIGATOR") {
    return crimeCase.stationId === context.stationId &&
      crimeCase.assignedToId === context.userId
      ? { allowed: true as const, crimeCase }
      : { allowed: false as const, reason: "forbidden" as const }
  }

  return { allowed: false as const, reason: "forbidden" as const }
}
