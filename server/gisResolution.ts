import { and, eq, isNull, ne, or } from "drizzle-orm";
import { barangayAliases, barangayRegistry, gisStudentConfirmations, schoolRegistry, studentsProcessed, type StudentProcessed } from "@shared/schema";
import { cleanBarangayText, createBarangayResolver, isBarangayScholar } from "@shared/scholarBarangayResolver";
import { reconcileStudents } from "@shared/studentIdentity";
import { isStudentActive } from "@shared/constants";
import { hasCoordinates, normalizeMunicipality, normalizeSchoolName } from "@shared/schoolRegistry";
import { normalizeGeography } from "@shared/entityResolution";
import { normalizeBarangayName } from "@shared/scholarBarangayResolver";
import { normalizeStudentProgramValue } from "@shared/programRecognition";
import { getDb } from "./db";
import { SchoolMatchingEngine, type MatchResult } from "./schoolMatcher";
import { isSchoolDirectoryEntry } from "./geocodeLookup";
import { loadVerifiedSchoolAliases } from "./schoolAliasRegistry";

const geographyFields = {
  id: studentsProcessed.id,
  fullName: studentsProcessed.fullName,
  studentNumber: studentsProcessed.studentNumber,
  schoolRegistryId: studentsProcessed.schoolRegistryId,
  schoolMunicipality: studentsProcessed.schoolMunicipality,
  schoolProvince: studentsProcessed.schoolProvince,
  schoolId: studentsProcessed.reportedSchoolId,
  schoolResolutionMethod: studentsProcessed.schoolResolutionMethod,
  lastSchoolName: studentsProcessed.lastSchoolName,
  previousSchool: studentsProcessed.previousSchool,
  address: studentsProcessed.residenceAddress,
  municipality: studentsProcessed.municipality,
  province: studentsProcessed.province,
  barangay: studentsProcessed.barangay,
  barangayCode: studentsProcessed.reportedBarangayCode,
  region: studentsProcessed.residenceRegion,
  barangayOverrideId: studentsProcessed.barangayOverrideId,
  iskolarNiKap: studentsProcessed.iskolarNiKap,
  course: studentsProcessed.course,
  enrollmentStatus: studentsProcessed.enrollmentStatus,
};

async function loadDirectories() {
  const db = getDb();
  const [schools, aliases, barangays, verifiedAliases] = await Promise.all([
    db.select().from(schoolRegistry).where(and(
      eq(schoolRegistry.isActive, true), isNull(schoolRegistry.deletedAt),
      or(isNull(schoolRegistry.schoolType), ne(schoolRegistry.schoolType, "Barangay")),
    )),
    loadVerifiedSchoolAliases(),
    db.select().from(barangayRegistry).where(eq(barangayRegistry.isActive, true)),
    db.select().from(barangayAliases).where(eq(barangayAliases.verificationStatus, "verified")),
  ]);
  return { schools: schools.filter(isSchoolDirectoryEntry), aliases, barangays, verifiedAliases };
}

type Directories = Awaited<ReturnType<typeof loadDirectories>>;
type GeographyInput = Awaited<ReturnType<typeof loadGeography>>[number];

async function loadGeography() {
  return getDb().select(geographyFields).from(studentsProcessed);
}

export function resolveGisRows<T extends GeographyInput>(input: readonly T[], directories: Directories) {
  const { rows, duplicates } = reconcileStudents(input);
  const schoolsById = new Map(directories.schools.map(school => [school.id, school]));
  let matcher: SchoolMatchingEngine | undefined;
  const resolveBarangay = createBarangayResolver(directories.barangays, directories.verifiedAliases);
  return {
    duplicates,
    rows: rows.map(row => {
      const linked = row.schoolRegistryId != null ? schoolsById.get(row.schoolRegistryId) : undefined;
      const method = row.schoolResolutionMethod as MatchResult["matchType"] ?? "identifier";
      const school: MatchResult | null = row.schoolResolutionMethod === "ineligible" ? null : linked
        ? { school: linked, status: "matched", resolutionStatus: method === "fuzzy" || method === "acronym" ? "high_confidence" : "confirmed", matchType: method, reason: "existing_canonical_assignment" }
        : (matcher ??= new SchoolMatchingEngine(directories.schools, directories.aliases)).match(row.previousSchool || row.lastSchoolName, {
          schoolMunicipality: row.schoolMunicipality, schoolProvince: row.schoolProvince, schoolId: row.schoolId,
        });
      const barangay = isBarangayScholar(row.iskolarNiKap) ? resolveBarangay(row, row.barangayOverrideId) : null;
      return { row, school, barangay };
    }),
  };
}

export async function getResolvedGisData() {
  const [rows, directories] = await Promise.all([loadGeography(), loadDirectories()]);
  return { ...resolveGisRows(rows, directories), directories };
}

export async function getResolutionRecord(id: number) {
  const [row] = await getDb().select(geographyFields).from(studentsProcessed).where(eq(studentsProcessed.id, id)).limit(1);
  if (!row) return null;
  const [result] = resolveGisRows([row], await loadDirectories()).rows;
  return {
    id,
    original: {
      school: row.previousSchool || row.lastSchoolName, schoolId: row.schoolId,
      schoolMunicipality: row.schoolMunicipality, schoolProvince: row.schoolProvince,
      barangay: row.barangay, barangayCode: row.barangayCode, municipality: row.municipality,
      province: row.province, region: row.region, address: row.address,
    },
    school: result.school,
    barangay: result.barangay,
  };
}

export async function buildCanonicalMapData(dimension: "school" | "barangay", scholarships?: string[], programs?: string[]) {
  const { rows } = await getResolvedGisData();
  const selectedPrograms = new Set(programs?.map(program => normalizeStudentProgramValue(program) || program.trim()));
  const totals = new Map<number, {
    canonicalId: number; name: string; municipality: string | null; province: string | null;
    latitude: number | null; longitude: number | null; totalStudents: number;
    scholarships: Record<string, number>; programs: Record<string, number>;
  }>();
  for (const { row, school, barangay } of rows) {
    if (!isStudentActive(row.enrollmentStatus)) continue;
    const scholarship = row.iskolarNiKap?.trim() || "None";
    const program = normalizeStudentProgramValue(row.course) || row.course?.trim() || "Unknown";
    if (scholarships?.length && !scholarships.includes(scholarship)) continue;
    if (selectedPrograms.size && !selectedPrograms.has(program)) continue;
    const entity = dimension === "school" ? school?.school : barangay?.entity;
    if (!entity?.id) continue;
    const total = totals.get(entity.id) ?? {
      canonicalId: entity.id, name: "schoolName" in entity ? entity.schoolName : entity.barangayName,
      municipality: entity.municipality, province: entity.province,
      latitude: hasCoordinates(entity) ? entity.latitude : null,
      longitude: hasCoordinates(entity) ? entity.longitude : null,
      totalStudents: 0, scholarships: Object.create(null), programs: Object.create(null),
    };
    total.totalStudents++;
    total.scholarships[scholarship] = (total.scholarships[scholarship] ?? 0) + 1;
    total.programs[program] = (total.programs[program] ?? 0) + 1;
    totals.set(entity.id, total);
  }
  return [...totals.values()].sort((a, b) => a.canonicalId - b.canonicalId);
}

export async function resolveProcessedStudents(students: StudentProcessed[]) {
  const input = students.map(row => ({
    ...row, region: row.residenceRegion, barangayCode: row.reportedBarangayCode,
    address: row.residenceAddress, schoolId: row.reportedSchoolId,
  }));
  const snapshot = resolveGisRows(input, await loadDirectories());
  const resolvedById = new Map(snapshot.rows.map(result => [result.row.id, result]));
  return students.map(row => {
    const result = resolvedById.get(row.id);
    return {
      ...row,
      residenceAddress: null,
      resolvedSchoolRegistryId: result?.school?.school?.id ?? null,
      resolvedBarangayRegistryId: result?.barangay?.entity?.id ?? null,
    };
  });
}

export async function getResolutionDiagnostics(limit: number, offset = 0, dimension?: "school" | "barangay",
  { issue, search, byStudent = false, operational = byStudent }: {
    issue?: "match" | "pin" | "confirmation"; search?: string; byStudent?: boolean; operational?: boolean;
  } = {},
) {
  const started = performance.now();
  const [{ directories, rows, duplicates }, confirmations] = await Promise.all([
    getResolvedGisData(),
    operational || issue === "confirmation" ? getDb().select().from(gisStudentConfirmations) : [],
  ]);
  const pending = new Set(confirmations.map(item => `${item.studentId}:${item.dimension}`));
  const summary = {
    school: { eligible: 0, resolved: 0, pins: 0, missingCoordinates: 0, missingPinLocations: 0, awaitingConfirmation: 0, outcomes: {} as Record<string, number>, methods: {} as Record<string, number> },
    barangay: { eligible: 0, resolved: 0, pins: 0, missingCoordinates: 0, missingPinLocations: 0, awaitingConfirmation: 0, outcomes: {} as Record<string, number>, methods: {} as Record<string, number> },
  };
  const missingPins = { school: new Set<number>(), barangay: new Set<number>() };
  const groups = new Map<string, {
    key: string;
    dimension: "school" | "barangay"; originalInput: string | null; normalizedInput: string; context: Record<string, string>;
    status: string; method: string; reason: string; count: number; recordIds: number[];
    awaitingConfirmation: boolean;
    student?: Pick<StudentProcessed, "id" | "fullName" | "studentNumber" | "course"> & {
      municipality: string | null; province: string | null; code: string | null;
    };
    candidates: Array<{ id: number | null; name: string; municipality: string | null; province: string | null; score: number }>;
    place: { id: number; name: string; municipality: string | null; province: string | null } | null;
  }>();
  const normalizeSearch = dimension === "barangay" ? cleanBarangayText : normalizeGeography;
  const searchTerms = normalizeSearch(search ?? "").split(" ").filter(Boolean);
  const schools = new Map(directories.schools.map(school => [school.id, school]));
  for (const { row, school, barangay } of rows) {
    if (operational && row.enrollmentStatus.trim().toLowerCase() === "archived") continue;
    const entries = [...(school ? [{
      dimension: "school" as const, entity: school.school, originalInput: row.previousSchool || row.lastSchoolName,
      normalizedInput: school.normalizedInput ?? "", context: { municipality: row.schoolMunicipality ?? "", province: row.schoolProvince ?? "" },
      status: school.resolutionStatus ?? "unmatched", method: school.matchType ?? "none", reason: school.reason ?? "no_candidate",
      candidates: (school.candidateScores ?? []).flatMap(item => {
        const candidate = schools.get(item.id);
        return candidate ? [{ id: candidate.id, name: candidate.schoolName, municipality: candidate.municipality,
          province: candidate.province, score: item.score / 100 }] : [];
      }),
    }] : []), ...(barangay ? [{
      ...barangay, dimension: "barangay" as const, originalInput: row.barangay,
    }] : [])];
    for (const entry of entries) {
      const counts = summary[entry.dimension];
      counts.eligible++;
      counts.outcomes[entry.status] = (counts.outcomes[entry.status] ?? 0) + 1;
      const pinned = entry.entity && hasCoordinates(entry.entity);
      const awaitingConfirmation = !entry.entity && pending.has(`${row.id}:${entry.dimension}`);
      if (awaitingConfirmation) counts.awaitingConfirmation++;
      if (entry.entity) {
        counts.resolved++;
        counts.methods[entry.method] = (counts.methods[entry.method] ?? 0) + 1;
        if (pinned) counts.pins++;
        else {
          counts.missingCoordinates++;
          if (entry.entity.id != null) missingPins[entry.dimension].add(entry.entity.id);
        }
      }
      if (pinned || limit === 0 || (dimension && entry.dimension !== dimension)) continue;
      const reason = entry.entity ? "resolved_entity_missing_coordinates" : entry.reason;
      if ((issue === "pin" && !entry.entity) || (issue === "match" && (entry.entity || awaitingConfirmation)) ||
        (issue === "confirmation" && !awaitingConfirmation)) continue;
      const place = entry.entity?.id ? {
        id: entry.entity.id, name: "schoolName" in entry.entity ? entry.entity.schoolName : entry.entity.barangayName,
        municipality: entry.entity.municipality, province: entry.entity.province,
      } : null;
      const student = byStudent && !place ? {
        id: row.id, fullName: row.fullName, studentNumber: row.studentNumber, course: row.course,
        municipality: entry.dimension === "school" ? row.schoolMunicipality : row.municipality,
        province: entry.dimension === "school" ? row.schoolProvince : row.province,
        code: entry.dimension === "school" ? row.schoolId : row.barangayCode,
      } : undefined;
      const searchable = normalizeSearch([
        place?.name, place?.municipality, place?.province, entry.originalInput, entry.normalizedInput,
        student?.fullName, student?.studentNumber, student?.municipality, student?.province, student?.code,
        ...Object.values(entry.context), ...entry.candidates.flatMap(candidate => [candidate.name, candidate.municipality]),
      ].filter(Boolean).join(" "));
      if (!searchTerms.every(term => searchable.includes(term))) continue;
      const key = JSON.stringify(place ? [entry.dimension, place.id]
        : student ? [entry.dimension, "student", student.id]
        : [entry.dimension, entry.normalizedInput || normalizeGeography(entry.originalInput), entry.context, entry.status, reason,
          entry.candidates.map(candidate => candidate.id)]);
      const group = groups.get(key) ?? {
        key, place, dimension: entry.dimension, originalInput: entry.originalInput, normalizedInput: entry.normalizedInput,
        context: entry.context, status: entry.status, method: entry.method, reason,
        candidates: entry.candidates, student, awaitingConfirmation, count: 0, recordIds: [] as number[],
      };
      group.count++;
      group.recordIds.push(row.id);
      groups.set(key, group);
    }
  }
  const coverage = (counts: typeof summary.school) => counts.eligible ? counts.pins / counts.eligible : 0;
  const duplicateKeys = (keys: string[]) => keys.length - new Set(keys).size;
  const scopeKey = (name: string, municipality: string | null, province: string | null) =>
    JSON.stringify([name, normalizeMunicipality(municipality), normalizeGeography(province)]);
  summary.school.missingPinLocations = missingPins.school.size;
  summary.barangay.missingPinLocations = missingPins.barangay.size;
  return {
    duplicates,
    summary,
    coverage: { school: coverage(summary.school), barangay: coverage(summary.barangay) },
    missingMasterCoordinates: {
      school: directories.schools.filter(school => !hasCoordinates(school)).length,
      barangay: directories.barangays.filter(barangay => !hasCoordinates(barangay)).length,
    },
    possibleDuplicateMasterEntries: {
      school: duplicateKeys(directories.schools.map(school =>
        scopeKey(normalizeSchoolName(school.schoolName), school.municipality, school.province))),
      barangay: duplicateKeys(directories.barangays.map(barangay =>
        scopeKey(normalizeBarangayName(barangay.barangayName), barangay.municipality, barangay.province))),
    },
    elapsedMs: Math.round(performance.now() - started),
    groupCount: limit === 0 ? undefined : groups.size,
    groups: [...groups.values()].sort((a, b) => b.count - a.count ||
      a.dimension.localeCompare(b.dimension) || a.normalizedInput.localeCompare(b.normalizedInput) ||
      (a.student && b.student ? a.student.fullName.localeCompare(b.student.fullName) || a.student.id - b.student.id : 0))
      .slice(offset, offset + limit),
  };
}
