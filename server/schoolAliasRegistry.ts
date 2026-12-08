import { eq } from "drizzle-orm";
import { schoolAliases, schoolMatchHistory } from "@shared/schema";
import { normalizeSchoolName, normalizeMunicipality } from "@shared/schoolRegistry";
import { normalizeGeography } from "@shared/entityResolution";
import { getDb } from "./db";

export async function loadVerifiedSchoolAliases() {
  const db = getDb();
  const [aliases, history] = await Promise.all([
    db.select().from(schoolAliases),
    db.select({
      name: schoolMatchHistory.importedName, schoolId: schoolMatchHistory.officialSchoolId,
    }).from(schoolMatchHistory).where(eq(schoolMatchHistory.resolvedBy, "Admin")),
  ]);
  const reviewed = new Set(history.map(row => JSON.stringify([row.name.trim(), row.schoolId])));
  return aliases.flatMap(alias => {
    if (alias.verificationStatus === "verified") return [alias];
    // Legacy manual and automated imports shared the same default source label.
    if (alias.verificationStatus === "pending" && alias.source === "Manual" &&
      reviewed.has(JSON.stringify([alias.aliasName.trim(), alias.schoolRegistryId]))) {
      return [{ ...alias, verificationStatus: "verified" }];
    }
    return [];
  });
}

export function schoolAliasFields(aliasName: string, school: { id: number; municipality: string | null; province: string | null }, source: string) {
  return {
    aliasName, normalizedAlias: normalizeSchoolName(aliasName), schoolRegistryId: school.id,
    geographicScope: JSON.stringify([normalizeGeography(school.province), normalizeMunicipality(school.municipality)]),
    verificationStatus: "verified", confidence: 100, source, updatedAt: new Date(),
  };
}
