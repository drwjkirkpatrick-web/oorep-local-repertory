import { NextResponse } from "next/server";
import { writeFileSync } from "fs";
import path from "path";
import crypto from "crypto";
import { getCaseByCode, FILES_DIR } from "@/lib/db";
import { requireAdminApi } from "@/lib/adminApi";
import { assertUploadPath, MAX_UPLOAD_BYTES, validateUploadSet } from "@/lib/security";
import { secureDirectory } from "@/lib/privateFiles";

export async function POST(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const caseCode = searchParams.get("case_code");

    let caseDoc = null;
    if (caseCode) {
      if (caseCode.length > 64) {
        return NextResponse.json({ ok: false, error: "Invalid case code" }, { status: 400 });
      }
      caseDoc = getCaseByCode(caseCode);
      if (!caseDoc) {
        return NextResponse.json({ ok: false, error: "Case not found" }, { status: 404 });
      }
    } else {
      // Dashboard uploads have no public case capability, so require admin auth.
      const denied = await requireAdminApi();
      if (denied) return denied;
    }

    const lengthHeader = request.headers.get("content-length");
    const declaredLength = lengthHeader === null ? null : Number(lengthHeader);
    if (declaredLength !== null && (!Number.isFinite(declaredLength) || declaredLength < 0)) {
      return NextResponse.json({ ok: false, error: "Invalid Content-Length" }, { status: 400 });
    }
    if (declaredLength !== null && declaredLength > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ ok: false, error: "Upload exceeds the total size limit" }, { status: 413 });
    }

    const form = await request.formData();
    const entries = form.getAll("file");
    if (entries.some((entry) => typeof entry === "string")) {
      return NextResponse.json({ ok: false, error: "Invalid file upload" }, { status: 400 });
    }
    const files = entries as File[];
    const validationError = validateUploadSet(files, declaredLength);
    if (validationError) {
      const status = validationError === "No files supplied" ? 400 : 413;
      return NextResponse.json({ ok: false, error: validationError }, { status });
    }

    const uploaded: { name: string; relative_path: string; type: string; size: number }[] = [];
    for (const file of files) {
      const cleaned = path.basename(file.name).replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120);
      const safeName = cleaned.replace(/^\.+/, "") || "upload";
      // Use the server-loaded code, not untrusted URL text, as the subdirectory.
      const subdir = caseDoc?.case_code || "practitioner-uploads";
      const relative = path.join(subdir, `${crypto.randomUUID()}_${safeName}`);
      const outPath = assertUploadPath(FILES_DIR, relative);
      secureDirectory(path.dirname(outPath));
      const buffer = Buffer.from(await file.arrayBuffer());
      if (buffer.byteLength !== file.size || buffer.byteLength > MAX_UPLOAD_BYTES) {
        return NextResponse.json({ ok: false, error: "Uploaded file is inconsistent or too large" }, { status: 413 });
      }
      writeFileSync(outPath, buffer, { mode: 0o600 });
      uploaded.push({ name: file.name, relative_path: relative, type: file.type || "application/octet-stream", size: file.size });
    }

    if (caseDoc?.id) {
      const { updateCase } = await import("@/lib/db");
      updateCase(caseDoc.id, { files: [...(caseDoc.files || []), ...uploaded] });
    }

    return NextResponse.json({ ok: true, files: uploaded });
  } catch (err) {
    console.error("[POST /api/upload]", err);
    return NextResponse.json({ ok: false, error: "Server error" }, { status: 500 });
  }
}
