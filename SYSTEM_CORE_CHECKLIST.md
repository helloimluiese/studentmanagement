# Student Mapping & Enrollment core checklist

Use this checklist before a release, after a major import, or when a count changes unexpectedly. Record `Pass`, `Needs work`, or `Not run` for each affected check. Keep the release or commit, environment, date, dataset size, filters, reviewer, and evidence together. Use synthetic accounts and records for tests that write data.

## 1. Verify the core

| Area | Check | Pass criteria |
| --- | --- | --- |
| Build and startup | Run `npm run check`, `npm run test:all`, and `npm run build`. Refresh the app and check `/health` and `/ready`. | All commands pass. Both endpoints return `200`, `/ready` reports MySQL is up, and the browser loads the current build. |
| Authentication and Staff access | Sign in, sign out, and edit a disposable Staff account in **Settings → Accounts → Page access**. Try direct URLs for enabled and disabled pages. | The enabled pages work. Disabled pages leave the navigation, direct links redirect, and the relevant API denies the request. Head-only actions stay restricted. |
| Imports and student identity | Run the MySQL integration suite against a migrated, isolated `studentmapping_gis_test_*` database. Import the same fixture twice, including an overlapping retry. | One record per usable student ID. Retried anonymous rows are also deduplicated within the same batch. Raw fields and confirmed assignments survive re-import. |
| School and barangay matching | Run the GIS reconciliation report. Check exact names, spelling variants, verified aliases, conflicting locations, and same-name barangays. | The canonical record resolves when the evidence identifies one place. Conflicts stay reviewable. `Resolved + unresolved = eligible` and `pinned + resolved but missing coordinates = resolved`. |
| Location review and Geolocate | Check **Needs match**, **Locations without pins**, **Awaiting student**, and **Saved spellings**. Preview a known pin and apply an edited coordinate to a synthetic location with no pin. | A preview leaves the registry unchanged. Applying a pin updates the registry and map. A verified spelling is reused within its scope. Same-name candidates display their municipality, and a case can enter and leave the confirmation queue. |
| Map, dashboard, and reports | Use the same enrollment status, population, and program filters when comparing totals. Check Schools and Scholars separately. Recheck a representative barangay against the canonical API and map. | The data, markers, and report totals reconcile within each population. Scholars view counts active scholars. A resolved location with no coordinates retains its tally and has no marker. |
| Login, referral, tables, and forms | Open login and `/referral` directly on desktop and phone widths. Use disposable fixtures to verify public referral submission, student verification, table filters and pagination, and form save and validation. | Forms are usable by keyboard and scroll on small screens. Loading, empty, and error states are visible. A double click or retry produces a single submission. |

## 2. Track performance with the same dataset

```powershell
npx --no-install tsx scripts/report_entity_resolution.ts
npx --no-install tsx scripts/benchmark_entity_resolution.ts
```

For the MySQL integration suite, point `GIS_TEST_MYSQL_URL` at the isolated test database and run `npx --no-install tsx tests/entityResolutionMysql.test.ts`. The suite writes synthetic fixtures.

- [ ] Record row count, median and slowest response time, transfer size, and decoded size for dashboard summary, Location review, Map, and student search. Record the first load separately. Use the same dataset, filters, access level, and device for before-and-after comparisons.
- [ ] At a phone viewport, check the time to usable content and watch for delayed input or scrolling while the map and table load. Repeat once on a throttled connection. Record the network setting.
- [ ] For a database change, compare query plans and timings on a staging copy. For a cache change, verify that imports, alias changes, and pin edits appear on the next relevant read.
- [ ] For a schema change, record the migration, backup, and restore check on an isolated copy. Follow the [deployment guide](DEPLOYMENT.md).

## Local audit on 6 December 2026

- **Passed.** Local health and MySQL readiness, TypeScript, production build, automated suites, and read-only GIS reconciliation. In an isolated MySQL schema, sign-in and sign-out, Staff permission changes, student verification, and a public referral reaching admissions as Pending all passed. The database tests used 22 copied table definitions and synthetic rows.
- **Fixed during the audit.** Removed unreachable scholar-mode checks from the school-only map labels. TypeScript and the production build pass after the correction.
- **Browser smoke passed.** Desktop and mobile login and referral layouts, referral form scrolling, Workspace Map preference, Staff switches and disabled-page redirects, Saved spellings, and Location review and Geolocate dialogs. Authenticated browser workflows used fixtures.
- **GIS data snapshot.** The reconciliation report found 1,739 of 1,739 eligible school records resolved and 214 of 269 eligible barangay records resolved. All resolved records in this snapshot had pins. Langkiwa and De La Paz, Biñan had 31 and 13 active scholars respectively. Five records reported De La Paz without enough evidence to choose between Biñan and Luisiana.
- **Needs work.** The public referral API accepted an identical retry as another submission. The isolated test produced two Pending rows. Keep a submission identifier across retries so genuine additional referrals can still be submitted.
- **Still to verify.** Report export and filter parity, release-level load testing, and backup restore. Run these in staging before promoting changes that affect those flows.

### Performance baseline

Local loopback timings used current MySQL data with the real route handlers and a fixture Head session. The median uses five requests following the first request. JSON sizes are before compression. These figures measure the route handlers and data access locally.

| Request | First request | Median of repeat requests | JSON size |
| --- | ---: | ---: | ---: |
| Dashboard overview | 84 ms | 2 ms | 112 B |
| Location review summary | 178 ms | 92 ms | 643 B |
| Barangay review, first page | 147 ms | 91 ms | 14.9 kB |
| Map student data, 1,739 rows | 117 ms | 111 ms | 1.75 MB |
| Barangay map totals, 30 locations | 85 ms | 84 ms | 7.5 kB |

### Next work in order

1. **Make public referral retries safe.** Add per-submission deduplication and verify that replaying the same submission returns the existing referral. Submit a separate request to confirm legitimate referrals still reach admissions.
2. **Reduce the Map payload.** Evaluate server-side totals for the initial map and load detailed rows when the user opens a location. Compare decoded and transferred bytes against the baseline. Check that cluster counts, program and track filters, selected locations, and access rules all still agree.
3. **Review records with evidence.** Start with the 55 unresolved barangay records in the audit snapshot. Use source details or student confirmation for ambiguous entries. Check the two potential duplicate school registry groups before changing any IDs. Record the reason for each approved assignment, alias, or merge.
4. **Measure import-to-map time in staging.** Replay a representative import with concurrent readers. Use the same dataset for each run and record slow requests, query timings, and queue depth before changing indexes or adding a cache.
