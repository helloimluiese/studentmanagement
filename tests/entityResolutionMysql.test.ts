import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { and, eq } from "drizzle-orm";
import { barangayRegistry, schoolRegistry, studentsProcessed } from "../shared/schema";
import { getDb } from "../server/db";
import { closeMysqlPool } from "../server/dbMysql";
import { getResolutionDiagnostics } from "../server/gisResolution";
import { registerRoutes } from "../server/routes";
import { syncLagunaBarangayDirectory } from "../server/syncLagunaBarangayDirectory";
import { startImportSession, processBatch } from "../server/importPipeline";
import { getCairIndex } from "../server/cairCatalog";
import { hasCoordinates } from "../shared/schoolRegistry";

async function run() {
  const url = new URL(process.env.GIS_TEST_MYSQL_URL ?? "");
  assert.match(url.pathname, /^\/studentmapping_gis_test_[a-z0-9_]+$/i, "Use a migrated, isolated test database");
  process.env.MYSQL_URL = url.href;
  process.env.NODE_ENV = "test";
  const db = getDb();
  const [original] = await db.select().from(barangayRegistry).where(and(
    eq(barangayRegistry.municipality, "Biñan"), eq(barangayRegistry.barangayName, "San Antonio"),
  )).limit(1);
  await syncLagunaBarangayDirectory();
  const [official] = await db.select().from(barangayRegistry).where(and(
    eq(barangayRegistry.municipality, "Biñan"), eq(barangayRegistry.barangayName, "San Antonio"),
  )).limit(1);
  assert.ok(official?.psgc);
  if (original) assert.deepEqual([official.id, official.latitude, official.longitude], [original.id, original.latitude, original.longitude]);
  const baseline = await getResolutionDiagnostics(0);
  console.log("Isolated existing-data reprocessing", JSON.stringify({
    summary: baseline.summary, duplicates: baseline.duplicates, coverage: baseline.coverage,
    missingMasterCoordinates: baseline.missingMasterCoordinates, elapsedMs: baseline.elapsedMs,
  }));

  const runId = randomUUID().slice(0, 8);
  const [barangay] = await db.insert(barangayRegistry).values({
    province: "Laguna", municipality: "Fixture Municipality " + runId, barangayName: "Synthetic Bayview",
  });
  const [school] = await db.insert(schoolRegistry).values({
    schoolId: "fixture-" + runId, schoolName: "Synthetic Observatory " + runId, municipality: "Biñan",
    province: "Laguna", latitude: 14.32, longitude: 121.08,
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, {
      isAuthenticated: () => true,
      user: { id: 1, username: "fixture", role: req.headers["x-test-role"] ?? "admin" },
    });
    next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const request = async (url: string, method = "GET", data?: unknown, role = "admin") =>
    fetch(`http://127.0.0.1:${address.port}${url}`, {
      method, headers: { "Content-Type": "application/json", "x-test-role": role },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  try {
    const row = {
      studentNumber: "Fixture-" + runId, fullName: "Fixture",
      lastSchoolName: "Original imported school name", schoolId: "fixture-" + runId,
      iskolarNiKap: "Yes", barangay: "Harbourside Ward " + runId, municipality: "Fixture Municipality " + runId,
      province: "Laguna", course: "BSIT", address: "Harbourside Ward " + runId,
    };
    const sync = () => request("/api/students/sync", "POST", { records: [row], source: "fixture" });
    const responses = await Promise.all([sync(), sync()]);
    for (const response of responses) {
      assert.equal(response.status, 200);
      assert.equal((await response.json()).processed, 1);
    }
    const stored = await db.select().from(studentsProcessed).where(eq(studentsProcessed.studentNumber, row.studentNumber));
    assert.equal(stored.length, 1);
    assert.equal(stored[0].barangay, row.barangay);
    assert.equal(stored[0].municipality, row.municipality);
    assert.equal(stored[0].lastSchoolName, row.lastSchoolName);
    assert.equal(stored[0].schoolRegistryId, school.insertId);
    const [beforeReview] = (await request("/api/students/processed").then(response => response.json()))
      .filter((candidate: { id: number }) => candidate.id === stored[0].id);
    assert.equal(beforeReview.resolvedBarangayRegistryId, null);
    assert.equal(beforeReview.residenceAddress, null);
    assert.equal((await request("/api/admin/gis/resolution", "GET", undefined, "user")).status, 403);

    const confirmationPath = `/api/admin/gis/confirmations/${stored[0].id}`;
    const confirmation = { dimension: "barangay", pending: true };
    assert.equal((await request(confirmationPath, "PATCH", confirmation, "staff")).status, 403);
    assert.equal((await request(confirmationPath, "PATCH", confirmation)).status, 200);
    assert.equal((await request(confirmationPath, "PATCH", confirmation)).status, 200);
    const queuePath = `/api/admin/gis/resolution?dimension=barangay&view=records&search=${encodeURIComponent(row.studentNumber)}&issue=`;
    const pendingQueue = await request(queuePath + "confirmation").then(response => response.json());
    assert.equal(pendingQueue.groupCount, 1);
    assert.equal(pendingQueue.groups[0].awaitingConfirmation, true);
    assert.equal((await request(queuePath + "match").then(response => response.json())).groupCount, 0);
    assert.equal((await request(confirmationPath, "PATCH", { ...confirmation, pending: false })).status, 200);
    assert.equal((await request(queuePath + "match").then(response => response.json())).groupCount, 1);

    const alias = { aliasName: row.barangay, barangayRegistryId: barangay.insertId, evidence: "Synthetic fixture" };
    assert.equal((await request("/api/admin/gis/barangay-aliases", "POST", alias)).status, 200);
    const [canonicalConflict] = await db.insert(barangayRegistry).values({
      province: "Laguna", municipality: row.municipality, barangayName: "Second synthetic barangay",
    });
    assert.equal((await request("/api/admin/gis/barangay-aliases", "POST", { ...alias, barangayRegistryId: canonicalConflict.insertId })).status, 409);

    const [afterReview] = (await request("/api/students/processed").then(response => response.json()))
      .filter((candidate: { id: number }) => candidate.id === stored[0].id);
    assert.equal(afterReview.resolvedBarangayRegistryId, barangay.insertId);
    assert.equal(afterReview.resolvedSchoolRegistryId, school.insertId);
    const schoolMarkers = await request("/api/gis/map-data?programs=BSIT").then(response => response.json());
    assert.equal(schoolMarkers.find((marker: { schoolRegistryId: number }) => marker.schoolRegistryId === school.insertId).totalStudents, 1);
    const barangayMarkers = await request("/api/gis/barangay-map-data?programs=BSIT").then(response => response.json());
    const target = barangayMarkers.find((marker: { canonicalId: number }) => marker.canonicalId === barangay.insertId);
    assert.equal(target.totalStudents, 1);
    assert.equal(target.latitude, null);

    const returningScholar = {
      ...row, studentNumber: "Returnee-" + runId, studentType: "Returnee", barangayCode: official.psgc,
      barangay: official.barangayName, municipality: official.municipality, address: null,
    };
    const aliasSchoolName = "Observatory Alumni Association " + runId;
    const unresolvedSchool = {
      ...row, studentNumber: "Unresolved-" + runId, schoolId: null, lastSchoolName: aliasSchoolName, iskolarNiKap: null,
    };
    assert.equal((await request("/api/students/sync", "POST", { records: [returningScholar, unresolvedSchool] })).status, 200);
    const records = () => request("/api/students/processed").then(response => response.json());
    const returning = (await records()).find((item: { studentNumber: string }) => item.studentNumber === returningScholar.studentNumber);
    assert.equal(returning.resolvedSchoolRegistryId, null);
    assert.equal(returning.resolvedBarangayRegistryId, official.id);
    const unresolvedRecord = (await records()).find((item: { studentNumber: string }) => item.studentNumber === unresolvedSchool.studentNumber);
    assert.equal((await request(`/api/admin/gis/assignments/${unresolvedRecord.id}`, "PATCH", {
      dimension: "school", canonicalId: school.insertId, alias: { aliasName: aliasSchoolName, evidence: "Synthetic fixture" },
    })).status, 200);
    const newlyLinked = (await records()).find((item: { studentNumber: string }) => item.studentNumber === unresolvedSchool.studentNumber);
    assert.equal(newlyLinked.resolvedSchoolRegistryId, school.insertId);
    const repeatSpelling = { ...unresolvedSchool, studentNumber: "Alias-repeat-" + runId };
    assert.equal((await request("/api/students/sync", "POST", { records: [repeatSpelling] })).status, 200);
    const reusedAlias = (await records()).find((item: { studentNumber: string }) => item.studentNumber === repeatSpelling.studentNumber);
    assert.equal(reusedAlias.schoolRegistryId, school.insertId);
    assert.equal(reusedAlias.schoolResolutionMethod, "alias");
    assert.equal((await request(`/api/admin/gis/assignments/${stored[0].id}`, "PATCH", {
      dimension: "barangay", canonicalId: official.id,
    })).status, 200);
    assert.equal((await sync()).status, 200);
    const reassigned = (await records()).find((item: { id: number }) => item.id === stored[0].id);
    assert.equal(reassigned.resolvedBarangayRegistryId, official.id);

    const anonymous = [{
      fullName: "Synthetic anonymous import", previousSchool: "Synthetic Observatory " + runId,
      importSource: "Fixture-" + runId, scholarship: "Yes", barangay: row.barangay, municipality: row.municipality,
    }];
    startImportSession(1);
    await Promise.all([processBatch(anonymous, runId), processBatch(anonymous, runId)]);
    const afterRetry = await db.select().from(studentsProcessed).where(eq(studentsProcessed.importedSource, "Fixture-" + runId));
    assert.equal(afterRetry.length, 1);

    const diagnostics = await request("/api/admin/gis/resolution?limit=200").then(response => response.json());
    for (const dimension of [diagnostics.summary.school, diagnostics.summary.barangay]) {
      assert.equal(Object.values(dimension.outcomes).reduce((a: number, b) => a + Number(b), 0), dimension.eligible);
      assert.equal(dimension.pins + dimension.missingCoordinates, dimension.resolved);
    }
    assert.ok(diagnostics.summary.barangay.methods.alias >= 1);
    assert.ok(diagnostics.groups.some((group: { reason: string; recordIds: number[] }) =>
      group.reason === "resolved_entity_missing_coordinates" && group.recordIds.includes(afterRetry[0].id)));
    const pinCases = await request("/api/admin/gis/resolution?dimension=barangay&issue=pin&search=Synthetic%20Bayview")
      .then(response => response.json());
    assert.ok(pinCases.groups.length > 0);
    assert.ok(pinCases.groups.every((group: { place: { id: number } | null }) => group.place?.id === barangay.insertId));
    const matchCases = await request("/api/admin/gis/resolution?dimension=barangay&issue=match")
      .then(response => response.json());
    assert.ok(matchCases.groups.every((group: { place: unknown }) => group.place === null));

    await db.update(barangayRegistry).set({ latitude: 0, longitude: 0 }).where(eq(barangayRegistry.id, official.id));
    const barangayPin = await request(`/api/barangay-registry/${official.id}/geocode`, "POST");
    assert.equal(barangayPin.status, 200);
    assert.ok(hasCoordinates(await barangayPin.json()), "Invalid legacy coordinates are replaced from the local barangay directory");
    const [savedBarangay] = await db.select().from(barangayRegistry).where(eq(barangayRegistry.id, official.id));
    assert.ok(hasCoordinates(savedBarangay));

    const catalogSchool = Array.from(getCairIndex().byNormName.values()).find(entries => entries.length === 1 &&
      entries[0].p === "Laguna" && entries[0].m && hasCoordinates({ latitude: entries[0].lat, longitude: entries[0].lng }))?.[0];
    assert.ok(catalogSchool, "CAIR fixture has an unambiguous Laguna school");
    const [pinSchool] = await db.insert(schoolRegistry).values({
      schoolName: catalogSchool.n, municipality: catalogSchool.m, province: catalogSchool.p, isActive: true,
    });
    const schoolPinPath = `/api/schoolRegistry/${pinSchool.insertId}/geocode`;
    const schoolSuggestionPath = `/api/admin/gis/pin-suggestions/school/${pinSchool.insertId}`;
    assert.equal((await request(schoolPinPath, "POST", undefined, "staff")).status, 403);
    const preview = await request("/api/geocode/school", "POST", {
      name: catalogSchool.n, municipality: catalogSchool.m, province: catalogSchool.p,
    });
    assert.equal(preview.status, 200);
    assert.ok(hasCoordinates(await preview.json()), "School preview uses the local directory without a browser map");
    const suggestion = await request(schoolSuggestionPath, "POST");
    assert.equal(suggestion.status, 200);
    const { latitude, longitude } = await suggestion.json();
    const [beforeApply] = await db.select().from(schoolRegistry).where(eq(schoolRegistry.id, pinSchool.insertId));
    assert.equal(hasCoordinates(beforeApply), false, "Preview does not change the directory");
    const editedPin = { latitude: latitude + 0.0001, longitude };
    assert.equal((await request(schoolSuggestionPath, "PATCH", editedPin)).status, 200);
    assert.equal((await request(schoolSuggestionPath, "PATCH", editedPin)).status, 409);
    const schoolPin = await request(schoolPinPath, "POST");
    assert.equal(schoolPin.status, 200);
    assert.ok(hasCoordinates(await schoolPin.json()));
    const [savedSchool] = await db.select().from(schoolRegistry).where(eq(schoolRegistry.id, pinSchool.insertId));
    assert.ok(hasCoordinates(savedSchool));
    assert.equal((await request("/api/schoolRegistry/999999999/geocode", "POST")).status, 404);
    console.log("PASS: MySQL import concurrency, retry idempotence, raw preservation, registry pin preservation, RBAC, alias approval, canonical map filters and reconciliation");
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => closeMysqlPool());
