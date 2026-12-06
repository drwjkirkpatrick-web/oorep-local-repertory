import { cookies } from "next/headers";
import crypto from "crypto";
import { readFileSync, existsSync } from "fs";
import * as path from "path";
import * as os from "os";
import { secureDirectory, secureExistingFile, writePrivateJson, writePrivateText } from "@/lib/privateFiles";

const ADMIN_DIR = path.join(os.homedir(), ".hermes", "data", "oorep-case-portal");
secureDirectory(ADMIN_DIR);
const PASS_HASH_FILE = path.join(ADMIN_DIR, ".admin_pass_hash");
const SESSION_FILE = path.join(ADMIN_DIR, ".admin_sessions.json");
secureExistingFile(PASS_HASH_FILE);
secureExistingFile(SESSION_FILE);
const SESSION_TIMEOUT_MS = 8 * 60 * 60 * 1000;

interface StoredSession { createdAt: string }

function sessionKey(token: string): string {
  // Persist a hash, not the bearer token that grants administrator access.
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

function loadSessions(): Record<string, StoredSession> {
  if (!existsSync(SESSION_FILE)) return {};
  try {
    const parsed = JSON.parse(readFileSync(SESSION_FILE, "utf8"));
    const valid = parsed?.version === 2 && parsed.sessions && typeof parsed.sessions === "object" && !Array.isArray(parsed.sessions);
    if (!valid) {
      // Legacy files contained raw bearer-token keys. Invalidate and erase them.
      writePrivateJson(SESSION_FILE, { version: 2, sessions: {} });
      return {};
    }
    return parsed.sessions as Record<string, StoredSession>;
  } catch {
    return {};
  }
}

function saveSessions(sessions: Record<string, StoredSession>) {
  writePrivateJson(SESSION_FILE, { version: 2, sessions });
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 32, "sha512").toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
  try {
    const [salt, hash] = stored.split(":");
    if (!salt || !/^[0-9a-f]{64}$/.test(hash)) return false;
    const expected = Buffer.from(hash, "hex");
    const actual = crypto.pbkdf2Sync(password, salt, 100000, 32, "sha512");
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function isAdminPasswordSet(): boolean {
  return existsSync(PASS_HASH_FILE);
}

export function setAdminPassword(password: string) {
  writePrivateText(PASS_HASH_FILE, hashPassword(password));
  saveSessions({});
}

export function validateAdminPassword(password: string): boolean {
  if (!existsSync(PASS_HASH_FILE)) return false;
  let stored = readFileSync(PASS_HASH_FILE, "utf8").trim();
  // Older versions stored the plain salt:hash string rather than JSON text.
  if (stored.startsWith('"') && stored.endsWith('"')) {
    try { stored = JSON.parse(stored); } catch { return false; }
  }
  return verifyPassword(password, stored);
}

export function createAdminSession(): string {
  const token = crypto.randomBytes(32).toString("hex");
  const sessions = loadSessions();
  const now = Date.now();
  // Opportunistically remove expired records before writing the new session.
  for (const [key, session] of Object.entries(sessions)) {
    const createdAt = new Date(session.createdAt).getTime();
    if (!Number.isFinite(createdAt) || now < createdAt || now - createdAt > SESSION_TIMEOUT_MS) {
      delete sessions[key];
    }
  }
  sessions[sessionKey(token)] = { createdAt: new Date().toISOString() };
  saveSessions(sessions);
  return token;
}

export function destroyAdminSession(token: string) {
  const sessions = loadSessions();
  delete sessions[sessionKey(token)];
  saveSessions(sessions);
}

interface AuthSuccess { ok: true; token: string }
interface AuthFailure { ok: false; status: number; message: string }

export async function requireAdminSession(): Promise<AuthSuccess | AuthFailure> {
  const store = await cookies();
  const token = store.get("admin_session")?.value;
  if (!token) return { ok: false, status: 401, message: "Admin login required" };
  const sessions = loadSessions();
  const key = sessionKey(token);
  const session = sessions[key];
  if (!session) return { ok: false, status: 401, message: "Session expired" };

  const createdAt = new Date(session.createdAt).getTime();
  const age = Date.now() - createdAt;
  if (!Number.isFinite(createdAt) || age < 0 || age > SESSION_TIMEOUT_MS) {
    delete sessions[key];
    saveSessions(sessions);
    return { ok: false, status: 401, message: "Session expired" };
  }

  return { ok: true, token };
}

export async function getAdminToken(): Promise<string | null> {
  const store = await cookies();
  return store.get("admin_session")?.value || null;
}
