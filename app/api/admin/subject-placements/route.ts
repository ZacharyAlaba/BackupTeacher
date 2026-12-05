import { getServerSession } from "next-auth";
import { NextRequest, NextResponse } from "next/server";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isPrismaSchemaMismatch } from "@/lib/prismaSchemaMismatch";
import { normalizeSubjectName } from "@/lib/normalizeSubjectName";

type PlacementInput = {
  sectionId: string;
  timeSlotId: string;
  subjectId: string;
};

function subjectMatchesSection(
  subject: { gradeLevel: string; track: string | null },
  section: { gradeLevel: string; track: string }
) {
  const tracks = (subject.track || "")
    .split(/[,|]/)
    .map((track) => track.trim().toUpperCase())
    .filter(Boolean);
  const sectionTrack = section.track.trim().toUpperCase();
  return (
    subject.gradeLevel === section.gradeLevel &&
    (tracks.length === 0 || tracks.includes("ALL") || tracks.includes(sectionTrack))
  );
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session || session.user.role !== "ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const placements = await prisma.subjectPlacement.findMany({
      include: {
        subject: true,
        section: { select: { id: true, name: true, gradeLevel: true, track: true } },
        timeSlot: true,
      },
      orderBy: [{ section: { name: "asc" } }, { timeSlot: { day: "asc" } }, { timeSlot: { startTime: "asc" } }],
    });

    return NextResponse.json(
      placements.map((placement) => ({
        ...placement,
        subject: placement.subject
          ? { ...placement.subject, name: normalizeSubjectName(placement.subject.name) }
          : null,
      }))
    );
  } catch (error) {
    console.error("Subject placements fetch error:", error);
    if (isPrismaSchemaMismatch(error)) {
      return NextResponse.json(
        { error: "Database schema is out of date. Run `npx prisma db push` to add subject placements." },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: "Failed to fetch subject placements" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || session.user.role !== "ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    if (Array.isArray(body.defaults)) {
      const defaults = body.defaults as PlacementInput[];
      const validDefaults = defaults.filter(
        (item) => item?.sectionId && item?.timeSlotId && item?.subjectId
      );
      if (validDefaults.length !== defaults.length) {
        return NextResponse.json({ error: "Invalid default subject placements" }, { status: 400 });
      }

      const sectionIds = Array.from(new Set(validDefaults.map((item) => item.sectionId)));
      const timeSlotIds = Array.from(new Set(validDefaults.map((item) => item.timeSlotId)));
      const subjectIds = Array.from(new Set(validDefaults.map((item) => item.subjectId)));
      const [sections, timeSlots, subjects, schedules] = await Promise.all([
        prisma.section.findMany({ where: { id: { in: sectionIds } } }),
        prisma.timeSlot.findMany({ where: { id: { in: timeSlotIds } } }),
        prisma.subject.findMany({ where: { id: { in: subjectIds } } }),
        prisma.scheduleBlock.findMany({
          where: { sectionId: { in: sectionIds }, timeSlotId: { in: timeSlotIds } },
          select: { sectionId: true, timeSlotId: true },
        }),
      ]);
      const sectionById = new Map(sections.map((section) => [section.id, section]));
      const subjectById = new Map(subjects.map((subject) => [subject.id, subject]));
      const timeSlotIdSet = new Set(timeSlots.map((timeSlot) => timeSlot.id));
      const scheduledKeys = new Set(schedules.map((schedule) => `${schedule.sectionId}:${schedule.timeSlotId}`));

      for (const item of validDefaults) {
        const section = sectionById.get(item.sectionId);
        const subject = subjectById.get(item.subjectId);
        if (
          !section ||
          !subject ||
          !timeSlotIdSet.has(item.timeSlotId) ||
          !subjectMatchesSection(subject, section)
        ) {
          return NextResponse.json({ error: "A default subject does not match its section or time slot" }, { status: 400 });
        }
      }

      const pendingDefaults = validDefaults.filter(
        (item) => !scheduledKeys.has(`${item.sectionId}:${item.timeSlotId}`)
      );
      const result = await prisma.subjectPlacement.createMany({
        data: pendingDefaults.map((item) => ({ ...item, isDefault: true })),
        skipDuplicates: true,
      });

      return NextResponse.json({ created: result.count });
    }

    const { sectionId, timeSlotId, subjectId } = body as PlacementInput;
    if (!sectionId || !timeSlotId || !subjectId) {
      return NextResponse.json(
        { error: "Section, time slot, and subject are required" },
        { status: 400 }
      );
    }

    const [section, timeSlot, subject, existingSchedule, existingPlacement] = await Promise.all([
      prisma.section.findUnique({ where: { id: sectionId } }),
      prisma.timeSlot.findUnique({ where: { id: timeSlotId } }),
      prisma.subject.findUnique({ where: { id: subjectId } }),
      prisma.scheduleBlock.findUnique({
        where: { sectionId_timeSlotId: { sectionId, timeSlotId } },
        select: { id: true },
      }),
      prisma.subjectPlacement.findUnique({
        where: { sectionId_timeSlotId: { sectionId, timeSlotId } },
        select: { isDefault: true },
      }),
    ]);

    if (!section || !timeSlot || !subject) {
      return NextResponse.json({ error: "Invalid section, time slot, or subject" }, { status: 400 });
    }
    if (!subjectMatchesSection(subject, section)) {
      return NextResponse.json(
        { error: `${subject.name} is not available for ${section.track} ${section.gradeLevel}` },
        { status: 400 }
      );
    }
    if (existingSchedule) {
      return NextResponse.json({ error: "This slot already has a teacher assignment" }, { status: 409 });
    }

    const placement = await prisma.subjectPlacement.upsert({
      where: { sectionId_timeSlotId: { sectionId, timeSlotId } },
      create: { sectionId, timeSlotId, subjectId },
      update: { subjectId, isRemoved: false },
      include: {
        subject: true,
        section: { select: { id: true, name: true, gradeLevel: true, track: true } },
        timeSlot: true,
      },
    });

    return NextResponse.json(
      {
        ...placement,
        isDefault: existingPlacement?.isDefault ?? placement.isDefault,
        subject: placement.subject
          ? { ...placement.subject, name: normalizeSubjectName(placement.subject.name) }
          : null,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Subject placement save error:", error);
    if (isPrismaSchemaMismatch(error)) {
      return NextResponse.json(
        { error: "Database schema is out of date. Run `npx prisma db push` to add subject placements." },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: "Failed to save subject placement" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || session.user.role !== "ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const sectionId = searchParams.get("sectionId");
    const timeSlotId = searchParams.get("timeSlotId");
    const hideDefault = searchParams.get("hideDefault") === "true";
    if (!sectionId || !timeSlotId) {
      return NextResponse.json({ error: "Section and time slot are required" }, { status: 400 });
    }

    const existing = await prisma.subjectPlacement.findUnique({
      where: { sectionId_timeSlotId: { sectionId, timeSlotId } },
      select: { id: true, isDefault: true },
    });

    if (hideDefault || existing?.isDefault) {
      await prisma.subjectPlacement.upsert({
        where: { sectionId_timeSlotId: { sectionId, timeSlotId } },
        create: { sectionId, timeSlotId, subjectId: null, isDefault: true, isRemoved: true },
        update: { subjectId: null, isRemoved: true },
      });
    } else if (existing) {
      await prisma.subjectPlacement.delete({ where: { id: existing.id } });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Subject placement removal error:", error);
    if (isPrismaSchemaMismatch(error)) {
      return NextResponse.json(
        { error: "Database schema is out of date. Run `npx prisma db push` to add subject placements." },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: "Failed to remove subject placement" }, { status: 500 });
  }
}
