import { hash } from "bcryptjs"

import { prisma } from "../lib/prisma"

async function main() {
  const station = await prisma.station.upsert({
    where: { code: "CEN-001" },
    update: {},
    create: {
      name: "Central Police Station",
      code: "CEN-001",
    },
  })

  const passwordHash = await hash("admin123", 10)

  await prisma.user.upsert({
    where: { email: "admin@crimegraph.local" },
    update: {
      name: "System Administrator",
      role: "SYSTEM_ADMIN",
      stationId: station.id,
      passwordHash,
    },
    create: {
      name: "System Administrator",
      email: "admin@crimegraph.local",
      passwordHash,
      role: "SYSTEM_ADMIN",
      stationId: station.id,
    },
  })

  let crimeCase = await prisma.case.findFirst({
    where: { firNumber: "CG-DEMO-2026-001" },
  })

  if (!crimeCase) {
    crimeCase = await prisma.case.create({
      data: {
        firNumber: "CG-DEMO-2026-001",
        title: "Demo investigation - 2026",
        description: "Sanitized fictional seed data for local development.",
        category: "demo",
        status: "investigating",
        priority: "normal",
        stationId: station.id,
      },
    })
  }

  const entitySeeds = [
    ["Rohan Verma", "Person"],
    ["Apex Technologies", "Organization"],
    ["987654321", "Phone Number"],
    ["Pune, Maharashtra", "Location"],
  ] as const

  const entities: Array<{ id: string; name: string }> = []
  for (const [name, type] of entitySeeds) {
    let entity = await prisma.entity.findFirst({
      where: { caseId: crimeCase.id, name, type },
    })
    if (!entity) {
      entity = await prisma.entity.create({
        data: { name, type, caseId: crimeCase.id },
      })
    }
    entities.push(entity)
  }

  await prisma.relationship.upsert({
    where: {
      caseId_sourceEntityId_targetEntityId_type: {
        caseId: crimeCase.id,
        sourceEntityId: entities[0].id,
        targetEntityId: entities[1].id,
        type: "ASSOCIATED_WITH",
      },
    },
    update: {},
    create: {
      caseId: crimeCase.id,
      sourceEntityId: entities[0].id,
      targetEntityId: entities[1].id,
      type: "ASSOCIATED_WITH",
      description: "Fictional demo relationship.",
      confidence: 1,
    },
  })

  await prisma.document.upsert({
    where: { sha256: "demo-no-real-file" },
    update: {},
    create: {
      title: "Sanitized Demo Investigation Report",
      fileName: "sanitized-demo-report.txt",
      originalName: "sanitized-demo-report.txt",
      mimeType: "text/plain",
      fileSize: 0,
      sha256: "demo-no-real-file",
      status: "COMPLETED",
      extractedText: "This document is fictional demo content.",
      caseId: crimeCase.id,
    },
  })

  console.log("Database seeded with a default station and admin user.")
}

main()
  .catch((error) => {
    console.error("Seed failed", error)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
