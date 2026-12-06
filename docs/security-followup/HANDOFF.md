# OOREP Security Follow-up — Paused Handoff

**Paused:** 2026-12-06 (America/Los_Angeles)
**State:** Test-first regression specification written; **0 of 9 new regression tests implemented**
**Production baseline:** first security batch committed and pushed as `ceede9caee31b58cf374c5911036b7dc34e30cbc`
**Runtime state:** no live subagents, HTTP servers, builds, or pytest processes

## Goal

Complete the additional vulnerabilities identified by the delayed independent review without confusing them with the ten issue groups already fixed in commit `ceede9c`.

## What is complete and pushed

The first batch covers practitioner route authentication, fail-closed mobile authentication, hashed case-bound patient portal tokens, case-file path containment, upload authorization/resource limits, payment-to-case binding, admin-login throttling, local file permissions and hashed Next.js sessions, and vulnerable framework/PostCSS dependencies.

Verification from that batch: 109 focused Python tests, 13 portal security tests, two live smoke tests, zero-error full lint with three warnings, successful production build, live 401/redirect checks, zero npm audit findings, and a clean remote hash match.

## Paused work

`docs/security-followup/regression_spec.py` is the unfinished follow-up test specification. It was initially created as `tests/test_security_followup.py` and produced **9 expected RED results**. It was moved out of the normal pytest suite before pausing so that the main test collection does not inherit unfinished work.

No follow-up remediation code has been applied yet. The only changes after `ceede9c` are this handoff, the saved test specification, and the pause entry in `PROJECT_STATE.md`.

The red tests cover:

1. Scoped patient A/B credentials and cross-patient rejection in `oorep/mobile_api.py`
2. Rejection of a shared global `api_token` as patient object authorization
3. SHA-256-only session token persistence plus `hash_version=1` in `oorep/security_manager.py`
4. Invalidation of legacy plaintext Python session rows
5. Research-export path containment
6. CSV spreadsheet-formula neutralization
7. Custom-repertory ID path containment
8. Audio import-record ID containment and no out-of-tree mutation
9. Personality Markdown traversal rejection

Actual output before pausing: `9 failed in 0.77s`. These failures were captured **after writing the test but before implementation**; they are not a regression in the published baseline.

## Remediation map from the delayed review

Already mitigated by `ceede9c`, but verify again during follow-up:

- Prototype-property admin-session bypass: Next.js bearer tokens are now hashed before lookup and timestamps reject NaN/future/expired values. Add an explicit strict token format and `Object.hasOwn` regression guard.
- Anonymous PATCH-to-filesystem-delete chain: practitioner routes now require an admin session and cleanup paths use `assertUploadPath`. Add mutable-field allowlists to eliminate mass assignment.
- Next.js plaintext sessions: migrated to a versioned hashed store with owner-only files.

Still awaiting implementation:

- **Admin bootstrap takeover:** require a high-entropy `OOREP_ADMIN_SETUP_TOKEN` for first-user setup, compare it in constant time, document local provisioning, and never expose unauthenticated public setup.
- **Mobile object-level authorization:** add `patient_tokens` scoped by pseudonym. A shared `api_token` must not authorize arbitrary patient records. Keep fail-closed behavior.
- **Python bearer sessions at rest:** store hashes in the DB, migrate legacy rows by invalidating them, and preserve restart validation with hashed lookup.
- **Status overexposure:** `/api/status` currently returns the full `CaseDoc`. Return only status/code/date fields, add `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, and capability lookup throttling. Update `StatusPage.tsx` to stop displaying clinical notes and PDF-path-dependent state.
- **Payment state integrity:** retain the case/intent/amount/currency match already landed; permit idempotent repeat confirmation of the same paid intent, allow only `pending_payment -> paid`, and never regress reviewing/sent/refunded cases to paid.
- **Filesystem containment:** implement strict IDs, resolved-path containment, and symlink-safe behavior for research exports, custom repertories, voice import records, and personality Markdown reads.
- **CSV formula injection:** neutralize formula-leading cells including leading whitespace/control variants.

Important remaining risks not addressed by the paused specification:

- Plaintext PHI in SQLite, database backups, clinical JSON, uploads, PDFs, and deterministic database-field encryption salt. This needs a key-management and migration design, not a helper-only change.
- Grand rounds, vignettes, cohort timelines, and research exports may retain identifiers/raw notes despite an anonymized label. Use strict field projections and recursive PHI tests.
- Public first-user setup currently has no provisioning secret; do not defer this behind lower-priority work.
- Public reference routes can spawn Python processes without concurrency controls and may expose raw process errors. Sensitive case data passed in command arguments can appear in process listings/logs. Use stdin, generic errors, bounded worker queues, and preinstalled pinned dependencies.
- Audit approvals and hash chains lack keyed authenticity and authenticated practitioner signatures.
- Quick-link create/update still needs HTTP(S)-only URL validation, and practitioner PATCH bodies need a server-side mutable-field allowlist.
- Rate limiting added in the first batch is process-local; multi-instance deployment requires shared state and trusted client-IP handling.

## Exact resume step

1. Read `docs/security-followup/regression_spec.py` and current `oorep/mobile_api.py`.
2. Implement patient-scoped credentials and hashed Python session persistence first.
3. Run the saved specification explicitly:

```bash
cd /home/walker/projects/oorep-local-repertory
PYTHONPATH="/home/walker/projects/oorep-local-repertory/skills/oorep-hermes-bridge/scripts:/home/walker/projects/oorep-local-repertory" \
  /usr/bin/python3.10 -m pytest -q docs/security-followup/regression_spec.py
```

4. Add the portal bootstrap/status/payment tests before implementing those fixes.
5. Complete compile/static checks, targeted tests, live 401/403/setup/status checks, `npm audit`, production build, and intentional `git status` review before committing.
6. Only after all follow-up tests pass, move the specification back to `tests/test_security_followup.py` and include it in the normal suite.

## Existing baseline limitations

The first batch left 29 unrelated legacy bridge-routing failures in four files. Monolithic pytest runs are killed by host memory limits; per-file sharding worked for most modules but the large v39 suite exceeded the time budget. Full-tree lint passes with three pre-existing hook warnings. Do not attribute those baseline issues to this paused security follow-up.
