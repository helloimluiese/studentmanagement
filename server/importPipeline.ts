import { getDb } from "./db";
import { writeProcessedStudent } from "./processedStudentWriter";
import { loadSchoolMatcher } from "./geocodeLookup";
import { hasCoordinates } from "@shared/schoolRegistry";
import { normalizeStudentProgramValue } from "@shared/programRecognition";
import { createHash } from "node:crypto";
import { enterpriseCache } from "./cache";

interface ImportProgress {
  total: number;
  processed: number;
  matched: number;
  unmatched: number;
  errors: number;
  percentage: number;
  isProcessing: boolean;
}

let currentProgress: ImportProgress = {
  total: 0,
  processed: 0,
  matched: 0,
  unmatched: 0,
  errors: 0,
  percentage: 0,
  isProcessing: false,
};

// Start a new import session
export function startImportSession(totalRecords: number) {
  currentProgress = {
    total: totalRecords,
    processed: 0,
    matched: 0,
    unmatched: 0,
    errors: 0,
    percentage: 0,
    isProcessing: true,
  };
}

export function getImportProgress(): ImportProgress {
  return currentProgress;
}

export async function processBatch(records: any[], batchId: string) {
  if (!currentProgress.total) startImportSession(records.length);

  const db = getDb();
  const matcher = await loadSchoolMatcher();

  for (const [rowIndex, record] of records.entries()) {
    try {
      const rawPrevSchool = String(record.previousSchool ?? "");
      const prevSchoolUpper = rawPrevSchool.toUpperCase();
      const strandUpper = String(record.strand ?? "").toUpperCase();
      const secondCourser = /2ND[- ]COURSER/.test(strandUpper);
      const returnee = strandUpper.includes("RETURNEE") || prevSchoolUpper.includes("RETURNEE") ||
        (prevSchoolUpper.includes("TRIMEX") && secondCourser);
      const admissionType = returnee ? "Returnee" : secondCourser || strandUpper.includes("TRANSFEREE") ? "Transferee" : "Freshman";
      const lookupName = returnee && (!rawPrevSchool.trim() || prevSchoolUpper.includes("RETURNEE"))
        ? "Trimex Colleges" : rawPrevSchool;
      const match = matcher.match(lookupName, record);
      const matchedSchool = match.school;
      const studentNumber = String(record.studentNumber ?? "").trim() || "N/A";
      const now = new Date();

      await db.transaction(tx => writeProcessedStudent(tx, {
        rawId: null,
        studentNumber,
        fullName: record.fullName || "Unknown",
        lastSchoolName: rawPrevSchool,
        previousSchool: rawPrevSchool || null,
        lastSchoolType: matchedSchool?.schoolType || null,
        strand: record.strand || null,
        admissionType,
        course: normalizeStudentProgramValue(record.program),
        iskolarNiKap: record.scholarship || null,
        municipality: record.municipality || null,
        province: record.province || null,
        barangay: record.barangay || null,
        residenceAddress: record.address || null,
        residenceRegion: record.region || null,
        reportedBarangayCode: record.barangayCode || null,
        schoolMunicipality: record.schoolMunicipality || null,
        schoolProvince: record.schoolProvince || null,
        reportedSchoolId: record.schoolId || null,
        schoolResolutionMethod: match.matchType ?? null,
        sourceRowKey: createHash("sha256").update(JSON.stringify([batchId, rowIndex])).digest("hex"),
        schedule: record.schedule || null,
        contactNumber: record.contactNumber || null,
        requirements: record.requirements || null,
        importedSource: record.importSource || "Google Sheets Auto-Sync",
        mappingStatus: matchedSchool && hasCoordinates(matchedSchool) ? "mapped" : "needs_review",
        schoolRegistryId: matchedSchool?.id || null,
        enrollmentStatus: record.enrollmentStatus || "Active",
        syncedAt: now,
      }));

      currentProgress.processed++;
      if (matchedSchool) currentProgress.matched++;
      else currentProgress.unmatched++;
      
    } catch (error) {
      const cause = error instanceof Error ? error.cause ?? error : null;
      const code = cause && typeof cause === "object" && "code" in cause && typeof cause.code === "string" &&
        /^[A-Z0-9_]+$/.test(cause.code) ? cause.code : error instanceof Error ? error.name : "unknown";
      console.error(JSON.stringify({ event: "import_row_failed", rowIndex, code }));
      currentProgress.processed++;
      currentProgress.errors++;
    }
  }

  currentProgress.percentage = currentProgress.total
    ? Math.min(100, Math.round((currentProgress.processed / currentProgress.total) * 100)) : 100;
  
  if (currentProgress.processed >= currentProgress.total) {
    currentProgress.isProcessing = false;
  }
  enterpriseCache.invalidate("gis:");
  enterpriseCache.invalidate("schools:");
}
