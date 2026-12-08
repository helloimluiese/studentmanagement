import assert from "node:assert/strict";
import directory from "../server/data/laguna-barangay-points.json";
import schools from "../server/data/schools_directory.json";
import { BORDER_CATCHMENT_BARANGAYS, createBarangayResolver } from "../shared/scholarBarangayResolver";
import { SchoolMatchingEngine } from "../server/schoolMatcher";
import { reconcileStudents } from "../shared/studentIdentity";
import { hasCoordinates } from "../shared/schoolRegistry";
import { buildProgramSchools, ALL_PROGRAM_FILTER } from "../shared/programIntelligence";
import type { SchoolAlias, SchoolRegistry, StudentProcessed } from "../shared/schema";

const barangays = directory.barangays.map((row, index) => ({ ...row, id: index + 1, province: "Laguna", region: "Region IV-A" }));
const sanAntonio = barangays.find(row => row.municipality === "Biñan" && row.barangayName === "San Antonio")!;
const deLaPaz = barangays.find(row => row.municipality === "Biñan" && row.barangayName === "De La Paz")!;
const langkiwa = barangays.find(row => row.psgc === "0403403009")!;
const deLaPazLuisiana = barangays.find(row => row.psgc === "0403412001")!;
assert.ok(sanAntonio && deLaPaz, "labeled entities exist in the checked-in master");
const testBarangays = [
  ...barangays,
  { id: 9001, barangayName: "San Antonio", municipality: "Carmona", province: "Cavite", latitude: null, longitude: null },
  { id: 9002, barangayName: "Barangay I", municipality: "Carmona", province: "Cavite", latitude: null, longitude: null },
  { id: 9003, barangayName: "Barangay II", municipality: "Carmona", province: "Cavite", latitude: null, longitude: null },
];
const santoTomasBinan = barangays.find(row => row.psgc === "0403403003")!;
const santoTomasCalauan = barangays.find(row => row.psgc === "0403406017")!;
const santoTomasLuisiana = barangays.find(row => row.psgc === "0403412023")!;
const approvedAlias = { barangayRegistryId: sanAntonio.id, aliasName: "Antonian District", verificationStatus: "verified" };
const resolve = createBarangayResolver(testBarangays, [
  approvedAlias,
  { barangayRegistryId: deLaPaz.id, aliasName: "Sample Place", verificationStatus: "pending" },
]);
const barangayCases = [
  [{ barangay: "Sto. Tomas", municipality: "City of Binan, Brgy. Sto. Tomas, Laguna" }, santoTomasBinan.id],
  [{ barangay: "Sto. Tomas", municipality: "Binan Santo Tomas, Purok 3" }, santoTomasBinan.id],
  [{ barangay: "Sto. Tomas", municipality: "Purok 3, Binan City Sto. Tomas" }, santoTomasBinan.id],
  [{ barangay: "Sto. Tomas", municipality: "South City Homes, Sto. Tomas" }, santoTomasBinan.id],
  [{ barangay: "Sto. Tomas", municipality: "South Plains I Subdivision" }, santoTomasBinan.id],
  [{ barangay: "Sto. Tomas", address: "Southville 5-A" }, santoTomasBinan.id],
  [{ address: "Town & Country Southville" }, santoTomasBinan.id],
  [{ address: "South City Homes" }, santoTomasBinan.id],
  [{ address: "Brgy. Sto. Tomas Purok 3, Biñan City" }, santoTomasBinan.id],
  [{ barangay: "Calabuso" }, santoTomasBinan.id],
  [{ barangay: "Santo Tomas (Calabuso)", province: "Laguna" }, santoTomasBinan.id],
  [{ barangay: "Santo Tomas", address: "Brgy. Sto. Tomas 4024" }, santoTomasBinan.id],
  [{ barangay: "Santo Tomas", address: "Purok 3, ZIP 4012" }, santoTomasCalauan.id],
  [{ barangay: "Santo Tomas", address: "Brgy. Santo Tomas, 4032" }, santoTomasLuisiana.id],
  [{ barangayCode: "403403003.0" }, santoTomasBinan.id],
  [{ barangayCode: "043406017" }, santoTomasCalauan.id],
  [{ barangay: "Sto. Tomas", province: "Laguna" }, null],
  [{ barangay: "Sto. Tomas", municipality: "Purok 3 Sto. Tomas" }, null],
  [{ barangay: "Sto. Tomas", address: "Sto Tomas, House 4024" }, null],
  [{ barangay: "Sto. Tomas", address: "Southville" }, null],
  [{ address: "Southville 5-A" }, null],
  [{ barangay: "Sto. Tomas", municipality: "Calauan", address: "South City Homes" }, null],
  [{ barangay: "Sto. Tomas", municipality: "Sto. Tomas, Batangas" }, null],
  [{ barangay: "Sto. Tomas", municipality: "Cabuyao", address: "Brgy. Santo Tomas, ZIP 4024" }, null],
  [{ barangay: "BRGY. SAN ANTONIO", municipality: "City of Biñan", province: "Laguna" }, sanAntonio.id],
  [{ barangay: "Ｂｇｙ.  San-Antonio, BiÃ±an, Laguna" }, sanAntonio.id],
  [{ barangay: "San Antnio", municipality: "Binan", province: "Laguna" }, sanAntonio.id],
  [{ address: "San Antonio, Biñan, Laguna" }, sanAntonio.id],
  [{ barangayCode: sanAntonio.psgc, municipality: "Biñan" }, sanAntonio.id],
  [{ barangay: "Dela Paz, Biñan, Laguna" }, deLaPaz.id],
  [{ barangay: "Langkiwa", municipality: "Purok 2 Binan Laguna Region Four", province: "Laguna" }, langkiwa.id],
  [{ barangay: "Delapaz", municipality: "Brgy. Dela Paz Binan Laguan", province: "Laguna" }, deLaPaz.id],
  [{ barangay: "Delapaz", municipality: "Brgy. Dela Paz Luisiana Laguan", province: "Laguna" }, deLaPazLuisiana.id],
  [{ barangay: "Delapaz", municipality: "Brgy. Dela Paz Binan Laguan" }, null],
  [{ barangay: "Delapaz", municipality: "Brgy. Dela Paz", province: "Laguna" }, null],
  [{ barangay: "Delapaz", municipality: "Brgy. Dela Paz Binan Laguan", address: "Luisiana, Laguna", province: "Laguna" }, null],
  [{ barangay: "Delapaz", municipality: "Brgy. Dela Paz Binan Street", province: "Laguna" }, null],
  [{ barangay: "Antonian District", municipality: "Binan" }, sanAntonio.id],
  [{ barangay: "Sample Place", municipality: "Binan" }, null],
  [{ barangay: "San Antonio", municipality: "Biñan", province: "Cavite" }, null],
  [{ barangay: "San Antonio", municipality: "Biñan", address: "San Antonio, Carmona, Cavite" }, null],
  [{ barangay: "San Antonio" }, null],
  [{ barangay: "San Antonio", municipality: "Carmona", province: "Cavite" }, 9001],
  [{ barangay: "Barangay 1", municipality: "Carmona" }, 9002],
  [{ barangay: "Bgy II", municipality: "Carmona" }, 9003],
  [{ barangay: "Barangay 3", municipality: "Carmona" }, null],
  [{ barangay: "Barangay I", municipality: "Carmona", barangayCode: "bad" }, null],
] as const;
for (const [input, expected] of barangayCases) {
  assert.equal(resolve(input).entity?.id ?? null, expected, JSON.stringify(input));
}
assert.equal(resolve({ barangay: "San Antonio" }).status, "ambiguous");
assert.equal(resolve({ barangay: "Santo Tomas", municipality: "Purok 3 Sto. Tomas" }).candidates.length, 3);
assert.equal(resolve({ barangay: "San Antonio", municipality: "Biñan", address: "Carmona, Cavite" }).reason, "conflicting_geography");
assert.equal(resolve({ barangay: "San Antonio", municipality: "Carmona" }).entity?.latitude, null);
assert.equal(resolve({ barangay: "San Antonio", municipality: "Carmona", barangayCode: "bad" }).candidates[0]?.id,
  resolve({ barangay: "San Antonio", municipality: "Carmona" }).entity?.id);
assert.equal(resolve({ barangay: "Antonian District", municipality: "Biñan" }).method, "alias");
assert.equal(createBarangayResolver(testBarangays)({ barangay: "Antonian District", municipality: "Biñan" }).entity, null);
assert.equal(resolve({ barangay: "San Antonio" }, 9001).method, "override");
assert.equal(hasCoordinates({ latitude: 0, longitude: 0 }), false);

const [cabilangBaybay, maduya] = BORDER_CATCHMENT_BARANGAYS;
const bordertown = [
  { ...cabilangBaybay, id: 9010, psgc: null },
  { ...maduya, id: 9011 },
];
const carmona = createBarangayResolver(bordertown);
const reportedBaybay = { barangay: "Cabilang Baybay, Carmona", municipality: "City of Carmona", province: "Cavite", region: "Region IV-A" };
for (const code of ["0402104006", "042104006", "402104006.0", "42104006"]) {
  assert.equal(carmona({ ...reportedBaybay, barangayCode: code }).entity?.id, 9010);
}
assert.equal(carmona({ ...reportedBaybay, barangayCode: "0402104010" }).reason, "identifier_conflicts_with_name");
assert.equal(carmona({ ...reportedBaybay, province: "Laguna" }).entity, null);
const correctedCarmona = createBarangayResolver([
  ...bordertown, { ...cabilangBaybay, id: 9012 },
], [{ barangayRegistryId: 9012, aliasName: "Cabilng Baybay", verificationStatus: "verified" }]);
assert.equal(correctedCarmona(reportedBaybay).entity?.id, 9012);
assert.equal(correctedCarmona({ ...reportedBaybay, barangayCode: "042104006" }).entity?.id, 9012);
assert.equal(correctedCarmona({ ...reportedBaybay, barangay: "Cabilng Baybay", barangayCode: "mistyped" }).entity?.id, 9012);
assert.equal(correctedCarmona({ ...reportedBaybay, barangay: "Cabilng Baybay", barangayCode: "0402104010" }).entity, null);

const sourceSchool = schools.find(row => row.schoolName.toLowerCase() === "trimex colleges")!;
assert.ok(sourceSchool);
const trimex = { ...sourceSchool, id: 1, schoolId: "TEST-SCHOOL-1" } as SchoolRegistry;
const satellite = { ...trimex, id: 2, schoolId: "TEST-SCHOOL-2", schoolName: "Trimex Colleges Annex II", municipality: "Santa Rosa" };
const collision = { ...trimex, id: 3, schoolId: "TEST-SCHOOL-3", municipality: "Carmona", province: "Cavite" };
const aliases = [
  { id: 1, aliasName: "TC", schoolRegistryId: 1, verificationStatus: "verified", confidence: 100 },
  { id: 2, aliasName: "Verified-looking but pending", schoolRegistryId: 1, verificationStatus: "pending", confidence: 100 },
] as SchoolAlias[];
const matcher = new SchoolMatchingEngine([trimex, satellite, collision], aliases);
const schoolCases = [
  [matcher.match("trimex colleges", { schoolProvince: "Laguna" }), 1],
  [matcher.match("TRIMEX COLLGES", { schoolMunicipality: "Binan" }), 1],
  [matcher.match("Trimex College"), null],
  [matcher.match("T.C."), 1],
  [matcher.match("Verified-looking but pending"), null],
  [matcher.match("Trimex Annex 2"), 2],
  [matcher.match("Trimex Annex 3"), null],
  [matcher.match("Trimex Campus"), null],
  [matcher.match("", { schoolId: "TEST-SCHOOL-1" }), 1],
  [matcher.match("Trimex Colleges", { schoolId: "missing" }), null],
  [matcher.match("Trimex Colleges", { schoolId: "TEST-SCHOOL-1", schoolProvince: "Cavite" }), null],
] as const;
for (const [result, expected] of schoolCases) assert.equal(result.school?.id ?? null, expected);
const unknownCode = matcher.match("Trimex Colleges", { schoolId: "missing", schoolProvince: "Laguna" });
assert.equal(unknownCode.school, null);
assert.deepEqual(unknownCode.candidateScores, [{ id: trimex.id, score: 100 }]);
assert.equal(matcher.match("TC", { schoolId: "missing", schoolMunicipality: "Biñan" }).school?.id, trimex.id);
const codedMatcher = new SchoolMatchingEngine([{ ...trimex, schoolId: "DEPED-123456" }], []);
assert.equal(codedMatcher.match("", { schoolId: "123456.0" }).school?.id, trimex.id);
assert.equal(codedMatcher.match("", { schoolId: "123456.0", schoolProvince: "Cavite" }).school, null);
const scopedTypo = new SchoolMatchingEngine([{ ...trimex, schoolName: "MAVEN" }], []);
assert.equal(scopedTypo.match("MAVEL", { schoolMunicipality: trimex.municipality, schoolProvince: trimex.province }).reason,
  "single_edit_confirmed_locality");
assert.equal(scopedTypo.match("MAVEL", { schoolMunicipality: trimex.municipality }).school, null);
const scopedTie = new SchoolMatchingEngine([
  { ...trimex, schoolName: "MAVEN" },
  { ...trimex, id: 4, schoolName: "MAVER" },
], []);
assert.equal(scopedTie.match("MAVEL", { schoolMunicipality: trimex.municipality, schoolProvince: trimex.province }).resolutionStatus,
  "ambiguous");

const records = [
  { id: 1, studentNumber: " Test-1 ", schoolRegistryId: 3, lastSchoolName: "Trimex" },
  { id: 2, studentNumber: "test-1", schoolRegistryId: 1, lastSchoolName: "Alias" },
  { id: 3, studentNumber: "N/A", schoolRegistryId: null, lastSchoolName: "Trimex" },
  { id: 4, studentNumber: "N/A", schoolRegistryId: 1, lastSchoolName: "T.C." },
] as StudentProcessed[];
const unique = reconcileStudents(records);
assert.equal(unique.duplicates, 1);
const markers = buildProgramSchools([trimex, satellite, collision], unique.rows, {
  college: ALL_PROGRAM_FILTER, program: ALL_PROGRAM_FILTER, track: ALL_PROGRAM_FILTER,
});
assert.deepEqual(markers.map(marker => [marker.id, marker.filteredStudentCount]), [[1, 2]]);
console.log(`PASS: ${barangayCases.length + schoolCases.length} independently labeled resolution cases and canonical aggregation checks`);
