import path from "path";

export const MAX_UPLOAD_FILES = 5;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const ALLOWED_EXTENSIONS = new Set([
  ".pdf", ".txt", ".csv", ".jpg", ".jpeg", ".png", ".webp",
  ".wav", ".mp3", ".m4a", ".ogg", ".flac",
]);
const ACTIVE_MIME_TYPES = new Set([
  "text/html", "application/xhtml+xml", "image/svg+xml",
  "application/javascript", "text/javascript",
]);

export interface UploadDescriptor {
  name: string;
  size: number;
  type: string;
}

/** Validate cheap metadata before reading any uploaded file into memory. */
export function validateUploadSet(
  files: UploadDescriptor[],
  contentLength: number | null = null
): string | null {
  if (contentLength !== null && (!Number.isFinite(contentLength) || contentLength < 0)) {
    return "Invalid Content-Length";
  }
  if (contentLength !== null && contentLength > MAX_UPLOAD_BYTES) {
    return "Upload exceeds the total size limit";
  }
  if (!files.length) return "No files supplied";
  if (files.length > MAX_UPLOAD_FILES) return "Too many files";
  if (files.some((file) => !Number.isFinite(file.size) || file.size < 0 || file.size > MAX_FILE_BYTES)) {
    return "Individual file exceeds the size limit";
  }
  const totalSize = files.reduce((sum, file) => sum + file.size, 0);
  if (totalSize > MAX_UPLOAD_BYTES) return "Upload exceeds the total size limit";
  for (const file of files) {
    const extension = path.extname(file.name).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(extension) || ACTIVE_MIME_TYPES.has(file.type.toLowerCase())) {
      return "File type is not allowed";
    }
  }
  return null;
}

/** Resolve an upload destination and reject any escape from FILES_DIR. */
export function assertUploadPath(baseDirectory: string, relativePath: string): string {
  const base = path.resolve(baseDirectory);
  const destination = path.resolve(base, relativePath);
  if (destination !== base && !destination.startsWith(`${base}${path.sep}`)) {
    throw new Error("Invalid upload destination");
  }
  return destination;
}

export function assertRecordId(id: string): void {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) {
    throw new Error("Invalid record ID");
  }
}

/** Construct a JSON record path from a strict server-generated identifier. */
export function safeRecordPath(baseDirectory: string, id: string): string {
  assertRecordId(id);
  const base = path.resolve(baseDirectory);
  const destination = path.resolve(base, `${id}.json`);
  if (!destination.startsWith(`${base}${path.sep}`)) {
    throw new Error("Invalid record path");
  }
  return destination;
}

export interface PaymentIntentShape {
  id: string;
  status: string;
  amount: number;
  currency: string;
  metadata?: { case_id?: unknown };
}

export interface PaymentCaseShape {
  id: string;
  stripe_payment_intent_id: string | null;
}

/** Bind a successful Stripe charge to the exact case and expected USD price. */
export function isPaymentIntentForCase(
  intent: PaymentIntentShape,
  caseDoc: PaymentCaseShape,
  expectedAmount: number
): boolean {
  return (
    intent.status === "succeeded" &&
    intent.id === caseDoc.stripe_payment_intent_id &&
    intent.metadata?.case_id === caseDoc.id &&
    intent.amount === expectedAmount &&
    intent.currency.toLowerCase() === "usd"
  );
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

/** Process-local sliding-window limiter with a hard cap on tracked keys. */
export class SlidingWindowRateLimiter {
  private attempts = new Map<string, number[]>();

  constructor(
    private readonly maxAttempts: number,
    private readonly windowMs: number,
    private readonly maxKeys = 1000
  ) {
    if (maxAttempts < 1 || windowMs < 1 || maxKeys < 1) {
      throw new Error("Invalid rate limiter configuration");
    }
  }

  get size(): number {
    return this.attempts.size;
  }

  consume(key: string, now = Date.now()): RateLimitResult {
    const recent = (this.attempts.get(key) || []).filter(
      (timestamp) => now - timestamp < this.windowMs
    );
    if (recent.length >= this.maxAttempts) {
      this.attempts.set(key, recent);
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((this.windowMs - (now - recent[0])) / 1000)
        ),
      };
    }
    recent.push(now);
    this.attempts.delete(key);
    this.attempts.set(key, recent);
    while (this.attempts.size > this.maxKeys) {
      const oldestKey = this.attempts.keys().next().value;
      if (oldestKey === undefined) break;
      this.attempts.delete(oldestKey);
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }
}

const perSourceLimiter = new SlidingWindowRateLimiter(5, 15 * 60 * 1000, 1000);
// A global guard still applies if a direct client can spoof forwarding headers.
const globalLoginLimiter = new SlidingWindowRateLimiter(20, 15 * 60 * 1000, 1);

function loginSource(request: Request): string {
  return (request.headers.get("x-forwarded-for") || "direct")
    .split(",")[0]
    .trim()
    .slice(0, 80) || "direct";
}

export function consumeAdminLoginAttempt(request: Request): RateLimitResult {
  const source = loginSource(request);
  const perSource = perSourceLimiter.consume(source);
  const global = globalLoginLimiter.consume("global");
  return {
    allowed: perSource.allowed && global.allowed,
    retryAfterSeconds: Math.max(perSource.retryAfterSeconds, global.retryAfterSeconds),
  };
}

export function resetAdminLoginAttempts(request: Request): void {
  perSourceLimiter.reset(loginSource(request));
  globalLoginLimiter.reset("global");
}
