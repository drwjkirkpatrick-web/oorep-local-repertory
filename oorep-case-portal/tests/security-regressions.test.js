const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const ROOT = path.resolve(__dirname, "..");
const SECURITY_URL = pathToFileURL(path.join(ROOT, "src/lib/security.ts")).href;

async function security() {
  return import(SECURITY_URL);
}

test("practitioner APIs require an admin session", () => {
  const routes = [
    "src/app/api/practitioner/cases/route.ts",
    "src/app/api/practitioner/cases/[id]/route.ts",
    "src/app/api/practitioner/profile/route.ts",
    "src/app/api/practitioner/settings/route.ts",
    "src/app/api/practitioner/quicklinks/route.ts",
    "src/app/api/practitioner/quicklinks/[id]/route.ts",
  ];
  for (const route of routes) {
    const source = fs.readFileSync(path.join(ROOT, route), "utf8");
    assert.match(source, /import\s*\{\s*requireAdminApi\s*\}/, route);
    assert.match(source, /const denied = await requireAdminApi\(\);\s*if \(denied\) return denied;/, route);
  }
});

test("case records reject traversal IDs and use private files", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/lib/db.ts"), "utf8");
  const privateFiles = fs.readFileSync(path.join(ROOT, "src/lib/privateFiles.ts"), "utf8");
  assert.match(source, /assertRecordId\(id\)/);
  assert.match(source, /secureExistingJsonFiles/);
  assert.match(source, /writePrivateText/);
  assert.match(privateFiles, /mode:\s*0o700/);
  assert.match(privateFiles, /mode:\s*0o600/);
});

test("admin credentials use constant-time comparison and private storage", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/lib/adminAuth.ts"), "utf8");
  assert.match(source, /crypto\.timingSafeEqual/);
  assert.match(source, /writePrivateJson/);
});

test("uploads require a case capability or an admin session", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/app/api/upload/route.ts"), "utf8");
  assert.match(source, /requireAdminApi/);
  assert.match(source, /validateUploadSet/);
  assert.match(source, /assertUploadPath/);
});

test("payment confirmation checks case, amount, currency, and intent ID", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/app/api/payment/confirm/route.ts"), "utf8");
  assert.match(source, /isPaymentIntentForCase/);
  assert.match(source, /PRICE_CENTS/);
  assert.doesNotMatch(source, /error:\s*err\?\.message/);
});

test("admin login enforces a rate limit", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/app/api/admin/auth/route.ts"), "utf8");
  assert.match(source, /consumeAdminLoginAttempt/);
  assert.match(source, /Retry-After/);
  assert.match(source, /resetAdminLoginAttempts/);
});

test("framework and CSS dependencies stay on patched versions", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.dependencies.next, "15.5.29");
  assert.equal(pkg.dependencies.postcss, "8.5.34");
  assert.equal(pkg.overrides.postcss, "8.5.34");
});

test("admin login helper blocks a brute-force source and resets", async () => {
  const { consumeAdminLoginAttempt, resetAdminLoginAttempts } = await security();
  const request = new Request("https://portal.example/api/admin/auth", {
    headers: { "x-forwarded-for": "203.0.113.44" },
  });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal(consumeAdminLoginAttempt(request).allowed, true);
  }
  const blocked = consumeAdminLoginAttempt(request);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds > 0);
  resetAdminLoginAttempts(request);
  assert.equal(consumeAdminLoginAttempt(request).allowed, true);
});

test("SlidingWindowRateLimiter limits attempts and expires old entries", async () => {
  const { SlidingWindowRateLimiter } = await security();
  const limiter = new SlidingWindowRateLimiter(2, 60_000, 100);
  assert.equal(limiter.consume("a", 1_000).allowed, true);
  assert.equal(limiter.consume("a", 2_000).allowed, true);
  const blocked = limiter.consume("a", 3_000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 58);
  assert.equal(limiter.consume("b", 3_000).allowed, true);
  assert.equal(limiter.consume("a", 62_000).allowed, true);
});

test("SlidingWindowRateLimiter bounds its key memory", async () => {
  const { SlidingWindowRateLimiter } = await security();
  const limiter = new SlidingWindowRateLimiter(1, 60_000, 2);
  limiter.consume("a", 1);
  limiter.consume("b", 2);
  limiter.consume("c", 3);
  assert.equal(limiter.size, 2);
});

test("validateUploadSet rejects oversized, excessive, and active uploads", async () => {
  const { MAX_UPLOAD_BYTES, MAX_UPLOAD_FILES, validateUploadSet } = await security();
  const ok = [{ name: "notes.pdf", size: 100, type: "application/pdf" }];
  assert.equal(validateUploadSet(ok, 100), null);
  assert.equal(validateUploadSet([], 0), "No files supplied");
  assert.equal(validateUploadSet(ok, MAX_UPLOAD_BYTES + 1), "Upload exceeds the total size limit");
  assert.equal(
    validateUploadSet(Array.from({ length: MAX_UPLOAD_FILES + 1 }, (_, i) => ({ name: `${i}.txt`, size: 1, type: "text/plain" })), MAX_UPLOAD_FILES + 1),
    "Too many files"
  );
  assert.equal(validateUploadSet([{ name: "huge.pdf", size: 11 * 1024 * 1024, type: "application/pdf" }], 11 * 1024 * 1024), "Individual file exceeds the size limit");
  assert.equal(validateUploadSet([{ name: "attack.html", size: 10, type: "text/html" }], 10), "File type is not allowed");
});

test("payment intents must match the case and expected charge", async () => {
  const { isPaymentIntentForCase } = await security();
  const expected = { id: "case-a", stripe_payment_intent_id: "pi_expected" };
  const intent = {
    id: "pi_expected",
    status: "succeeded",
    amount: 4900,
    currency: "usd",
    metadata: { case_id: "case-a" },
  };
  assert.equal(isPaymentIntentForCase(intent, expected, 4900), true);
  assert.equal(isPaymentIntentForCase({ ...intent, id: "pi_other" }, expected, 4900), false);
  assert.equal(isPaymentIntentForCase({ ...intent, metadata: { case_id: "case-b" } }, expected, 4900), false);
  assert.equal(isPaymentIntentForCase({ ...intent, amount: 1 }, expected, 4900), false);
  assert.equal(isPaymentIntentForCase({ ...intent, currency: "cad" }, expected, 4900), false);
  assert.equal(isPaymentIntentForCase({ ...intent, status: "processing" }, expected, 4900), false);
});

test("safeRecordPath stays inside its data directory", async () => {
  const { safeRecordPath } = await security();
  const base = path.join(ROOT, "tmp-test-records");
  assert.equal(safeRecordPath(base, "550e8400-e29b-41d4-a716-446655440000"), path.join(base, "550e8400-e29b-41d4-a716-446655440000.json"));
  for (const bad of ["../secret", "a/b", "", ".", "a\\b", "x".repeat(81)]) {
    assert.throws(() => safeRecordPath(base, bad), /Invalid record ID/);
  }
});
