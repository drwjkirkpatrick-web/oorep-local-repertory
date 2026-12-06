import { NextResponse } from "next/server";
import { isAdminPasswordSet, setAdminPassword, createAdminSession, validateAdminPassword } from "@/lib/adminAuth";
import { consumeAdminLoginAttempt, resetAdminLoginAttempts } from "@/lib/security";

export async function POST(request: Request) {
  // Throttle before parsing JSON or running the deliberately expensive PBKDF2.
  const rate = consumeAdminLoginAttempt(request);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many login attempts. Try again later." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds), "Cache-Control": "no-store" } }
    );
  }

  try {
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (!Number.isFinite(declaredLength) || declaredLength > 4096) {
      return NextResponse.json({ ok: false, error: "Request is too large" }, { status: 413 });
    }
    const body = await request.json();
    const { password, setup } = body;

    if (typeof password !== "string" || password.length < 12 || password.length > 256) {
      return NextResponse.json({ ok: false, error: "Password must be 12–256 characters" }, { status: 400 });
    }

    if (setup) {
      if (isAdminPasswordSet()) {
        return NextResponse.json({ ok: false, error: "Admin password already set" }, { status: 400 });
      }
      setAdminPassword(password);
      resetAdminLoginAttempts(request);
      const token = createAdminSession();
      const res = NextResponse.json({ ok: true });
      res.cookies.set("admin_session", token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict",
        path: "/",
        maxAge: 8 * 60 * 60,
      });
      return res;
    }

    if (!isAdminPasswordSet()) {
      return NextResponse.json({ ok: false, error: "Admin password not set yet" }, { status: 400 });
    }

    if (!validateAdminPassword(password)) {
      return NextResponse.json({ ok: false, error: "Invalid password" }, { status: 401 });
    }

    resetAdminLoginAttempts(request);
    const token = createAdminSession();
    const res = NextResponse.json({ ok: true });
    res.cookies.set("admin_session", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: 8 * 60 * 60,
    });
    return res;
  } catch (err) {
    console.error("[POST /api/admin/auth]", err);
    return NextResponse.json({ ok: false, error: "Server error" }, { status: 500 });
  }
}
