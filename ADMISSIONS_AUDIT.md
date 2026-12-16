# Admission records assessment • 16 December 2026

## Phase 1 scope

Reviewed the working tree, local MySQL 8.0.46 aggregates, fixture headers, four header rows in a candidate first-semester 2026–27 workbook and checked-in deployment configuration. No production login, production data inspection, spreadsheet edits, migration, account change or deployment. No student rows from Drive were needed. The candidate and its sharing policy remain unconfirmed.

The local roster has 1,753 archived records and zero unarchived records. Preserve all of them, 2,151 active school pins, 94 school aliases, school match history, 683 active coded barangays, verified aliases, 29 programs, departments and both admin accounts. No reset is needed to start with an empty active roster.

## Confirmed workflow requirements awaiting implementation

- Staff verify the student in the main system and select New Student, Transferee or Returnee. A returning Trimex student can retain an old student number or receive a new one. Keep staff classification independent of the number.
- Require the student number at encoding. Require an official receipt number for regular students and allow scholars to leave it blank. The Admission Head manages scholarship types. For Iskolar ni Kap, select the sponsoring barangay from the registry.
- Accept pasted addresses with staff-confirmed geographic suggestions and dependent selectors. Keep separate school, scholarship sponsor and residence map layers. City-only input must never imply a barangay.
- Allow a student save while a missing school awaits administrator approval. Link the approved registry entry to the pending records and refresh reporting.
- Show who is editing or previously assisted. Allow simultaneous editing with stale-version checks. Preserve original assistance, creator and change history.
- Allocate numbers centrally across staff in successful save order. Editing or retrying the same admission must preserve its number. Keep permanent identity separate from numbering and physical row position.
- Use adaptive background delivery without a forced deadline. Show pending work until Google confirms the write. Keep the original destination and actor on retries.

Still open are the spreadsheet organization per enrollment period, numbering reset boundaries and the exact duplicate rule for multiple applications.

## What can be reused and where it can fail

| Area | Evidence and impact | Proposed change |
| --- | --- | --- |
| Workspace | React, Vite and TanStack Query. Dashboard.tsx loads AdminPortalWorkspace, ApiSettingsCenter and MapWrapper. Existing Students view and administrative source settings already have navigation. | Extend Students with a keyboard-accessible editor and conflict review. Keep historical import separate from reporting. Show individual connection health in the profile. |
| Authentication | server/auth.ts uses Passport Local, scrypt, MySQL sessions, seven-day cookies, session regeneration and active-user checks. users requires a password and lacks Google subject and institutional email. Maps keys cannot provide sign-in. | Preserve account IDs. Add approved identity bindings, verified domain configuration and separate per-user Sheets grants. Test administrator recovery before switching authentication. |
| Permissions | shared/staffAccess.ts grants page access to every non-staff role. The processed endpoint restricts fields only for staff. Single edits require admin while batch status accepts staff. No departmental read boundary exists. | Enforce explicit capabilities and department scope in queries, detail, exports, analytics, caches and mutation handlers. Deny unknown roles. Never map legacy user accounts to unrestricted viewers. |
| Referral privacy | Review ownership checks and period and archive filters before integrating new admission fields. | Establish verified ownership before returning personal data. Preserve public submission independently. Restrict staff management and avoid multiplying admissions when joining referrals. Test cross-owner denial with synthetic accounts. |
| Records | shared/schemaMysql.ts separates referral students from students_processed. The latter links raw imports, schools and barangay overrides. server/processedStudentWriter.ts locks by student number and updates the latest match. shared/studentIdentity.ts also collapses matching numbers in reporting. A new batch ID changes the row hash on repeat import. | Keep processed IDs and links. Resolve record grain before changing uniqueness, referral lookup, reimport or aggregation. Never merge unidentified students on a placeholder. |
| Import | ApiSettingsCenter sends a URL and optional token. integrationService.ts parses exported data. Both review and live modes enqueue IMPORT_STUDENTS. processBatch writes processed rows immediately. apply-batch updates review metadata. | Treat current review mode as a write. Add isolated persisted preview, mapping validation, review and explicit commit. Do not run the current importer against the reporting destination. |
| Reliability | server/queue.ts stores jobs in memory. server/auditLogger.ts catches insert failures. Existing syncedAt is set on import. These cannot establish confirmed delivery or a complete change history. | Add a transactional outbox, append-only record events and a separate confirmed delivery timestamp. Route all editing, import, bulk, GIS override and archival paths through the same safeguards. |
| Geography | syncLagunaBarangayDirectory.ts supplements Laguna with Cabilang Baybay and Maduya. Local MySQL has two Carmona entries. shared/region4a.ts lists 14 names but does not supply verified identifiers for all of them. gisResolution.ts resolves barangays only for scholars. | Validate a versioned PSGC source before expansion. Resolve city independently of barangay, keep unknowns for review, retain the scholar filter for its own map, and separate residence, feeder school and referral geography. Never invent pins. |
| Counting | gisResolution.ts groups active students by canonical ID. programIntelligence.ts tracks student totals per school. Dashboard.tsx also counts trimmed municipality labels. getProcessedStudents fetches the entire roster before resolution. | Share period, status, department and authorization predicates. Count distinct school IDs separately from distinct admissions and people. Deduplicate overlapping selections by stable ID. Use scoped aggregates and indexed pagination for lists. |

## Header inspection

Read only row 1 of COLLEGE, SUMMER CLASS, SHORT COURSE and CROSS ENROLLEE. The two local CSV fixtures also differ. The workbook is a candidate for mapping, with no authorization inferred for sheet writes.

| Observed field | COLLEGE | SUMMER CLASS | SHORT COURSE | CROSS ENROLLEE |
| --- | --- | --- | --- | --- |
| Full name | C | B | C | B |
| Student number | H | G | H | F |
| Program candidate | I reads BSIE, needs review | H | I | G |
| Previous school | K | J | K | H |
| Assisted By | N | M | N | I |
| Date enrolled | Q | P | Q | L |

COLLEGE L and M are unnamed. The importer uses generated blank-header keys for barangay and strand, and its program lookup expects Program, Course or Degree. It omits Assisted By and Date Enrolled in this mapping. No permanent system ID or record version was evident in those headers. Do not infer required fields, assign blank columns, or write to accounting, formula or summary cells. Validate each approved tab by numeric ID, exact header snapshot, protected ranges and writable field allowlist. Pause on drift. Verify file-level sharing independently before distributing departmental reports.

## Proposed sequence and release gates

1. **Decide record identity.** Recommend one admission per student per academic year and period if simultaneous applications are excluded. One lifetime record obscures repeat enrollment. Separate applications require an application identifier and distinct headcounts. This decision controls the unique index, import reconciliation and dashboard denominator.
2. **Database and access.** Use additive MySQL migrations. Preserve legacy integer keys and add unique permanent IDs, period links, canonical geographic and program links, independent assisting, creating and modifying users, server timestamps and version. Keep historical unknowns null with provenance. Add scoped grants, idempotency keys with request fingerprints, immutable events and destination-versioned jobs. Atomically update by ID and expected version, returning a scoped conflict on zero affected rows. Save record, event and job together or roll back all three.
3. **Google and configuration.** Configure approved domains and registered callbacks, verify Google identity server-side and bind a stable subject only to an approved active account. Separate login from Sheets consent. Use encrypted backend grants tied to that subject. Verify least-privilege file access with Workspace policy in a private test file. Resolve current assignments centrally for active staff. Keep historical destinations immutable.
4. **Record workspace.** Confirm actual required columns before validation. Reuse registry IDs, alias matching, programs and geographic review. Default assistance to the operator on creation. Preserve assistance on edits. Keep unsaved input on conflict and show the latest permitted changes.
5. **Delivery.** Lease jobs per destination across processes, use the originating user's grant and check stored ID, version and expected cell values before writing. Re-read after uncertain results. Quarantine duplicates, missing identifiers and manual edits. Retry transient errors with limits and suspend revoked grants. Verify sorting, concurrent edits, uncertain responses and Google attribution on synthetic data before rollout.
6. **Reports and migration.** Invalidate authorized views on database commit. Test repeated imports, partial geography, inactive records, aliases, concurrent creates, stale edits, restarts and separate departmental scopes. Migrate confirmed previews only. Keep unknown historical staff unverified.
7. **Rollout.** railway.json uses /ready and script/prepare-gis-release.mjs, which checks a specific GIS migration plan. Review startup ensureGisSchema and directory sync alongside a separately versioned admissions release. Verify backup permissions, encrypted restricted storage and restore in isolation. Compare counts, foreign keys, archived state and aliases. Rehearse with synthetic data first. Gate new writes and workers until approval. On rollback stop workers and writes, retain pending jobs, revert compatible code and reconcile post-backup changes before any restore. Never reseed or clear historical data.

## Security and dependencies

Review read permissions before adding new private fields. Coordinate credential rotation with dependent connections. Keep secrets and tokens out of logs, frontend bundles and Git. Verify transport, session expiration, CSRF, redaction, least-privilege database grants, audit retention and institutional privacy review. No compliance claim. No official enrollment API dependency.

Outstanding dependencies include approved Workspace OAuth client and redirect URLs, allowed domains, staff roster and scopes, approved workbook and mapping, file permissions, geographic reference release and a private synthetic test destination. Live Railway configuration and sharing controls have not been verified.

## Verification and change log

Created this report and tests/admissionGeography.test.ts. Updated package.json to include it in test:all. Existing UI edits remain separate. No production source or database changes in this phase.

- npm run test:all passed all seven suites, including 58 existing resolution cases and new checks for five Carmona spellings, city-only input, contradictory province and an absent barangay in a limited directory.
- npm run check passed. Node printed deprecation and experimental warnings.
- Local read-only baseline was 2.32 ms median across 11 queries selecting ID, school ID and archive time ordered by sync time for 1,753 rows. This excludes full resolution, network and rendering. Measure end-to-end p50 and p95 with synthetic load before and after changes.
- Google identity, delivery, concurrency, access isolation, live deployment and full UI regression remain untested for the proposed system. No Phase 2 migration applied.
