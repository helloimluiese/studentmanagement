import { storage } from "./storage";
import { type SchoolRegistry } from "@shared/schema";
import { hasCoordinates, normalizeMunicipality, normalizeSchoolName } from "@shared/schoolRegistry";
import { canonicalBarangayName, normalizeBarangayName } from "@shared/scholarBarangayResolver";
import { normalizeGeography } from "@shared/entityResolution";
import type { GeocodeSchoolResponse } from "@shared/routes";
import { SchoolMatchingEngine } from "./schoolMatcher";
import { getCairIndex } from "./cairCatalog";
import { loadVerifiedSchoolAliases } from "./schoolAliasRegistry";
import lagunaDirectory from "./data/laguna-barangay-points.json";

export function isSchoolDirectoryEntry(school: SchoolRegistry): boolean {
  return school.schoolType?.toLowerCase() !== "barangay" && !school.deletedAt;
}

export async function loadSchoolMatcher(municipality?: string): Promise<SchoolMatchingEngine> {
  const locality = normalizeMunicipality(municipality);
  const [schools, aliases] = await Promise.all([
    storage.listSchoolRegistry(),
    loadVerifiedSchoolAliases(),
  ]);
  return new SchoolMatchingEngine(schools.filter(school =>
    isSchoolDirectoryEntry(school) && school.isActive &&
    (!locality || locality === "laguna" || normalizeMunicipality(school.municipality) === locality),
  ), aliases);
}

export async function lookupSchoolInRegistry(schoolName: string): Promise<{
  school: SchoolRegistry;
  source: "registry" | "alias";
} | null> {
  const result = (await loadSchoolMatcher()).match(schoolName);
  if (result.resolutionStatus !== "confirmed" || !result.school) return null;
  return { school: result.school, source: result.matchType === "alias" ? "alias" : "registry" };
}

interface GoogleGeocodeResult {
  types?: string[];
  partial_match?: boolean;
  formatted_address?: string;
  address_components?: { types: string[]; short_name: string; long_name: string }[];
  geometry?: { location?: { lat: number; lng: number } };
}

async function searchGoogle(address: string): Promise<GoogleGeocodeResult[]> {
  const key = process.env.GOOGLE_MAPS_API_KEY?.trim() || process.env.VITE_GOOGLE_MAPS_API_KEY?.trim();
  if (!key) return [];
  const params = new URLSearchParams({ address, components: "country:PH", key });
  try {
    const response = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?${params}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return [];
    const data: { status: string; results?: GoogleGeocodeResult[] } = await response.json();
    return data.status === "OK" ? (data.results ?? []).filter(result =>
      !result.partial_match && result.address_components?.some(component =>
        component.types.includes("country") && component.short_name === "PH") &&
      hasCoordinates({ latitude: result.geometry?.location?.lat, longitude: result.geometry?.location?.lng }),
    ) : [];
  } catch {
    console.warn("[geocode] Google geocoding request failed");
    return [];
  }
}

export async function geocodeBarangay(
  barangay: { barangayName: string; municipality: string; province: string; psgc?: string | null },
  localOnly = false,
): Promise<{ latitude: number; longitude: number } | null> {
  const { barangayName, municipality, province } = barangay;
  const official = normalizeGeography(province) === "laguna" && lagunaDirectory.barangays.find(entry =>
    (!barangay.psgc || entry.psgc === barangay.psgc) &&
    normalizeMunicipality(entry.municipality) === normalizeMunicipality(municipality) &&
    canonicalBarangayName(entry.barangayName, municipality) === canonicalBarangayName(barangayName, municipality));
  if (official && hasCoordinates(official)) {
    return { latitude: official.latitude, longitude: official.longitude };
  }
  if (localOnly) return null;
  const results = await searchGoogle(`Barangay ${barangayName}, ${municipality}, ${province}, Philippines`);
  const matches = results.filter(result => {
    const components = result.address_components ?? [];
    const nameMatches = components.some(component =>
      component.types.some(type => /^(sublocality|neighborhood|administrative_area_level_5)/.test(type)) &&
      normalizeBarangayName(component.long_name) === normalizeBarangayName(barangayName));
    return nameMatches && components.some(component =>
      component.types.some(type => ["locality", "administrative_area_level_3"].includes(type)) &&
      normalizeMunicipality(component.long_name) === normalizeMunicipality(municipality)) &&
      components.some(component => component.types.includes("administrative_area_level_2") &&
        normalizeMunicipality(component.long_name) === normalizeMunicipality(province));
  });
  if (matches.length !== 1) return null;
  const location = matches[0].geometry!.location!;
  return { latitude: location.lat, longitude: location.lng };
}

function findCatalogSchoolPin(name: string, municipality?: string | null, province?: string | null, schoolCode?: string | null): GeocodeSchoolResponse | null {
  const index = getCairIndex();
  const code = schoolCode?.trim().toUpperCase();
  const coded = code ? index.byId.get(/^\d{6}$/.test(code) ? "DEPED-" + code : code) : undefined;
  const city = normalizeMunicipality(municipality);
  const region = normalizeGeography(province || (city === "laguna" ? "Laguna" : ""));
  const candidates = (coded ? [coded] : index.byNormName.get(normalizeSchoolName(name)) ?? []).filter(entry =>
    (!city || city === "laguna" || entry.normMuni === city) &&
    (!region || normalizeGeography(entry.p) === region) &&
    hasCoordinates({ latitude: entry.lat, longitude: entry.lng }),
  );
  const distinct = new Map(candidates.map(entry => [JSON.stringify([entry.normMuni, entry.normProv, entry.lat, entry.lng]), entry]));
  if (distinct.size !== 1) return null;
  const [entry] = distinct.values();
  return {
    latitude: entry.lat,
    longitude: entry.lng,
    displayName: entry.n + " (" + [entry.m, entry.p].filter(Boolean).join(", ") + ")",
    source: "master-directory",
    reused: false,
    municipality: entry.m,
    province: entry.p,
  };
}

export async function geocodeRegisteredSchool(school: SchoolRegistry, localOnly = false): Promise<GeocodeSchoolResponse | null> {
  if (hasCoordinates(school)) {
    return {
      latitude: school.latitude, longitude: school.longitude, displayName: school.schoolName, source: "registry",
      schoolId: school.id, reused: true, municipality: school.municipality, province: school.province,
    };
  }
  const catalogPin = findCatalogSchoolPin(school.schoolName, school.municipality, school.province, school.schoolId);
  if (catalogPin || localOnly) return catalogPin;
  const pin = await geocodeSchoolPreview(school.schoolName, school.municipality ?? undefined, school.province);
  return pin?.schoolId && pin.schoolId !== school.id ? null : pin;
}

export async function geocodeSchoolPreview(
  schoolName: string,
  municipality?: string,
  province?: string | null,
): Promise<GeocodeSchoolResponse | null> {
  const trimmed = schoolName.trim();
  if (trimmed.length < 2) return null;

  const locality = normalizeMunicipality(municipality);
  const schoolMunicipality = locality && locality !== "laguna" ? municipality : undefined;
  const schoolProvince = province || (locality === "laguna" ? municipality : undefined);
  const match = (await loadSchoolMatcher()).match(trimmed, { schoolMunicipality, schoolProvince });
  if (match.school && hasCoordinates(match.school)) {
    const source = match.matchType === "alias" ? "alias"
      : match.matchType === "exact" || match.matchType === "normalized" ? "registry" : "master-directory";
    return {
      latitude: match.school.latitude!,
      longitude: match.school.longitude!,
      displayName: match.school.schoolName,
      source,
      schoolId: match.school.id,
      reused: true,
      municipality: match.school.municipality,
      province: match.school.province,
    };
  }

  if (match.status === "suggested") return null;

  // Check 25,562-school CAIR PH Unified Coordinates dataset before calling external Google Maps API
  const officialName = match.school?.schoolName ?? trimmed;
  const queryName = normalizeSchoolName(officialName);
  const catalogPin = findCatalogSchoolPin(officialName, schoolMunicipality, schoolProvince, match.school?.schoolId);
  if (catalogPin) return catalogPin;

  const results = await searchGoogle([officialName, schoolMunicipality, schoolProvince, "Philippines"].filter(Boolean).join(", "));
  const matches = results.filter(result =>
    result.types?.some(type => ["school", "primary_school", "secondary_school", "university", "establishment", "point_of_interest"].includes(type)) &&
    Boolean(queryName) && normalizeSchoolName(result.formatted_address?.split(",")[0] ?? "") === queryName &&
    (!schoolMunicipality || result.address_components?.some(component => component.types.some(type =>
      ["locality", "administrative_area_level_3"].includes(type)) &&
      normalizeMunicipality(component.long_name) === locality)) &&
    (!schoolProvince || result.address_components?.some(component => component.types.includes("administrative_area_level_2") &&
      normalizeGeography(component.long_name) === normalizeGeography(schoolProvince))),
  );
  if (matches.length !== 1) return null;
  const [result] = matches;
  const location = result.geometry!.location!;
  return {
    latitude: location.lat,
    longitude: location.lng,
    displayName: result.formatted_address ?? officialName,
    source: "Google Maps",
    reused: false,
    municipality: result.address_components?.find(component => component.types.includes("locality"))?.long_name ?? schoolMunicipality,
    province: result.address_components?.find(component => component.types.includes("administrative_area_level_2"))?.long_name ?? schoolProvince,
  };
}
