import { getServerSession } from "next-auth/next";
import { NextRequest, NextResponse } from "next/server";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { generateTeacherId } from "@/lib/teacherIdGenerator";
import { isPrismaSchemaMismatch } from "@/lib/prismaSchemaMismatch";

async function requireAdmin() {
  const session = await getServerSession(authOptions);
  return session?.user.role === "ADMIN";
}

export async function GET() {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const requests = await prisma.teacherSignupRequest.findMany({
      where: { status: "PENDING" },
      select: {
        id: true,
        name: true,
        email: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    });

    return NextResponse.json(requests);
  } catch (error) {
    console.error("Teacher signup requests fetch error:", error);
    if (isPrismaSchemaMismatch(error)) {
      return NextResponse.json(
        { error: "Teacher approval needs the database schema update. Please contact the administrator." },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: "Failed to fetch teacher signup requests." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    if (!(await requireAdmin())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "A request ID and valid action are required." }, { status: 400 });
    }
    const id = typeof body.id === "string" ? body.id.trim() : "";
    const action = body.action;
    if (!id || (action !== "approve" && action !== "reject")) {
      return NextResponse.json({ error: "A request ID and valid action are required." }, { status: 400 });
    }

    if (action === "reject") {
      const result = await prisma.teacherSignupRequest.updateMany({
        where: { id, status: "PENDING" },
        data: { status: "REJECTED", passwordHash: null },
      });

      if (result.count === 0) {
        return NextResponse.json({ error: "This request was already handled or no longer exists." }, { status: 409 });
      }

      return NextResponse.json({ status: "REJECTED" });
    }

    const signupRequest = await prisma.teacherSignupRequest.findUnique({
      where: { id },
      select: { id: true, name: true, email: true, status: true },
    });

    if (!signupRequest) {
      return NextResponse.json({ error: "Signup request not found." }, { status: 404 });
    }
    if (signupRequest.status !== "PENDING") {
      return NextResponse.json({ error: "This request was already handled." }, { status: 409 });
    }

    const existingUser = await prisma.user.findUnique({
      where: { email: signupRequest.email },
      select: { id: true },
    });
    if (existingUser) {
      return NextResponse.json(
        { error: "An account with this email already exists. Manage that teacher account instead." },
        { status: 409 }
      );
    }

    const teacherId = await generateTeacherId();
    const result = await prisma.$transaction(async (transaction) => {
      const currentRequest = await transaction.teacherSignupRequest.findUnique({
        where: { id },
      });
      if (!currentRequest || currentRequest.status !== "PENDING") {
        return { kind: "handled" as const };
      }
      if (!currentRequest.passwordHash) {
        return { kind: "missing-password" as const };
      }

      const userAlreadyExists = await transaction.user.findUnique({
        where: { email: currentRequest.email },
        select: { id: true },
      });
      if (userAlreadyExists) {
        return { kind: "account-exists" as const };
      }

      const user = await transaction.user.create({
        data: {
          name: currentRequest.name,
          email: currentRequest.email,
          password: currentRequest.passwordHash,
          role: "TEACHER",
        },
      });
      const teacher = await transaction.teacher.create({
        data: { teacherId, userId: user.id },
      });
      await transaction.teacherSignupRequest.update({
        where: { id },
        data: { status: "APPROVED", passwordHash: null },
      });

      return { kind: "approved" as const, teacherId: teacher.teacherId };
    });

    if (result.kind === "handled") {
      return NextResponse.json({ error: "This request was already handled." }, { status: 409 });
    }
    if (result.kind === "account-exists") {
      return NextResponse.json(
        { error: "An account with this email already exists. Manage that teacher account instead." },
        { status: 409 }
      );
    }
    if (result.kind === "missing-password") {
      return NextResponse.json(
        { error: "This request must be resubmitted before it can be approved." },
        { status: 409 }
      );
    }

    return NextResponse.json({ status: "APPROVED", teacherId: result.teacherId });
  } catch (error) {
    console.error("Teacher signup request update error:", error);
    if (isPrismaSchemaMismatch(error)) {
      return NextResponse.json(
        { error: "Teacher approval needs the database schema update. Please contact the administrator." },
        { status: 503 }
      );
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return NextResponse.json(
        { error: "This email or teacher ID is already in use. Refresh the list and try again." },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: "Failed to update teacher signup request." }, { status: 500 });
  }
}
