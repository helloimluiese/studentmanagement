import { and, eq, inArray } from "drizzle-orm";
import { barangayRegistry, systemSettings } from "@shared/schema";
import { BORDER_CATCHMENT_BARANGAYS, canonicalBarangayName, normalizeBarangayName } from "@shared/scholarBarangayResolver";
import { hasCoordinates, normalizeMunicipality } from "@shared/schoolRegistry";
import { getDb } from "./db";
import directory from "./data/laguna-barangay-points.json";

const syncKey = "__barangay_registry_psgc_points_v3";

export async function syncLagunaBarangayDirectory(): Promise<void> {
  const db = getDb();
  const [version] = await db.select({ value: systemSettings.value }).from(systemSettings)
    .where(eq(systemSettings.key, syncKey)).limit(1);
  if (version?.value === directory.release) return;

  await db.transaction(async tx => {
    await tx.insert(systemSettings).values({
      key: syncKey,
      value: "",
      description: "Laguna barangay directory and representative boundary points",
    }).onDuplicateKeyUpdate({ set: { key: syncKey } });
    const [version] = await tx.select({ value: systemSettings.value }).from(systemSettings)
      .where(eq(systemSettings.key, syncKey)).limit(1);
    if (version.value === directory.release) return;

    const existing = await tx.select().from(barangayRegistry)
      .where(inArray(barangayRegistry.province, ["Laguna", "Cavite"]));
    const rowsByKey = new Map<string, typeof existing>();
    const rowsByCode = new Map(existing.flatMap(row => row.psgc ? [[row.psgc, row] as const] : []));
    const keyFor = (province: string, municipality: string, name: string) =>
      JSON.stringify([province.toLowerCase(), normalizeMunicipality(municipality), canonicalBarangayName(name, municipality)]);
    for (const row of existing) {
      const key = keyFor(row.province, row.municipality, row.barangayName);
      const matches = rowsByKey.get(key) ?? [];
      matches.push(row);
      rowsByKey.set(key, matches);
    }

    const master = [...directory.barangays.map(entry => ({ ...entry, province: "Laguna" })),
      ...BORDER_CATCHMENT_BARANGAYS.map(({ correspondenceCode: _correspondence, ...entry }) => entry)];
    for (const entry of master) {
      const codedRow = entry.psgc ? rowsByCode.get(entry.psgc) : undefined;
      const matches = rowsByKey.get(keyFor(entry.province, entry.municipality, entry.barangayName)) ?? [];
      if (!codedRow && matches.length > 1) continue;
      const row = codedRow ?? matches[0];
      if (row) {
        const psgc = row.psgc ?? entry.psgc;
        const region = row.region ?? "Region IV-A";
        const needsPin = !hasCoordinates(row) && hasCoordinates(entry);
        if (!needsPin && psgc === row.psgc && region === row.region) continue;
        await tx.update(barangayRegistry).set({
          psgc,
          region,
          ...(needsPin ? { latitude: entry.latitude, longitude: entry.longitude } : {}),
          updatedAt: new Date(),
        }).where(eq(barangayRegistry.id, row.id));
      } else {
        await tx.insert(barangayRegistry).values({
          ...entry, normalizedName: normalizeBarangayName(entry.barangayName), region: "Region IV-A",
        });
      }
    }

    await tx.update(barangayRegistry).set({ isActive: false, updatedAt: new Date() }).where(and(
      eq(barangayRegistry.province, "Laguna"),
      eq(barangayRegistry.municipality, "Laguna"),
      eq(barangayRegistry.barangayName, "Unmapped / Special Cases"),
    ));
    await tx.update(systemSettings).set({ value: directory.release, updatedAt: new Date() })
      .where(eq(systemSettings.key, syncKey));
  });
}
