import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`
    return NextResponse.json({
      status: "ok",
      service: "crimegraph",
      storage: "prisma",
      productionReady: false,
      timestamp: new Date().toISOString(),
    })
  } catch {
    return NextResponse.json(
      {
        status: "degraded",
        service: "crimegraph",
        storage: "unavailable",
        productionReady: false,
        timestamp: new Date().toISOString(),
      },
      { status: 503 }
    )
  }
}