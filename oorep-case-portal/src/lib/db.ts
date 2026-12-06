import { readFileSync, existsSync, readdirSync } from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import { secureDirectory, secureExistingJsonFiles, writePrivateJson, writePrivateText } from "@/lib/privateFiles";
import { assertRecordId, assertUploadPath, safeRecordPath } from "@/lib/security";

const DATA_DIR = path.join(os.homedir(), ".hermes", "data", "oorep-case-portal");
secureDirectory(DATA_DIR);

const CASES_DIR = path.join(DATA_DIR, "cases");
secureDirectory(CASES_DIR);

const PRACTITIONER_CASES_DIR = path.join(DATA_DIR, "practitioner-cases");
secureDirectory(PRACTITIONER_CASES_DIR);

const PROFILE_PATH = path.join(DATA_DIR, "practitioner-profile.json");
const SETTINGS_PATH = path.join(DATA_DIR, "practitioner-settings.json");

const QUICKLINKS_DIR = path.join(DATA_DIR, "quicklinks");
secureDirectory(QUICKLINKS_DIR);

export const FILES_DIR = path.join(DATA_DIR, "files");
secureDirectory(FILES_DIR);

export const PDFS_DIR = path.join(DATA_DIR, "pdfs");
secureDirectory(PDFS_DIR);

for (const directory of [CASES_DIR, PRACTITIONER_CASES_DIR, QUICKLINKS_DIR]) {
  secureExistingJsonFiles(directory);
}

export type CaseStatus =
  | "pending_payment"
  | "paid"
  | "reviewing"
  | "draft_ready"
  | "approved"
  | "sent"
  | "refunded";

export interface CaseFile {
  name: string;
  relative_path: string;
  type: string;
  size: number;
}

export interface CaseDoc {
  id: string;
  stripe_payment_intent_id: string | null;
  stripe_customer_email: string | null;
  case_code: string;
  practitioner_email: string;
  practitioner_name: string;
  chief_concern: string;
  modalities: string;
  body: string;
  files: CaseFile[];
  status: CaseStatus;
  created_at: string;
  paid_at: string | null;
  reviewed_at: string | null;
  repertory_result: unknown | null;
  draft_pdf_path: string | null;
  final_pdf_path: string | null;
  sent_at: string | null;
}

/* ── Practitioner-local cases (no payment, no Stripe) ── */
export interface PractitionerCaseDoc {
  id: string;
  case_code: string;
  patient_pseudonym: string;
  chief_concern: string;
  modalities: string;
  body: string;
  files: CaseFile[];
  status: "draft" | "analyzed" | "archived";
  prescribed_remedy?: string | null;
  potency?: string | null;
  outcome?: string | null;
  follow_up_notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PractitionerProfileDoc {
  id: string;
  name: string;
  email: string;
  clinic?: string | null;
  license_number?: string | null;
  default_potency?: string | null;
  default_repertory_method?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PractitionerSettingsDoc {
  id: string;
  default_enabled_module_ids: string[];
  layout_density: "compact" | "comfortable" | "spacious";
  theme: "light" | "dark" | "system";
  auto_run_on_load: boolean;
  show_visualizations: boolean;
  updated_at: string;
}

export interface QuickLinkDoc {
  id: string;
  practitioner_id: string;
  label: string;
  url: string;
  category: "remedy" | "rubric" | "reference" | "custom";
  sort_order: number;
  created_at: string;
}

function casePath(id: string) {
  assertRecordId(id);
  return safeRecordPath(CASES_DIR, id);
}

export function createCase(
  doc: Omit<CaseDoc, "id" | "case_code" | "created_at">
): CaseDoc {
  const id = crypto.randomUUID();
  const caseCode = `OO-${crypto.randomBytes(16).toString("hex").toUpperCase()}`;
  const fullDoc: CaseDoc = {
    ...doc,
    id,
    case_code: caseCode,
    created_at: new Date().toISOString(),
  };
  writePrivateJson(casePath(id), fullDoc);
  return fullDoc;
}

export function getCaseById(id: string): CaseDoc | null {
  const p = casePath(id);
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, "utf8")) as CaseDoc;
}

export function getCaseByCode(code: string): CaseDoc | null {
  const files = listDir(CASES_DIR).filter((f) => f.endsWith(".json"));
  for (const f of files) {
    const p = path.join(CASES_DIR, f);
    const doc = JSON.parse(readFileSync(p, "utf8")) as CaseDoc;
    if (doc.case_code === code) return doc;
  }
  return null;
}

export function listCases(): CaseDoc[] {
  const files = listDir(CASES_DIR).filter((f) => f.endsWith(".json"));
  const docs = files.map(
    (f) => JSON.parse(readFileSync(path.join(CASES_DIR, f), "utf8")) as CaseDoc
  );
  return docs.sort(
    (a, b) =>
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export function listCasesFiltered(status?: CaseStatus): CaseDoc[] {
  const all = listCases();
  return status ? all.filter((d) => d.status === status) : all;
}

export function updateCase(
  id: string,
  patch: Partial<CaseDoc>
): CaseDoc | null {
  const doc = getCaseById(id);
  if (!doc) return null;
  const updated = { ...doc, ...patch };
  writePrivateJson(casePath(id), updated);
  return updated;
}

export function deleteCase(id: string): boolean {
  const p = casePath(id);
  if (!existsSync(p)) return false;
  try {
    const doc = getCaseById(id);
    if (doc) {
      for (const f of doc.files || []) {
        const fp = assertUploadPath(FILES_DIR, f.relative_path);
        if (existsSync(fp)) {
          import("fs").then(({ unlinkSync }) => unlinkSync(fp));
        }
      }
    }
  } catch {
    // ignore cleanup errors
  }
  writePrivateText(p, "");
  try {
    import("fs").then(({ rmSync }) => rmSync(p));
  } catch {
    // may fail on some environments
  }
  return true;
}

function listDir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/* ── Practitioner-local case helpers ── */

function pracCasePath(id: string) {
  assertRecordId(id);
  return safeRecordPath(PRACTITIONER_CASES_DIR, id);
}

export function createPractitionerCase(
  doc: Omit<PractitionerCaseDoc, "id" | "case_code" | "created_at" | "updated_at" | "files" | "status">
): PractitionerCaseDoc {
  const id = crypto.randomUUID();
  const caseCode = `PR-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const now = new Date().toISOString();
  const fullDoc: PractitionerCaseDoc = {
    ...doc,
    id,
    case_code: caseCode,
    files: [],
    status: "draft",
    created_at: now,
    updated_at: now,
  };
  writePrivateJson(pracCasePath(id), fullDoc);
  return fullDoc;
}

export function getPractitionerCaseById(id: string): PractitionerCaseDoc | null {
  const p = pracCasePath(id);
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, "utf8")) as PractitionerCaseDoc;
}

export function listPractitionerCases(): PractitionerCaseDoc[] {
  const files = listDir(PRACTITIONER_CASES_DIR).filter((f) => f.endsWith(".json"));
  const docs = files.map(
    (f) => JSON.parse(readFileSync(path.join(PRACTITIONER_CASES_DIR, f), "utf8")) as PractitionerCaseDoc
  );
  return docs.sort(
    (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
  );
}

export function updatePractitionerCase(
  id: string,
  patch: Partial<Omit<PractitionerCaseDoc, "id" | "case_code" | "created_at">>
): PractitionerCaseDoc | null {
  const doc = getPractitionerCaseById(id);
  if (!doc) return null;
  const updated: PractitionerCaseDoc = {
    ...doc,
    ...patch,
    updated_at: new Date().toISOString(),
  };
  writePrivateJson(pracCasePath(id), updated);
  return updated;
}

export function deletePractitionerCase(id: string): boolean {
  const p = pracCasePath(id);
  if (!existsSync(p)) return false;
  try {
    const doc = getPractitionerCaseById(id);
    if (doc) {
      for (const f of doc.files || []) {
        const fp = assertUploadPath(FILES_DIR, f.relative_path);
        if (existsSync(fp)) {
          try { require("fs").unlinkSync(fp); } catch { /* ignore */ }
        }
      }
    }
  } catch {
    // ignore cleanup errors
  }
  try {
    require("fs").unlinkSync(p);
  } catch {
    return false;
  }
  return true;
}

/* ── Practitioner Profile ── */

export function getPractitionerProfile(): PractitionerProfileDoc | null {
  if (!existsSync(PROFILE_PATH)) return null;
  return JSON.parse(readFileSync(PROFILE_PATH, "utf8")) as PractitionerProfileDoc;
}

export function savePractitionerProfile(
  doc: Omit<PractitionerProfileDoc, "id" | "created_at" | "updated_at">
): PractitionerProfileDoc {
  const now = new Date().toISOString();
  const existing = getPractitionerProfile();
  const fullDoc: PractitionerProfileDoc = {
    ...(existing || {}),
    ...doc,
    id: existing?.id || crypto.randomUUID(),
    created_at: existing?.created_at || now,
    updated_at: now,
  };
  writePrivateJson(PROFILE_PATH, fullDoc);
  return fullDoc;
}

/* ── Practitioner Settings ── */

export function getPractitionerSettings(): PractitionerSettingsDoc | null {
  if (!existsSync(SETTINGS_PATH)) return null;
  return JSON.parse(readFileSync(SETTINGS_PATH, "utf8")) as PractitionerSettingsDoc;
}

export function savePractitionerSettings(
  doc: Omit<PractitionerSettingsDoc, "id" | "updated_at">
): PractitionerSettingsDoc {
  const now = new Date().toISOString();
  const existing = getPractitionerSettings();
  const fullDoc: PractitionerSettingsDoc = {
    ...(existing || {}),
    ...doc,
    id: existing?.id || crypto.randomUUID(),
    updated_at: now,
  };
  writePrivateJson(SETTINGS_PATH, fullDoc);
  return fullDoc;
}

/* ── Quick Links ── */

function quickLinkPath(id: string) {
  assertRecordId(id);
  return safeRecordPath(QUICKLINKS_DIR, id);
}

export function listQuickLinks(): QuickLinkDoc[] {
  const files = listDir(QUICKLINKS_DIR).filter((f) => f.endsWith(".json"));
  const docs = files.map(
    (f) => JSON.parse(readFileSync(path.join(QUICKLINKS_DIR, f), "utf8")) as QuickLinkDoc
  );
  return docs.sort((a, b) => a.sort_order - b.sort_order || new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
}

export function createQuickLink(
  doc: Omit<QuickLinkDoc, "id" | "created_at">
): QuickLinkDoc {
  const id = crypto.randomUUID();
  const fullDoc: QuickLinkDoc = {
    ...doc,
    id,
    created_at: new Date().toISOString(),
  };
  writePrivateJson(quickLinkPath(id), fullDoc);
  return fullDoc;
}

export function updateQuickLink(
  id: string,
  patch: Partial<Omit<QuickLinkDoc, "id" | "created_at">>
): QuickLinkDoc | null {
  const p = quickLinkPath(id);
  if (!existsSync(p)) return null;
  const existing = JSON.parse(readFileSync(p, "utf8")) as QuickLinkDoc;
  const updated: QuickLinkDoc = { ...existing, ...patch };
  writePrivateJson(p, updated);
  return updated;
}

export function deleteQuickLink(id: string): boolean {
  const p = quickLinkPath(id);
  if (!existsSync(p)) return false;
  try {
    require("fs").unlinkSync(p);
  } catch {
    return false;
  }
  return true;
}
