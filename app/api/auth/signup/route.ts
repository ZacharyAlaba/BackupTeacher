import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { firstName, lastName, name: legacyName, email, password, confirmPassword } = body as {
      firstName?: string;
      lastName?: string;
      name?: string;
      email?: string;
      password?: string;
      confirmPassword?: string;
    };
    const safeFirstName = typeof firstName === "string" ? firstName.trim() : "";
    const safeLastName = typeof lastName === "string" ? lastName.trim() : "";
    const safeLegacyName = typeof legacyName === "string" ? legacyName.trim() : "";
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const safePassword = typeof password === "string" ? password : "";
    const safeConfirmPassword = typeof confirmPassword === "string" ? confirmPassword : "";
    const name = `${safeFirstName} ${safeLastName}`.trim() || safeLegacyName;

    if ((!safeFirstName && !safeLegacyName) || (safeFirstName && !safeLastName) || !name || !normalizedEmail || !safePassword || !safeConfirmPassword) {
      return NextResponse.json(
        { message: "All fields are required." },
        { status: 400 }
      );
    }

    if (safePassword.length < 6) {
      return NextResponse.json(
        { message: "Password must be at least 6 characters." },
        { status: 400 }
      );
    }

    if (safePassword !== safeConfirmPassword) {
      return NextResponse.json(
        { message: "Passwords do not match." },
        { status: 400 }
      );
    }

    try {
      const existingUser = await prisma.user.findUnique({
        where: { email: normalizedEmail },
      });

      if (existingUser) {
        return NextResponse.json(
          { message: "Email is already registered." },
          { status: 409 }
        );
      }

      const existingRequest = await prisma.teacherSignupRequest.findUnique({
        where: { email: normalizedEmail },
      });

      if (existingRequest?.status === "PENDING") {
        return NextResponse.json(
          { message: "A request with this email is already waiting for administrator approval." },
          { status: 409 }
        );
      }

      const hashedPassword = await bcrypt.hash(safePassword, 10);
      if (existingRequest) {
        await prisma.teacherSignupRequest.update({
          where: { id: existingRequest.id },
          data: { name, passwordHash: hashedPassword, status: "PENDING" },
        });
      } else {
        await prisma.teacherSignupRequest.create({
          data: {
            name,
            email: normalizedEmail,
            passwordHash: hashedPassword,
          },
        });
      }

      return NextResponse.json(
        { message: "Registration request submitted. You can sign in after an administrator approves it." },
        { status: 201 }
      );
    } catch (dbError) {
      console.error("Database error during signup:", dbError);
      if (dbError && typeof dbError === "object" && "code" in dbError && dbError.code === "P2002") {
        return NextResponse.json(
          { message: "A request with this email has already been submitted." },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { message: "Teacher registration is temporarily unavailable. Please try again later or contact the administrator." },
        { status: 503 }
      );
    }
  } catch (error) {
    console.error("Signup error:", error);
    return NextResponse.json(
      { message: "Something went wrong. Please try again." },
      { status: 500 }
    );
  }
}
