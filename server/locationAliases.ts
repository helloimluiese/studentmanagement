import { and, eq, isNull } from "drizzle-orm";
import { barangayAliases, barangayRegistry, schoolAliases, schoolRegistry } from "@shared/schema";
import { normalizeGeography } from "@shared/entityResolution";
import { normalizeBarangayName } from "@shared/scholarBarangayResolver";
import { normalizeMunicipality, normalizeSchoolName } from "@shared/schoolRegistry";
import type { getDb } from "./db";
import { isSchoolDirectoryEntry } from "./geocodeLookup";
import { schoolAliasFields } from "./schoolAliasRegistry";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

export class RegistryAliasError extends Error {
  constructor(readonly status: 400 | 404 | 409, message: string) {
    super(message);
  }
}

export async function verifyRegistryAlias(tx: Transaction, dimension: "school" | "barangay",
  canonicalId: number, { aliasName, evidence }: { aliasName: string; evidence: string },
) {
  if (dimension === "school") {
    const [target] = await tx.select().from(schoolRegistry)
      .where(and(eq(schoolRegistry.id, canonicalId), eq(schoolRegistry.isActive, true))).for("update");
    if (!target || !isSchoolDirectoryEntry(target)) throw new RegistryAliasError(404, "School is unavailable.");
    const fields = schoolAliasFields(aliasName, target, evidence);
    if (!fields.normalizedAlias || fields.normalizedAlias.length > 255 || fields.geographicScope.length > 255) {
      throw new RegistryAliasError(400, "Enter a valid school spelling.");
    }
    const directory = await tx.select().from(schoolRegistry).where(and(eq(schoolRegistry.isActive, true), isNull(schoolRegistry.deletedAt)));
    if (directory.some(other => other.id !== target.id && isSchoolDirectoryEntry(other) &&
      normalizeSchoolName(other.schoolName) === fields.normalizedAlias)) {
      throw new RegistryAliasError(409, "That spelling is already a name for another school.");
    }
    await tx.insert(schoolAliases).values(fields)
      .onDuplicateKeyUpdate({ set: { normalizedAlias: fields.normalizedAlias } });
    const [registered] = await tx.select().from(schoolAliases)
      .where(eq(schoolAliases.normalizedAlias, fields.normalizedAlias)).for("update");
    if (registered.schoolRegistryId !== target.id) throw new RegistryAliasError(409, "That spelling is already linked to another school.");
    if (registered.verificationStatus !== "verified") {
      await tx.update(schoolAliases).set(fields).where(eq(schoolAliases.id, registered.id));
    }
    return;
  }

  const normalizedAlias = normalizeBarangayName(aliasName);
  if (!normalizedAlias || normalizedAlias.length > 255) throw new RegistryAliasError(400, "Enter a valid barangay spelling.");
  const [target] = await tx.select().from(barangayRegistry)
    .where(and(eq(barangayRegistry.id, canonicalId), eq(barangayRegistry.isActive, true))).for("update");
  if (!target) throw new RegistryAliasError(404, "Barangay is unavailable.");
  const province = normalizeGeography(target.province);
  const municipality = normalizeMunicipality(target.municipality);
  const geographicScope = JSON.stringify([province, municipality]);
  if (geographicScope.length > 255) throw new RegistryAliasError(400, "Invalid barangay scope.");
  const active = await tx.select().from(barangayRegistry).where(eq(barangayRegistry.isActive, true));
  if (active.some(row => row.id !== target.id && normalizeGeography(row.province) === province &&
    normalizeMunicipality(row.municipality) === municipality && normalizeBarangayName(row.barangayName) === normalizedAlias)) {
    throw new RegistryAliasError(409, "That spelling is already a barangay name in this municipality.");
  }
  await tx.insert(barangayAliases).values({
    barangayRegistryId: canonicalId, aliasName, normalizedAlias, geographicScope, source: evidence, verificationStatus: "verified",
  }).onDuplicateKeyUpdate({ set: { normalizedAlias } });
  const [registered] = await tx.select().from(barangayAliases).where(and(
    eq(barangayAliases.normalizedAlias, normalizedAlias), eq(barangayAliases.geographicScope, geographicScope),
  )).for("update");
  if (registered.barangayRegistryId !== canonicalId) throw new RegistryAliasError(409, "That spelling is already linked to another barangay in this municipality.");
  if (registered.verificationStatus !== "verified") {
    await tx.update(barangayAliases).set({ verificationStatus: "verified", source: evidence, updatedAt: new Date() })
      .where(eq(barangayAliases.id, registered.id));
  }
}
