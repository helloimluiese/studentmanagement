import assert from "node:assert/strict";
import { BORDER_CATCHMENT_BARANGAYS, createBarangayResolver } from "../shared/scholarBarangayResolver";

// Exercise the same cross-province entries used by syncLagunaBarangayDirectory.
const resolve = createBarangayResolver(
  BORDER_CATCHMENT_BARANGAYS.map((entry, i) => ({ ...entry, id: i + 1 })),
);
for (const municipality of ["Carmona", "CARMONA", "Carmona City", "City of Carmona", "Carmona, Cavite"]) {
  const city = resolve({ municipality });
  assert.equal(city.entity, null, municipality + " cannot identify a barangay alone");
  assert.equal(city.context.municipality, "carmona", municipality);
  const match = resolve({ municipality, province: "Cavite", barangay: "Maduya" });
  assert.equal(match.entity?.barangayName, "Maduya", municipality);
}
assert.equal(resolve({ municipality: "Carmona", province: "Laguna", barangay: "Maduya" }).entity, null);
assert.equal(resolve({ municipality: "Carmona", province: "Cavite", barangay: "Bancal" }).entity, null,
  "A missing directory entry must never resolve to a different barangay");
console.log("PASS: Carmona variants, city-only input, province conflict and incomplete directory");
