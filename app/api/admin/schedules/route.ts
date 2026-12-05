import { getServerSession } from "next-auth";
import { NextRequest, NextResponse } from "next/server";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isPrismaSchemaMismatch } from "@/lib/prismaSchemaMismatch";
import { normalizeSubjectName } from "@/lib/normalizeSubjectName";
import { validateSectionSubjectPlacement, WEEKDAYS } from "@/lib/schedulingRules";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || session.user.role !== "ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const schedules = await prisma.scheduleBlock.findMany({
      include: {
        teacher: {
          select: {
            id: true,
            user: { select: { name: true, email: true } },
          },
        },
        subject: true,
        section: true,
        timeSlot: true,
        roomRecord: true,
      },
      orderBy: [{ timeSlot: { day: "asc" } }, { timeSlot: { startTime: "asc" } }],
    });

    return NextResponse.json(
      schedules.map((schedule: any) => ({
        ...schedule,
        subject: {
          ...schedule.subject,
          name: normalizeSubjectName(schedule.subject.name),
        },
        room: schedule.roomRecord?.name ?? schedule.room ?? null,
      }))
    );
  } catch (error) {
    console.error("Schedules fetch error:", error);
    return NextResponse.json([]);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || session.user.role !== "ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { teacherId, subjectId, sectionId, roomId, room, overrideRules, overrideReason } = body;

    // Accept either a single timeSlotId or a group of timeSlotIds (e.g. a subject
    // that meets Monday-Thursday). The whole group is created atomically: if any
    // slot in the group conflicts, NONE of the slots are created.
    const rawTimeSlotIds: string[] = Array.isArray(body.timeSlotIds)
      ? body.timeSlotIds
      : body.timeSlotId
      ? [body.timeSlotId]
      : [];
    const timeSlotIds = Array.from(new Set(rawTimeSlotIds.filter(Boolean)));

    if (!teacherId || !subjectId || !sectionId || timeSlotIds.length === 0) {
      return NextResponse.json({ error: "All fields required" }, { status: 400 });
    }

    if (overrideRules && !overrideReason?.trim()) {
      return NextResponse.json({ error: "Override reason required" }, { status: 400 });
    }

    const [subject, section, requestedTimeSlots, existingTeacherConflict, existingSectionConflict, qualification] = await Promise.all([
      prisma.subject.findUnique({ where: { id: subjectId } }),
      prisma.section.findUnique({ where: { id: sectionId } }),
      prisma.timeSlot.findMany({ where: { id: { in: timeSlotIds } } }),
      prisma.scheduleBlock.findFirst({
        where: { teacherId, timeSlotId: { in: timeSlotIds } },
        include: { timeSlot: true },
      }),
      prisma.scheduleBlock.findFirst({
        where: { sectionId, timeSlotId: { in: timeSlotIds } },
        include: { timeSlot: true },
      }),
      overrideRules ? Promise.resolve(null) : prisma.teacherQualification.findFirst({
        where: { teacherId, subjectId },
      }),
    ]);

    if (!subject || requestedTimeSlots.length !== timeSlotIds.length) {
      return NextResponse.json({ error: "Invalid subject or time slot" }, { status: 400 });
    }

    if (!section) {
      return NextResponse.json({ error: "Invalid section" }, { status: 400 });
    }

    const subjectTracks = (subject.track || "")
      .split(/[,|]/)
      .map((track) => track.trim().toUpperCase())
      .filter(Boolean);
    const sectionTrack = (section.track || "").trim().toUpperCase();
    if (
      subjectTracks.length > 0 &&
      !subjectTracks.includes("ALL") &&
      !subjectTracks.includes(sectionTrack)
    ) {
      return NextResponse.json(
        { error: `${subject.name} is not assigned to the ${section.track} track` },
        { status: 400 }
      );
    }

    const roomRecord = roomId
      ? await prisma.room.findFirst({ where: { id: roomId, sectionId }, select: { id: true, name: true } })
      : null;
    if (roomId && !roomRecord) {
      return NextResponse.json({ error: "Room does not belong to this section" }, { status: 400 });
    }

    // Check for conflicts across every slot in the group before creating anything.
    if (existingTeacherConflict) {
      return NextResponse.json(
        { error: `Teacher already has a class at this time (${existingTeacherConflict.timeSlot.day})` },
        { status: 400 }
      );
    }

    if (existingSectionConflict) {
      return NextResponse.json(
        { error: `Section already has a class at this time (${existingSectionConflict.timeSlot.day})` },
        { status: 400 }
      );
    }

    // Rule checks (only bypassable with override)
    if (!overrideRules) {
      const sectionSubjectSchedules = await prisma.scheduleBlock.findMany({
        where: {
          sectionId,
          subjectId,
        },
        include: {
          timeSlot: true,
        },
      });

      const seenDays = sectionSubjectSchedules.map((s: any) => ({ day: s.timeSlot.day }));
      for (const timeSlot of requestedTimeSlots) {
        const placementValidation = validateSectionSubjectPlacement(subject.name, seenDays, timeSlot.day);
        if (!placementValidation.valid) {
          return NextResponse.json({ error: placementValidation.error }, { status: 400 });
        }
        seenDays.push({ day: timeSlot.day });
      }

      const teacherSchedules = await prisma.scheduleBlock.findMany({
        where: { teacherId },
        include: { timeSlot: true },
      });

      const daysUsed = new Set(teacherSchedules.map((s: any) => s.timeSlot.day));
      requestedTimeSlots.forEach((timeSlot) => daysUsed.add(timeSlot.day));

      const hasDayOff = WEEKDAYS.some((day) => !daysUsed.has(day));
      if (!hasDayOff) {
        return NextResponse.json(
          { error: "Teacher must have at least one day off" },
          { status: 400 }
        );
      }
    }

    // Qualification check: ensure teacher is qualified to teach this subject
    if (!qualification && !overrideRules) {
      return NextResponse.json({ error: "Teacher is not qualified for this subject" }, { status: 400 });
    }

    // Create every slot in the group in a single transaction: all-or-nothing.
    const createdSchedules = await prisma.$transaction(async (transaction) => {
      const created = [];
      for (const timeSlotId of timeSlotIds) {
        created.push(await transaction.scheduleBlock.create({
          data: {
            teacherId,
            subjectId,
            sectionId,
            timeSlotId,
            roomId: roomRecord?.id ?? null,
            room: roomRecord?.name ?? room ?? null,
          },
          include: {
            teacher: {
              select: {
                id: true,
                user: { select: { name: true, email: true } },
              },
            },
            subject: true,
            section: true,
            timeSlot: true,
            roomRecord: true,
          },
        }));
      }

      await transaction.subjectPlacement.updateMany({
        where: {
          sectionId,
          timeSlotId: { in: timeSlotIds },
          subjectId,
          isRemoved: false,
        },
        data: { isRemoved: true },
      });

      return created;
    });

    return NextResponse.json(
      createdSchedules.length === 1 ? createdSchedules[0] : createdSchedules,
      { status: 201 }
    );
  } catch (error) {
    console.error("Schedule creation error:", error);
    if (isPrismaSchemaMismatch(error)) {
      return NextResponse.json(
        { error: "Database schema is out of date. Run `npx prisma db push` to add subject placements." },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: "Failed to create schedule" }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || session.user.role !== "ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id, teacherId, subjectId, sectionId, timeSlotId, room } = await request.json();

    if (!id) {
      return NextResponse.json({ error: "Schedule ID required" }, { status: 400 });
    }

    const schedule = await prisma.scheduleBlock.update({
      where: { id },
      data: {
        ...(teacherId && { teacherId }),
        ...(subjectId && { subjectId }),
        ...(sectionId && { sectionId }),
        ...(timeSlotId && { timeSlotId }),
        ...(room !== undefined && { room: room || null }),
      },
      include: {
        teacher: {
          select: {
            id: true,
            user: { select: { name: true, email: true } },
          },
        },
        subject: true,
        section: true,
        timeSlot: true,
      },
    });

    return NextResponse.json(schedule);
  } catch (error) {
    console.error("Schedule update error:", error);
    return NextResponse.json({ error: "Failed to update schedule" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || session.user.role !== "ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const isDefault = searchParams.get("isDefault") === "true";

    if (!id) {
      return NextResponse.json({ error: "Schedule ID required" }, { status: 400 });
    }

    const result = await prisma.$transaction(async (transaction) => {
      const selectedSchedule = await transaction.scheduleBlock.findUnique({
        where: { id },
        select: { sectionId: true, subjectId: true, timeSlotId: true },
      });

      if (!selectedSchedule) {
        return null;
      }

      const attendance = await transaction.attendanceRecord.deleteMany({
        where: {
          sectionId: selectedSchedule.sectionId,
          subjectId: selectedSchedule.subjectId,
        },
      });
      await transaction.scheduleBlock.delete({ where: { id } });
      await transaction.subjectPlacement.upsert({
        where: {
          sectionId_timeSlotId: {
            sectionId: selectedSchedule.sectionId,
            timeSlotId: selectedSchedule.timeSlotId,
          },
        },
        create: {
          sectionId: selectedSchedule.sectionId,
          subjectId: selectedSchedule.subjectId,
          timeSlotId: selectedSchedule.timeSlotId,
          isDefault,
        },
        update: {
          subjectId: selectedSchedule.subjectId,
          isRemoved: false,
        },
      });

      return {
        deletedSchedules: 1,
        deletedAttendanceRecords: attendance.count,
      };
    });

    if (!result) {
      return NextResponse.json({ error: "Schedule assignment not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error("Schedule deletion error:", error);
    if (isPrismaSchemaMismatch(error)) {
      return NextResponse.json(
        { error: "Database schema is out of date. Run `npx prisma db push` to add subject placements." },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: "Failed to delete schedule" }, { status: 500 });
  }
}
