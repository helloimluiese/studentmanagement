import XLSX from "xlsx";
import schools from "../server/data/schools_directory.json";
import directory from "../server/data/laguna-barangay-points.json";
import { SchoolMatchingEngine } from "../server/schoolMatcher";
import { explainBarangayResolution } from "../shared/scholarBarangayResolver";
import { hasCoordinates } from "../shared/schoolRegistry";
import type { SchoolRegistry } from "../shared/schema";
import { normalizeStudentIdentity } from "../shared/studentIdentity";

const file = process.argv[2] ?? "test-data/trimex_admissions_test_2000.csv";
const workbook = XLSX.readFile(file, { raw: true });
const rows = XLSX.utils.sheet_to_json<Record<string, string>>(workbook.Sheets[workbook.SheetNames[0]]);
const registry = directory.barangays.map((row, i) => ({ ...row, id: i + 1, province: "Laguna" }));
const matcher = new SchoolMatchingEngine(schools.map((row, i) => ({ ...row, id: i + 1 })) as SchoolRegistry[], []);
const counts = { school: new Map<string, number>(), barangay: new Map<string, number>() };
const outcomes = { school: new Map<string, number>(), barangay: new Map<string, number>() };
function count(dimension: keyof typeof counts, key: string) {
  counts[dimension].set(key, (counts[dimension].get(key) ?? 0) + 1);
}

const start = performance.now();
const numbers = new Set<string>();
let duplicates = 0;
for (const row of rows) {
  const number = normalizeStudentIdentity(row["Student Number"] || row["student #"]);
  if (number && numbers.has(number)) duplicates++;
  if (number) numbers.add(number);
  const school = matcher.match(row["Previous College"] || row["Last School"] || row["PREVIOUS SCHOOL"] || "");
  const schoolStatus = school.resolutionStatus ?? "unmatched";
  outcomes.school.set(schoolStatus, (outcomes.school.get(schoolStatus) ?? 0) + 1);
  if (school.school) count("school", school.matchType ?? "matched");
  if (school.school) count("school", hasCoordinates(school.school) ? "pin" : "missing coordinates");
  const input = {
    barangay: row.Barangay,
    municipality: row.Municipality,
    province: row.Province,
    address: row["Home Address"] || row["ADDRESS :"],
    iskolarNiKap: row["Iskolar ni Kap"],
  };
  const result = explainBarangayResolution(input, registry);
  const barangay = result.entity;
  outcomes.barangay.set(result.status, (outcomes.barangay.get(result.status) ?? 0) + 1);
  if (barangay) count("barangay", result.method);
  if (barangay) count("barangay", hasCoordinates(barangay) ? "pin" : "missing coordinates");
}
console.log(JSON.stringify({
  rows: rows.length, schools: schools.length, barangays: registry.length, duplicates,
  school: Object.fromEntries(counts.school), barangay: Object.fromEntries(counts.barangay),
  schoolOutcomes: Object.fromEntries(outcomes.school), barangayOutcomes: Object.fromEntries(outcomes.barangay),
  elapsedMs: Math.round(performance.now() - start),
}, null, 2));
