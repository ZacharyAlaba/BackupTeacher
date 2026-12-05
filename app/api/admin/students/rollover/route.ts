import { getServerSession } from "next-auth/next";
import { NextRequest, NextResponse } from "next/server";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

class RolloverError extends Error {
  constructor(message: string, public statusCode = 400) {
    super(message);
  }
}

export async function GET() {
  const session = await getServerSession(authOptions);

  if (!session || session.user?.role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const [students, sections] = await Promise.all([
      prisma.student.findMany({
        where: {
          status: "ACTIVE",
          gradeLevel: { in: ["G11", "G12"] },
        },
        select: {
          id: true,
          studentId: true,
          gradeLevel: true,
          user: { select: { name: true } },
          section: { select: { id: true, name: true, track: true } },
        },
        orderBy: [{ gradeLevel: "asc" }, { user: { name: "asc" } }],
      }),
      prisma.section.findMany({
        where: { gradeLevel: "G12" },
        select: { id: true, name: true, track: true },
        orderBy: [{ track: "asc" }, { name: "asc" }],
      }),
    ]);

    return NextResponse.json({
      students: students.map((student) => ({
        id: student.id,
        studentId: student.studentId,
        name: student.user.name,
        gradeLevel: student.gradeLevel,
        section: student.section,
      })),
      sections,
    });
  } catch (error) {
    console.error("Failed to load student rollover data:", error);
    return NextResponse.json({ error: "Failed to load student rollover data" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);

  if (!session || session.user?.role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  if (
    !body ||
    typeof body !== "object" ||
    !("promotions" in body) ||
    !("graduationIds" in body) ||
    !Array.isArray(body.promotions) ||
    !Array.isArray(body.graduationIds)
  ) {
    return NextResponse.json({ error: "Promotions and graduationIds are required" }, { status: 400 });
  }

  const promotions: Array<{ studentId: string; targetSectionId: string }> = [];
  for (const entry of body.promotions) {
    if (
      !entry ||
      typeof entry !== "object" ||
      !("studentId" in entry) ||
      !("targetSectionId" in entry) ||
      typeof entry.studentId !== "string" ||
      typeof entry.targetSectionId !== "string" ||
      !entry.studentId.trim() ||
      !entry.targetSectionId.trim()
    ) {
      return NextResponse.json({ error: "Each promotion needs a student and Grade 12 section" }, { status: 400 });
    }

    promotions.push({
      studentId: entry.studentId.trim(),
      targetSectionId: entry.targetSectionId.trim(),
    });
  }

  const graduationIds: string[] = [];
  for (const studentId of body.graduationIds) {
    if (typeof studentId !== "string" || !studentId.trim()) {
      return NextResponse.json({ error: "Invalid graduating student ID" }, { status: 400 });
    }
    graduationIds.push(studentId.trim());
  }

  const studentIds = [
    ...promotions.map((promotion) => promotion.studentId),
    ...graduationIds,
  ];
  if (studentIds.length === 0) {
    return NextResponse.json({ error: "Select students to promote or graduate" }, { status: 400 });
  }
  if (new Set(studentIds).size !== studentIds.length) {
    return NextResponse.json({ error: "A student can only be included once" }, { status: 400 });
  }

  const targetSectionIds = Array.from(
    new Set(promotions.map((promotion) => promotion.targetSectionId))
  );

  try {
    const result = await prisma.$transaction(async (transaction) => {
      const students = await transaction.student.findMany({
        where: { id: { in: studentIds } },
        select: { id: true, gradeLevel: true, status: true },
      });

      if (students.length !== studentIds.length) {
        throw new RolloverError("Some selected students no longer exist. Refresh and try again.", 409);
      }

      const studentById = new Map(students.map((student) => [student.id, student]));
      for (const promotion of promotions) {
        const student = studentById.get(promotion.studentId);
        if (student?.status !== "ACTIVE" || student.gradeLevel !== "G11") {
          throw new RolloverError("Only active Grade 11 students can be promoted. Refresh and review the list.", 409);
        }
      }
      for (const studentId of graduationIds) {
        const student = studentById.get(studentId);
        if (student?.status !== "ACTIVE" || student.gradeLevel !== "G12") {
          throw new RolloverError("Only active Grade 12 students can be marked as graduated. Refresh and review the list.", 409);
        }
      }

      const targetSections = await transaction.section.findMany({
        where: { id: { in: targetSectionIds }, gradeLevel: "G12" },
        select: { id: true },
      });
      if (targetSections.length !== targetSectionIds.length) {
        throw new RolloverError("Every destination must be a Grade 12 section.");
      }

      const promotionsBySection = new Map<string, string[]>();
      for (const promotion of promotions) {
        const studentIdsForSection = promotionsBySection.get(promotion.targetSectionId) || [];
        studentIdsForSection.push(promotion.studentId);
        promotionsBySection.set(promotion.targetSectionId, studentIdsForSection);
      }

      for (const [sectionId, sectionStudentIds] of Array.from(promotionsBySection.entries())) {
        const updated = await transaction.student.updateMany({
          where: {
            id: { in: sectionStudentIds },
            gradeLevel: "G11",
            status: "ACTIVE",
          },
          data: { gradeLevel: "G12", sectionId },
        });
        if (updated.count !== sectionStudentIds.length) {
          throw new RolloverError("Student records changed during rollover. No changes were saved.", 409);
        }
      }

      if (graduationIds.length > 0) {
        const graduated = await transaction.student.updateMany({
          where: {
            id: { in: graduationIds },
            gradeLevel: "G12",
            status: "ACTIVE",
          },
          data: { status: "GRADUATED" },
        });
        if (graduated.count !== graduationIds.length) {
          throw new RolloverError("Student records changed during rollover. No changes were saved.", 409);
        }
      }

      await transaction.subjectStudent.deleteMany({
        where: { studentId: { in: studentIds } },
      });

      return {
        promoted: promotions.length,
        graduated: graduationIds.length,
      };
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof RolloverError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }

    console.error("Failed to process student rollover:", error);
    return NextResponse.json({ error: "Failed to process student rollover" }, { status: 500 });
  }
}
