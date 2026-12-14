import { NextResponse } from "next/server"

import { getSessionContext } from "@/lib/server/access"
import { prisma } from "@/lib/prisma"

export async function GET() {
  const context = await getSessionContext()
  if (!context) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  const user = await prisma.user.findUnique({
    where: { id: context.userId },
    include: { station: { select: { id: true, name: true, code: true } } },
  })

  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  return NextResponse.json({
    data: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      station: user.station,
    },
  })
}
