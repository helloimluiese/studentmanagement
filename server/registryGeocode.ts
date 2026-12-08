import { and, eq } from "drizzle-orm";
import { barangayRegistry, schoolRegistry, studentsProcessed } from "@shared/schema";
import { hasCoordinates } from "@shared/schoolRegistry";
import { enterpriseCache } from "./cache";
import { getDb } from "./db";
import { geocodeBarangay, geocodeRegisteredSchool, isSchoolDirectoryEntry } from "./geocodeLookup";
import { storage } from "./storage";

export class RegistryPinError extends Error {
  constructor(readonly status: 404 | 409, message: string) {
    super(message);
  }
}

export async function suggestRegistryPin(dimension: "school" | "barangay", id: number) {
  if (dimension === "school") {
    const school = await storage.getSchoolRegistry(id);
    if (!school?.isActive || !isSchoolDirectoryEntry(school)) {
      throw new RegistryPinError(404, "School not found in the active directory.");
    }
    return geocodeRegisteredSchool(school);
  }
  const [barangay] = await getDb().select().from(barangayRegistry)
    .where(and(eq(barangayRegistry.id, id), eq(barangayRegistry.isActive, true))).limit(1);
  if (!barangay) throw new RegistryPinError(404, "Barangay not found in the active directory.");
  if (hasCoordinates(barangay)) {
    return { latitude: barangay.latitude, longitude: barangay.longitude, displayName: barangay.barangayName, source: "registry" };
  }
  const local = await geocodeBarangay(barangay, true);
  const pin = local ?? await geocodeBarangay(barangay);
  return pin && { ...pin, displayName: barangay.barangayName, source: local ? "master-directory" : "Google Maps" };
}

export async function applyReviewedPin(dimension: "school" | "barangay", id: number, pin: { latitude: number; longitude: number }) {
  const table = dimension === "school" ? schoolRegistry : barangayRegistry;
  await getDb().transaction(async tx => {
    const [current] = await tx.select().from(table)
      .where(and(eq(table.id, id), eq(table.isActive, true))).for("update");
    if (!current || ("schoolName" in current && !isSchoolDirectoryEntry(current))) {
      throw new RegistryPinError(404, "Location no longer exists in the active directory.");
    }
    if (hasCoordinates(current)) throw new RegistryPinError(409, "This location already has a pin. Open the registry to review it.");
    await tx.update(table).set({ ...pin, updatedAt: new Date() }).where(eq(table.id, id));
    if (dimension === "school") {
      await tx.update(studentsProcessed).set({ mappingStatus: "mapped" }).where(eq(studentsProcessed.schoolRegistryId, id));
    }
  });
  enterpriseCache.invalidate(dimension === "school" ? "schools:" : "barangays:");
  enterpriseCache.invalidate("gis:");
}

export async function saveSchoolPin(id: number, localOnly = false) {
  const school = await storage.getSchoolRegistry(id);
  if (!school || !isSchoolDirectoryEntry(school) || (localOnly && !school.isActive)) {
    throw new RegistryPinError(404, "School not found in the directory.");
  }
  if (hasCoordinates(school)) return { record: school, saved: false };

  const pin = await geocodeRegisteredSchool(school, localOnly);
  if (!pin || !hasCoordinates(pin)) {
    throw new RegistryPinError(404, "No verified pin found. Open Edit school to enter coordinates.");
  }
  const result = await getDb().transaction(async tx => {
    const [current] = await tx.select().from(schoolRegistry).where(eq(schoolRegistry.id, id)).for("update");
    if (!current || !isSchoolDirectoryEntry(current) || (localOnly && !current.isActive)) return null;
    if (hasCoordinates(current)) return { record: current, saved: false };
    if (current.schoolId !== school.schoolId || current.schoolName !== school.schoolName ||
      current.municipality !== school.municipality || current.province !== school.province) return null;
    const coordinates = { latitude: pin.latitude, longitude: pin.longitude, source: pin.source, updatedAt: new Date() };
    await tx.update(schoolRegistry).set(coordinates).where(eq(schoolRegistry.id, id));
    if (current.isActive) {
      await tx.update(studentsProcessed).set({ mappingStatus: "mapped" }).where(eq(studentsProcessed.schoolRegistryId, id));
    }
    return { record: { ...current, ...coordinates }, saved: true };
  });
  if (!result) throw new RegistryPinError(409, "The school changed during lookup. Try again.");
  enterpriseCache.invalidate("schools:");
  enterpriseCache.invalidate("gis:");
  return result;
}

export async function saveBarangayPin(id: number, localOnly = false) {
  const db = getDb();
  const activeBarangay = and(eq(barangayRegistry.id, id), eq(barangayRegistry.isActive, true));
  const [barangay] = await db.select().from(barangayRegistry).where(activeBarangay).limit(1);
  if (!barangay) throw new RegistryPinError(404, "Barangay not found in the active directory.");
  if (hasCoordinates(barangay)) return { record: barangay, saved: false };

  const coordinates = await geocodeBarangay(barangay, localOnly);
  if (!coordinates) throw new RegistryPinError(404, "No verified coordinates found for this barangay.");
  const result = await db.transaction(async tx => {
    const [current] = await tx.select().from(barangayRegistry).where(activeBarangay).for("update");
    if (!current) return null;
    if (hasCoordinates(current)) return { record: current, saved: false };
    if (current.psgc !== barangay.psgc || current.barangayName !== barangay.barangayName ||
      current.municipality !== barangay.municipality || current.province !== barangay.province) return null;
    const updatedAt = new Date();
    await tx.update(barangayRegistry).set({ ...coordinates, updatedAt }).where(eq(barangayRegistry.id, id));
    return { record: { ...current, ...coordinates, updatedAt }, saved: true };
  });
  if (!result) throw new RegistryPinError(409, "The barangay changed during lookup. Try again.");
  enterpriseCache.invalidate("barangays:");
  enterpriseCache.invalidate("gis:");
  return result;
}
