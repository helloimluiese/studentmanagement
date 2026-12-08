import { getDb } from "./db";
import { SchoolMatchingEngine } from "./schoolMatcher";
import { isSchoolDirectoryEntry, loadSchoolMatcher } from "./geocodeLookup";
import { storage } from "./storage";
import {
  imports,
  mappingLogs,
  schoolAliases,
  schoolRegistry,
  studentsProcessed,
  studentsRaw,
  type SchoolRegistry,
} from "@shared/schema";
import {
  classifyAdmissionFromSchoolType,
  inferLastSchoolTypeFromName,
  isEligibleForGisMapping,
} from "@shared/gisClassification";
import { getSchoolStatus, hasCoordinates, normalizeSchoolName, type SchoolStatus } from "@shared/schoolRegistry";
import { reconcileStudents } from "@shared/studentIdentity";
import { isStudentActive } from "@shared/constants";
import { normalizeStudentProgramValue } from "@shared/programRecognition";
import { isBarangayScholar } from "@shared/scholarBarangayResolver";
import { buildCanonicalMapData, getResolutionDiagnostics, resolveProcessedStudents } from "./gisResolution";
import { writeProcessedStudent } from "./processedStudentWriter";
import { schoolAliasFields } from "./schoolAliasRegistry";
import { and, desc, eq, isNull, like, ne, inArray, or } from "drizzle-orm";
import { type InsertSchoolRegistry } from '@shared/schema';

export interface StudentSyncRecord {
  studentNumber: string;
  fullName: string;
  course?: string | null;
  strand?: string | null;
  lastSchoolName: string;
  schoolRegistryId?: number;
  schoolId?: string | null;
  schoolMunicipality?: string | null;
  schoolProvince?: string | null;
  region?: string | null;
  barangayCode?: string | null;
  lastSchoolType?: string | null;
  studentType?: string | null;
  municipality?: string | null;
  province?: string | null;
  yearLevel?: string | null;
  contactNumber?: string | null;
  schedule?: string | null;
  iskolarNiKap?: string | null;
  barangay?: string | null;
  address?: string | null;
  requirements?: string | null;
  enrollmentStatus?: string | null;
  enrollmentDate?: string | null;
  rawPayload?: Record<string, unknown>;
}

export interface StudentSyncResult {
  importId: number;
  processed: number;
  skipped: number;
  failed: number;
  needsReview: number;
  schoolsCreated: number;
  schoolsGeocoded: number;
}

export interface MappingQueueItem {
  kind: "school" | "student";
  id: number;
  title: string;
  subtitle: string;
  issues: string[];
  schoolRegistryId?: number;
}

export interface VerifyMappingInput {
  schoolRegistryId: number;
  isActive?: boolean;
  latitude?: number | null;
  longitude?: number | null;
  schoolName?: string;
  municipality?: string;
  createAlias?: string;
}

function normalizeEnrollmentStatus(value?: string | null) {
  const normalized = (value || "").trim().toLowerCase();
  if (normalized === "enrolled") return "Enrolled";
  if (normalized === "officially enrolled") return "Officially Enrolled";
  if (normalized === "oe") return "OE";
  if (normalized === "noe") return "NOE";
  if (normalized === "pull out" || normalized === "pullout" || normalized === "pull-out") return "PULL OUT";
  if (normalized === "pending") return "Pending";
  if (normalized === "dropped") return "Dropped";
  if (normalized === "transferred") return "Transferred";
  if (normalized === "graduated") return "Graduated";
  if (normalized === "archived") return "Archived";
  return "OE";
}

function normalizeImportedSource(source: string) {
  const normalized = source.trim().toLowerCase();
  if (normalized.includes("sheet")) return "Google Sheets";
  if (normalized.includes("upload") || normalized.includes("csv") || normalized.includes("excel")) return "Manual Upload";
  return "API";
}

function parseEnrollmentDate(value?: string | null) {
  if (!value) return new Date();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

export async function recomputeSchoolStudentCounts() {
  return getResolutionDiagnostics(0);
}

async function logMapping(
  action: string,
  message: string,
  opts?: { importId?: number; schoolRegistryId?: number; studentProcessedId?: number },
) {
  await getDb().insert(mappingLogs).values({
    action,
    notes: message,
    importId: opts?.importId ?? null,
    schoolRegistryId: opts?.schoolRegistryId ?? null,
    studentProcessedId: opts?.studentProcessedId ?? null,
  });
}

export async function syncStudents(
  records: StudentSyncRecord[],
  source = "api",
): Promise<StudentSyncResult> {
  const [importResult] = await getDb()
    .insert(imports)
    .values({ source, importedCount: 0, failedCount: 0 });
  const importRow = await getDb().select().from(imports).where(eq(imports.id, importResult.insertId)).limit(1).then(r => r[0]);

  let processed = 0;
  let skipped = 0;
  let failed = 0;
  let needsReview = 0;
  const schoolsCreated = 0;
  const schoolMatcher = await loadSchoolMatcher();

  for (const record of records) {
    try {
      const schoolEligible = isEligibleForGisMapping(record.studentType);
      if (!schoolEligible && !isBarangayScholar(record.iskolarNiKap)) {
        skipped += 1;
        continue;
      }

      const lastSchoolName = record.lastSchoolName || "";
      const municipality = record.municipality ?? null;
      const province = record.province ?? null;
      const enrollmentStatus = normalizeEnrollmentStatus(record.enrollmentStatus);
      const enrollmentDate = parseEnrollmentDate(record.enrollmentDate);
      const lastSchoolType =
        record.lastSchoolType?.trim() ||
        inferLastSchoolTypeFromName(lastSchoolName) ||
        null;

      const admissionType = classifyAdmissionFromSchoolType(lastSchoolType);

      const match = schoolEligible ? schoolMatcher.match(lastSchoolName, record) : null;
      const school = match?.school;
      const mappingStatus = school && hasCoordinates(school) ? "verified" : "needs_review";
      const studentNumber = record.studentNumber.trim();

      await getDb().transaction(async tx => {
        const [rawResult] = await tx.insert(studentsRaw).values({
          importId: importRow.id,
          studentNumber,
          fullName: record.fullName.trim(),
          course: record.course?.trim() || null,
          strand: record.strand?.trim() || null,
          lastSchoolName,
          lastSchoolType,
          studentType: record.studentType?.trim() || null,
          municipality,
          province,
          yearLevel: record.yearLevel?.trim() || null,
          contactNumber: record.contactNumber?.trim() || null,
          schedule: record.schedule?.trim() || null,
          iskolarNiKap: record.iskolarNiKap ?? null,
          barangay: record.barangay ?? null,
          requirements: record.requirements?.trim() || null,
          rawPayload: record.rawPayload ? JSON.stringify(record.rawPayload) : null,
        });
        await writeProcessedStudent(tx, {
          rawId: rawResult.insertId,
          studentNumber,
          fullName: record.fullName.trim(),
          course: normalizeStudentProgramValue(record.course),
          strand: record.strand?.trim() || null,
          admissionType,
          lastSchoolName,
          previousSchool: null,
          lastSchoolType,
          schoolRegistryId: school?.id ?? null,
          schoolResolutionMethod: schoolEligible ? match?.matchType ?? null : "ineligible",
          reportedSchoolId: record.schoolId ?? null,
          schoolMunicipality: record.schoolMunicipality ?? null,
          schoolProvince: record.schoolProvince ?? null,
          municipality,
          province,
          residenceAddress: record.address ?? null,
          residenceRegion: record.region ?? null,
          reportedBarangayCode: record.barangayCode ?? null,
          yearLevel: record.yearLevel?.trim() || null,
          contactNumber: record.contactNumber?.trim() || null,
          schedule: record.schedule?.trim() || null,
          iskolarNiKap: record.iskolarNiKap ?? null,
          barangay: record.barangay ?? null,
          requirements: record.requirements?.trim() || null,
          enrollmentStatus,
          enrollmentDate,
          importedSource: normalizeImportedSource(source),
          archivedAt: enrollmentStatus === "Archived" ? new Date() : null,
          mappingStatus,
          syncedAt: new Date(),
        });
      });

      processed += 1;
      if (schoolEligible && mappingStatus === "needs_review") needsReview += 1;
    } catch (err) {
      failed += 1;
      await logMapping(
        "sync_error",
        "Student input could not be written",
        { importId: importRow.id },
      );
    }
  }

  await getDb()
    .update(imports)
    .set({
      importedCount: processed,
      failedCount: failed,
      completedAt: new Date(),
      notes: `Skipped ${skipped} ineligible or incomplete rows`,
    })
    .where(eq(imports.id, importRow.id));

  await logMapping("import_complete", `Synced ${processed} students (${source})`, {
    importId: importRow.id,
  });

  return {
    importId: importRow.id,
    processed,
    skipped,
    failed,
    needsReview,
    schoolsCreated,
    schoolsGeocoded: schoolsCreated,
  };
}

export async function getProcessedStudents() {
  const rows = await getDb()
    .select()
    .from(studentsProcessed)
    .orderBy(desc(studentsProcessed.syncedAt));
  return resolveProcessedStudents(rows);
}

export async function updateProcessedStudent(
  id: number,
  updates: {
    studentNumber?: string;
    fullName?: string;
    course?: string | null;
    strand?: string | null;
    lastSchoolName?: string;
    lastSchoolType?: string | null;
    municipality?: string;
    province?: string;
    yearLevel?: string | null;
    contactNumber?: string | null;
    schedule?: string | null;
    iskolarNiKap?: string | null;
    requirements?: string | null;
    enrollmentStatus?: string;
    enrollmentDate?: string | null;
  },
) {
  const [existing] = await getDb()
    .select()
    .from(studentsProcessed)
    .where(eq(studentsProcessed.id, id))
    .limit(1);
  if (!existing) throw new Error("Student not found");

  const nextStatus = updates.enrollmentStatus ? normalizeEnrollmentStatus(updates.enrollmentStatus) : existing.enrollmentStatus;
  const updateValues: Partial<typeof studentsProcessed.$inferInsert> = {
    processedAt: new Date(),
  };
  if (updates.studentNumber) updateValues.studentNumber = updates.studentNumber.trim();
  if (updates.fullName) updateValues.fullName = updates.fullName.trim();
  if (updates.course !== undefined) updateValues.course = normalizeStudentProgramValue(updates.course);
  if (updates.strand !== undefined) updateValues.strand = updates.strand?.trim() || null;
  if (updates.lastSchoolName) updateValues.lastSchoolName = updates.lastSchoolName.trim();
  if (updates.lastSchoolType !== undefined) updateValues.lastSchoolType = updates.lastSchoolType?.trim() || null;
  if (updates.municipality) updateValues.municipality = updates.municipality.trim();
  if (updates.province) updateValues.province = updates.province.trim();
  if (updates.yearLevel !== undefined) updateValues.yearLevel = updates.yearLevel?.trim() || null;
  if (updates.contactNumber !== undefined) updateValues.contactNumber = updates.contactNumber?.trim() || null;
  if (updates.schedule !== undefined) updateValues.schedule = updates.schedule?.trim() || null;
  if (updates.iskolarNiKap !== undefined) updateValues.iskolarNiKap = updates.iskolarNiKap?.trim() || null;
  if (updates.requirements !== undefined) updateValues.requirements = updates.requirements?.trim() || null;
  if (updates.enrollmentStatus) {
    updateValues.enrollmentStatus = nextStatus;
    updateValues.archivedAt = nextStatus === "Archived" ? new Date() : null;
  }
  if (updates.enrollmentDate !== undefined) updateValues.enrollmentDate = parseEnrollmentDate(updates.enrollmentDate);

  await getDb()
    .update(studentsProcessed)
    .set(updateValues)
    .where(eq(studentsProcessed.id, id));
  const updated = await getDb().select().from(studentsProcessed).where(eq(studentsProcessed.id, id)).limit(1).then(r => r[0]);

  return updated;
}

export async function batchUpdateProcessedStudentStatus(ids: number[], status: string) {
  if (ids.length === 0) return { updatedCount: 0 };
  const nextStatus = normalizeEnrollmentStatus(status);
  await getDb()
    .update(studentsProcessed)
    .set({
      enrollmentStatus: nextStatus,
      archivedAt: nextStatus === "Archived" ? new Date() : null,
      processedAt: new Date(),
    })
    .where(inArray(studentsProcessed.id, ids));
  return { updatedCount: ids.length };
}

export async function getMappingQueue(): Promise<MappingQueueItem[]> {
  const items: MappingQueueItem[] = [];
  const allSchools = (await storage.listSchoolRegistry()).filter(isSchoolDirectoryEntry);
  const byNormalized = new Map<string, SchoolRegistry[]>();

  for (const school of allSchools) {
    const key = normalizeSchoolName(school.normalizedSchoolName || school.schoolName);
    byNormalized.set(key, [...(byNormalized.get(key) || []), school]);
  }

  for (const school of allSchools) {
    const issues: string[] = [];
    if (!hasCoordinates(school)) issues.push("Missing coordinates");
    if (!school.isActive) issues.push("Needs verification");
    const dupes = byNormalized.get(normalizeSchoolName(school.normalizedSchoolName || school.schoolName)) || [];
    if (dupes.length > 1) issues.push("Possible duplicate");

    if (issues.length > 0) {
      items.push({
        kind: "school",
        id: school.id,
        title: school.schoolName,
        subtitle: `${school.municipality} · ${school.schoolType}`,
        issues,
        schoolRegistryId: school.id,
      });
    }
  }

  const pendingStudents = await getDb()
    .select()
    .from(studentsProcessed)
    .where(
      or(
        eq(studentsProcessed.mappingStatus, "pending"),
        eq(studentsProcessed.mappingStatus, "needs_review"),
      ),
    )
    .orderBy(desc(studentsProcessed.syncedAt))
    .limit(100);

  for (const student of pendingStudents) {
    items.push({
      kind: "student",
      id: student.id,
      title: student.fullName,
      subtitle: `${student.studentNumber} · ${student.lastSchoolName}`,
      issues: [student.mappingStatus === "pending" ? "Pending school link" : "Needs review"],
      schoolRegistryId: student.schoolRegistryId ?? undefined,
    });
  }

  return items;
}

export async function searchSchools(query: string, limit = 25) {
  const q = query.trim();
  if (!q) return (await storage.listSchoolRegistry()).filter(isSchoolDirectoryEntry);

  // Try normalized exact/contains first to prefer strong matches
  const normalized = normalizeSchoolName(q);

  // Build patterns for ILIKE search
  const pattern = `%${q}%`;
  const normPattern = normalized ? `%${normalized}%` : pattern;

  // Query DB for a broad set of candidate matches (name, normalized, municipality, province, address)
  const rows = await getDb()
    .select()
    .from(schoolRegistry)
    .where(and(
      isNull(schoolRegistry.deletedAt),
      or(isNull(schoolRegistry.schoolType), ne(schoolRegistry.schoolType, "Barangay")),
      or(
        like(schoolRegistry.schoolName, pattern),
        like(schoolRegistry.normalizedSchoolName, normPattern),
        like(schoolRegistry.municipality, pattern),
        like(schoolRegistry.province, pattern),
        like(schoolRegistry.address, pattern),
      ),
    ))
    .limit(Math.max(limit, 50));

  // In-memory fuzzy ranking using SchoolMatchingEngine to promote better suggestions
  try {
    const all = (await storage.listSchoolRegistry()).filter(isSchoolDirectoryEntry);
    const engine = new SchoolMatchingEngine(all, []);
    const matchRes = engine.match(q);

    const results: typeof rows = [];

    // If engine found a high-confidence match, prefer it first
    if (matchRes.status === "matched" && matchRes.school) {
      results.push(matchRes.school);
    }

    // Merge DB rows preserving uniqueness and keep order
    const seen = new Set<number>(results.map(r => r.id));
    for (const r of rows) {
      if (!seen.has(r.id)) {
        results.push(r);
        seen.add(r.id);
      }
      if (results.length >= limit) break;
    }

    // If still short, add fuzzy suggestions from fuse (via engine suggestions)
    if (results.length < limit) {
      const fuzzy = engine.suggestions(q, limit * 2);
      for (const f of fuzzy) {
        if (!seen.has(f.id)) {
          results.push(f);
          seen.add(f.id);
        }
        if (results.length >= limit) break;
      }
    }

    return results.slice(0, limit);
  } catch (err) {
    // On any error, fall back to DB-only result limited
    return rows.slice(0, limit);
  }
}

export async function verifySchoolMapping(input: VerifyMappingInput) {
  const school = await storage.getSchoolRegistry(input.schoolRegistryId);
  if (!school) throw new Error("School not found");

  const updates: Partial<InsertSchoolRegistry> = {};
  if (input.schoolName?.trim()) updates.schoolName = input.schoolName.trim();
  if (input.municipality?.trim()) updates.municipality = input.municipality.trim();
  if (input.latitude != null && input.longitude != null) {
    updates.latitude = input.latitude;
    updates.longitude = input.longitude;
  }
  if (input.isActive != null) {
    updates.isActive = input.isActive;
  }

  const updated = await storage.updateSchoolRegistry(input.schoolRegistryId, updates);

  if (input.createAlias?.trim()) {
    const aliasNorm = normalizeSchoolName(input.createAlias);
    if (aliasNorm) {
      try {
        await getDb().insert(schoolAliases).values(schoolAliasFields(input.createAlias.trim(), updated, "School verification"));
      } catch {
        // alias already exists
      }
    }
  }

  await getDb()
    .update(studentsProcessed)
    .set({ mappingStatus: updated.isActive ? "verified" : "mapped" })
    .where(eq(studentsProcessed.schoolRegistryId, updated.id));

  await logMapping("verify", `Verified school ${updated.schoolName}`, { schoolRegistryId: updated.id });

  return updated;
}

export async function getImportLogs(limit = 50) {
  return getDb().select().from(imports).orderBy(desc(imports.startedAt)).limit(limit);
}

export async function getMappingLogs(limit = 100) {
  return getDb().select().from(mappingLogs).orderBy(desc(mappingLogs.createdAt)).limit(limit);
}

export async function getGisOverviewStats() {
  const processed = await getDb().select({ id: studentsProcessed.id, studentNumber: studentsProcessed.studentNumber, admissionType: studentsProcessed.admissionType, enrollmentStatus: studentsProcessed.enrollmentStatus }).from(studentsProcessed);
  const { rows } = reconcileStudents(processed);
  const activeProcessed = rows.filter(student => isStudentActive(student.enrollmentStatus));
  const freshmen = activeProcessed.filter((s) => s.admissionType === "Freshman").length;
  const transferees = activeProcessed.filter((s) => s.admissionType === "Transferee").length;
  const allSchools = await storage.listSchoolRegistry();

  return {
    totalStudentsSynced: activeProcessed.length,
    freshmenCount: freshmen,
    transfereeCount: transferees,
    verifiedSchools: allSchools.filter((s) => s.isActive && hasCoordinates(s)).length,
    unmappedSchools: allSchools.filter((s) => !hasCoordinates(s)).length,
  };
}

export async function getGisMapData(scholarships?: string[], programs?: string[]) {
  const markers = await buildCanonicalMapData("school", scholarships, programs);
  return markers.map(({ canonicalId, name, ...marker }) => ({
    ...marker, schoolRegistryId: canonicalId, schoolName: name,
  }));
}
