# OOREP Focused Security Audit — December 2026

**Date:** 2026-12-06
**Scope:** `oorep/`, `oorep-case-portal/`, portal persistence, and JavaScript dependencies
**Result:** 10 confirmed issue groups fixed and regression-tested

## Summary

This pass reviewed the current source rather than assuming the June audit remained accurate. It prioritized direct exposure or alteration of clinical data, authentication bypass, file access, payment integrity, denial of service, and vulnerable runtime dependencies.

No patient records or real credentials were used in the new tests. All fixtures use synthetic data.

## Ten fixes

### 1. Unauthenticated practitioner APIs — Critical

**Before:** Every `/api/practitioner/*` handler could read or mutate case histories, patient pseudonyms, practitioner profiles, settings, and quick links without a session.

**Fix:** Added one centralized `requireAdminApi()` guard to all 15 handlers across cases, case details, profile, settings, and quick links. Unauthenticated responses return 401 with `Cache-Control: no-store`. The dashboard layout now requires the same session and uses Next.js 15's async cookie API.

### 2. Mobile patient authentication failed open — Critical

**Before:** `OOREPApp._check_auth()` allowed patient routes whenever `api_token` was `None`, exposing timelines and consultation creation in a default or misconfigured deployment.

**Fix:** Missing server-side authentication configuration now returns 503 and no patient content. Missing or invalid supplied credentials return 401, with type checks and constant-time token comparison.

### 3. Patient portal tokens were forgeable and unmanaged — Critical

**Before:** Any string matching `pt_` plus hexadecimal characters was accepted without reference to a stored token or the requested case. Random generation alone did not establish authenticity, case binding, expiry, or revocation.

**Fix:** `PatientPortal` now stores only SHA-256 token hashes, binds each token to one case, applies a seven-day default TTL, expires tokens, supports explicit revocation, and rejects malformed or unrelated tokens. Storage is written atomically with mode 0600. Constant-time hash and case comparisons are used.

### 4. User-controlled case IDs reached filesystem paths — High

**Before:** Case, practitioner-case, and quick-link IDs were interpolated into JSON paths. Path separators and traversal sequences could escape the intended storage directory; payment confirmation exposed a case lookup before authentication.

**Fix:** IDs are restricted to 1–80 alphanumeric, underscore, or hyphen characters and resolved through `safeRecordPath()`. File cleanup paths are also confined to the upload root.

### 5. Dashboard uploads allowed anonymous writers — High

**Before:** Calling `/api/upload` without a case code created files under `practitioner-uploads` without any authentication. Public case codes provided only 32 bits of entropy for newly created cases.

**Fix:** Uploads without a case capability now require a valid admin session. New case codes use 128 random bits. Destination paths use server-loaded case data, UUID filenames, and confinement checks.

### 6. Uploads had no resource or file-type limits — High

**Before:** The route accepted arbitrary file counts, MIME types, and sizes, buffering each entire file in memory. Attackers could exhaust memory and disk.

**Fix:** Requests are capped at five files, 10 MiB per file, and 25 MiB total. Content-Length is checked before parsing when available, metadata is revalidated after form parsing, byte counts are checked after buffering, active content is rejected, and only documented case-document/audio extensions are accepted.

### 7. Payment confirmation was not bound to the case or charge — Critical

**Before:** Any successful Stripe payment intent ID could be combined with any case ID to mark that case paid. The route did not verify the stored intent ID, metadata, amount, or currency.

**Fix:** Confirmation now requires a succeeded intent whose ID matches the case record, whose metadata names the same case, and whose amount and currency equal the expected USD charge. Payment setup uses stored case metadata, and raw Stripe errors are no longer returned to clients.

### 8. Admin login had no brute-force throttling — High

**Before:** Attackers could make unlimited password attempts, repeatedly triggering the expensive PBKDF2 operation as a denial-of-service vector.

**Fix:** Added a bounded-memory sliding-window limiter: five attempts per source and 20 globally per 15 minutes, with `Retry-After` on 429 responses and reset after successful authentication. Login request bodies and password strings also have explicit size limits.

### 9. Sensitive local auth and case stores used unsafe defaults — High

**Before:** JSON databases and auth/session files inherited umask-based permissions, potentially exposing clinical records and bearer credentials to other local users. Password hashes were compared with a normal string equality check, and session files stored raw bearer tokens as keys.

**Fix:** Portal directories use 0700 and files 0600; existing case JSON and auth files are repaired at startup. Password verification uses `timingSafeEqual`. Sessions are stored as SHA-256 keys in a versioned store, with strict expiry/timestamp checks. Legacy plaintext session files are erased and require fresh login.

### 10. Vulnerable framework and transitive dependencies — High/Critical

**Before:** `npm audit` reported 18 vulnerable packages, including critical Next.js advisories and a vulnerable nested PostCSS 8.4.31.

**Fix:** Upgraded to Next.js 15.5.29, React/React DOM 19.3.1, and matching type/lint packages; refreshed transitive dependencies; and pinned PostCSS 8.5.34 directly and through an override. The final installed dependency audit reports zero vulnerabilities.

## Validation

Commands executed successfully:

- `/usr/bin/python3.10 -m compileall -q oorep tests`
- `/usr/bin/python3.10 -m pytest -q tests/test_security_regressions.py tests/test_mobile_api.py tests/test_security_manager.py` — **109 passed**
- `npx tsc --noEmit` — clean
- `npm run test:security` — **13 passed**
- `npx eslint src/lib src/app/api src/app/dashboard/layout.tsx` — clean
- `npm run build` — Next.js 15.5.29 production build passed, all 31 static pages generated
- `PORTAL_URL=http://127.0.0.1:3100 node --test tests/portal-smoke.test.js` — **2 passed**
- Live unauthenticated requests to practitioner cases, profile, settings, quick links, and uploads returned 401; `/dashboard` redirected to admin login
- `npm audit` — **0 vulnerabilities**
- `git diff --check` — clean

The temporary HTTP server was bound only to `127.0.0.1` and was stopped after verification. Standalone-server checks also passed, and the portal data/case directories were verified as mode 0700. Patient-token fixtures verify mode-0600 token storage. No admin credential files were present on this host, so no live credentials were altered by migration testing.

## Pre-existing failures and limitations

- A monolithic full-suite pytest process was killed by the host twice. Running separate processes per test file released memory and allowed broad regression coverage, but the largest suite timed out.
- The four existing bridge test files contain **29 unrelated routing failures** present before these changes: `test_analysis_bridge.py` (6), `test_family_grouping_bridge.py` (9), `test_master_score_bridge.py` (8), and `test_patient_bridge.py` (6).
- Full-tree lint passes with zero errors and three pre-existing hook warnings. The 34 JSX unescaped-text errors exposed by the new flat config were repaired at the exact reported source positions; changed security/API files also lint clean.
- The legacy portal smoke test expected 40 modules while the API and README document 105. It was updated to the current contract and passes against the live app.
- File permissions are access control, not encryption. The older at-rest encryption work remains a separate clinical deployment requirement.
- The new admin login limiter is process-local, appropriate for this local single-process portal. A multi-instance deployment needs a shared limiter and trusted client-IP handling.
- Legacy admin sessions are intentionally invalidated by the versioned, hashed session migration. Users must log in again after deploying this update.

## Next security work

Prioritize the remaining clinical-data encryption plan, review all non-admin public errors for information disclosure, add a shared rate-limit store if deploying multiple replicas, and establish repeatable full-suite execution in smaller CI shards.
