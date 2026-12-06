import { NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/adminAuth";

/** Return a 401 response, or null when the caller has a valid admin session. */
export async function requireAdminApi(): Promise<NextResponse | null> {
  const auth = await requireAdminSession();
  if (auth.ok === false) {
    return NextResponse.json(
      { ok: false, error: auth.message },
      { status: auth.status, headers: { "Cache-Control": "no-store" } }
    );
  }
  return null;
}
