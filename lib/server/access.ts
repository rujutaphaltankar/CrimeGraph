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

  return {
    userId: session.user.id,
    role: session.user.role,
    stationId: session.user.stationId ?? null,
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
