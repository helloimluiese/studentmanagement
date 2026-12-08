import assert from "node:assert/strict";
import { cleanRawText, computeTypoSimilarity, phPhoneticKey } from "../shared/textNormalization";
import { normalizeSchoolName } from "../shared/schoolRegistry";
import { resolveScholarBarangay } from "../shared/scholarBarangayResolver";
import { getProgramInfo } from "../shared/programRecognition";
import { SchoolMatchingEngine } from "../server/schoolMatcher";
import { isStudentActive } from "../shared/constants";
import { isStudentActiveForProgramGis } from "../shared/programIntelligence";

async function runTypoTests() {
  assert.equal(isStudentActive("Active"), true);
  assert.equal(isStudentActive("Dropped"), false);
  assert.equal(isStudentActiveForProgramGis({ enrollmentStatus: "Dropped" }), false);
  assert.equal(isStudentActiveForProgramGis({ enrollmentStatus: "Active" }), true);
  // 1. Mojibake, diacritics & glued prefix cleanup
  assert.equal(cleanRawText("BiÃ±an City"), "Binan City");
  assert.equal(cleanRawText("St.Ignatius Inst. & Arts"), "St Ignatius Inst and Arts");
  assert.equal(cleanRawText("Brgy.Langkiwa, Sta.Rosa"), "Brgy Langkiwa Sta Rosa");
  assert.equal(phPhoneticKey("Calambaa"), phPhoneticKey("Kalamba"));
  assert.equal(phPhoneticKey("Langkewa"), phPhoneticKey("Langkiwa"));
  console.log("PASS [1/4]: Mojibake, glued prefixes, and Filipino phonetic normalization verified");

  // 2. School name normalization & typo matching
  assert.equal(
    normalizeSchoolName("St.Ignatius Inst. of Business & Arts Inc."),
    normalizeSchoolName("Saint Ignatius Institute of Business and Arts"),
  );
  assert.equal(
    normalizeSchoolName("BiÃ±an City SHS - San Antonio Campus"),
    normalizeSchoolName("Binan City Senior High School San Antonio"),
  );

  const mockSchools: any[] = [
    { id: 1, schoolName: "St. Ignatius Institute of Business and Arts", normalizedSchoolName: null, municipality: "Biñan", province: "Laguna" },
    { id: 2, schoolName: "Biñan City Senior High School - San Antonio Campus", normalizedSchoolName: null, municipality: "Biñan", province: "Laguna" },
    { id: 3, schoolName: "Trimex Colleges", normalizedSchoolName: null, municipality: "Biñan", province: "Laguna" },
    { id: 4, schoolName: "Calamba City Senior High School", normalizedSchoolName: null, municipality: "Calamba", province: "Laguna" },
  ];
  const matcher = new SchoolMatchingEngine(mockSchools, []);

  assert.equal(matcher.match("St.Ignatuis Inst of Busines & Arts").school?.id, 1);
  assert.equal(matcher.match("BiÃ±an City SHS San Antonio").school?.id, 2);
  assert.equal(matcher.match("Trimx Coleges").school?.id, 3);
  assert.equal(matcher.match("Calmba City SHS").school?.id, 4);
  const ambiguous = new SchoolMatchingEngine([
    ...mockSchools,
    { ...mockSchools[3], id: 5, municipality: "Cabuyao" },
  ], []);
  assert.equal(ambiguous.match("Calamba City Senior High School").status, "suggested");
  assert.equal(ambiguous.match("Calmba City SHS").status, "suggested");
  assert.equal((await ambiguous.matchAsync("Calamba City Senior High School")).status, "suggested");
  assert.ok(computeTypoSimilarity("Langkwia", "Langkiwa") >= 0.85);
  console.log("PASS [2/4]: School typo, mojibake, and abbreviation matching verified");

  // 3. Barangay typo & phonetic resolution
  const mockBarangays = [
    { province: "Laguna", municipality: "Biñan", barangayName: "Langkiwa", latitude: 14.302, longitude: 121.062 },
    { province: "Laguna", municipality: "Biñan", barangayName: "Malusak", latitude: 14.337, longitude: 121.084 },
    { province: "Laguna", municipality: "Biñan", barangayName: "Santo Tomas", latitude: 14.316, longitude: 121.073 },
    { province: "Laguna", municipality: "Biñan", barangayName: "De La Paz", latitude: 14.342, longitude: 121.095 },
    { province: "Laguna", municipality: "Biñan", barangayName: "Canlalay", latitude: 14.347, longitude: 121.074 },
  ];

  assert.equal(resolveScholarBarangay({ address: "Brgy.Lankiwa Binan" }, mockBarangays)?.barangayName, "Langkiwa");
  assert.equal(resolveScholarBarangay({ municipality: "Brgy. Langkiwa, Binan, Laguna" }, mockBarangays)?.barangayName, "Langkiwa");
  assert.equal(resolveScholarBarangay({ address: "Langkewa, BiÃ±an" }, mockBarangays)?.barangayName, "Langkiwa");
  assert.equal(resolveScholarBarangay({ iskolarNiKap: "Malosak" }, mockBarangays)?.barangayName, "Malusak");
  assert.equal(resolveScholarBarangay({ address: "Sto.Tmas, Binan" }, mockBarangays)?.barangayName, "Santo Tomas");
  assert.equal(resolveScholarBarangay({ address: "De La Pas" }, mockBarangays)?.barangayName, "De La Paz");
  assert.equal(resolveScholarBarangay({ address: "Canlalayy" }, mockBarangays)?.barangayName, "Canlalay");
  const barangaysWithCollision = [
    ...mockBarangays,
    { province: "Laguna", municipality: "Santa Rosa", barangayName: "De La Paz", latitude: null, longitude: null },
  ];
  assert.equal(resolveScholarBarangay({ barangay: "De La Paz" }, barangaysWithCollision), null);
  assert.equal(resolveScholarBarangay({ barangay: "De La Paz", municipality: "Santa Rosa" }, barangaysWithCollision)?.municipality, "Santa Rosa");
  assert.equal(resolveScholarBarangay({ barangay: "De La Pas" }, barangaysWithCollision), null);
  assert.equal(resolveScholarBarangay({ barangay: "De La Pazz", municipality: "City of Santa Rosa" }, barangaysWithCollision)?.municipality, "Santa Rosa");
  assert.equal(resolveScholarBarangay({ barangay: "De La Paz", municipality: "Pasig" }, barangaysWithCollision), null);
  assert.equal(resolveScholarBarangay({ barangay: "Langkiwa", municipality: "Langkiwa Binan Laguna" }, barangaysWithCollision)?.barangayName, "Langkiwa");
  assert.equal(resolveScholarBarangay({ barangay: "De La Paz", municipality: "Dela Paz, Biñan, Laguna", province: "Laguna" }, barangaysWithCollision)?.municipality, "Biñan");
  assert.equal(resolveScholarBarangay({ barangay: "De La Paz", municipality: "De La Paz Sta. Rosa Laguna 4026", province: "Laguna" }, barangaysWithCollision)?.municipality, "Santa Rosa");
  assert.equal(resolveScholarBarangay({ barangay: "Langkiwa", municipality: "Brgy. Langkiwa", province: "Laguna" }, barangaysWithCollision)?.barangayName, "Langkiwa");
  assert.equal(resolveScholarBarangay({ barangay: "De La Paz", municipality: "Brgy. Dela Paz", province: "Laguna" }, barangaysWithCollision), null);
  assert.equal(resolveScholarBarangay({ barangay: "Langkiwa", municipality: "Langkiwa Binan Laguna", province: "Cavite" }, barangaysWithCollision), null);
  console.log("PASS [3/4]: Barangay typos, address parsing, and ambiguous matches verified");

  // 4. Program lettering & typo recognition
  assert.equal(getProgramInfo("B.S.I.T. - MWD")?.code, "BSIT MWD");
  assert.equal(getProgramInfo("BSITMWD")?.code, "BSIT MWD");
  assert.equal(getProgramInfo("BSIT MDW")?.code, "BSIT MWD");
  assert.equal(getProgramInfo("BTVTED-FSM")?.code, "BTVTE FSM");
  assert.equal(getProgramInfo("BSCEP")?.code, "BSCPE");
  assert.equal(getProgramInfo("BSCRIM")?.code, "BS CRIM");
  console.log("PASS [4/4]: Program dotted acronyms, hyphens, and typo recognition verified");
}

runTypoTests().catch((err) => {
  console.error("TYPO MATCHING TEST FAILED:", err);
  process.exit(1);
});
