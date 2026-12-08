import { normalizeMunicipality } from "./schoolRegistry";
import { cleanRawText, damerauLevenshtein, phPhoneticKey, stringSimilarity } from "./textNormalization";
import { addToIndex, normalizeGeography, normalizeRegion, normalizeTrailingNumber, sameNumberedIdentity, type ResolutionCandidate, type ResolutionStatus } from "./entityResolution";

export interface BarangayMaster {
  id?: number;
  barangayName: string;
  municipality: string;
  province: string;
  latitude: number | null;
  longitude: number | null;
  psgc?: string | null;
  region?: string | null;
  isActive?: boolean;
}

export interface ResolvedBarangayLocation extends BarangayMaster {
  key: string;
}

export interface MinimalScholarRecord {
  barangay?: string | null;
  municipality?: string | null;
  province?: string | null;
  region?: string | null;
  barangayCode?: string | null;
  iskolarNiKap?: string | null;
  address?: string | null;
}

export interface VerifiedBarangayAlias {
  barangayRegistryId: number;
  aliasName: string;
  verificationStatus: string;
}

export interface BarangayResolution {
  entity: ResolvedBarangayLocation | null;
  status: ResolutionStatus;
  method: "identifier" | "exact" | "alias" | "fuzzy" | "override" | "context" | "none";
  reason: string;
  normalizedInput: string;
  context: { municipality: string; province: string; region: string };
  candidates: ResolutionCandidate[];
}

export const BORDER_CATCHMENT_BARANGAYS = [
  { province: "Cavite", municipality: "Carmona", barangayName: "Cabilang Baybay", psgc: "0402104006", correspondenceCode: "042104006", latitude: 14.3090, longitude: 121.0494 },
  { province: "Cavite", municipality: "Carmona", barangayName: "Maduya", psgc: "0402104010", correspondenceCode: "042104010", latitude: 14.3195, longitude: 121.0543 },
];

export function isBarangayScholar(value: string | null | undefined): boolean {
  return Boolean(value?.trim() && !/^(no|false|0|null|undefined|none|n\/?a)$/i.test(value.trim()));
}

export function cleanBarangayText(str: string): string {
  return cleanRawText(str).toLowerCase()
    .replace(/\bsto\b/g, "santo").replace(/\bsta\b/g, "santa").replace(/\bst\b/g, "saint")
    .replace(/\b(?:brgy|bgy)\b/g, "barangay")
    .replace(/\b(?:delapaz|dela paz)\b/g, "de la paz")
    .trim();
}

export function normalizeBarangayName(value: string): string {
  const name = cleanBarangayText(value).replace(/^barangay\s+/, "");
  return /^(barangay|yes|no|true|false|none|null|undefined|unknown|n a|na|iskolar(?: ni kap)?|ink|unmapped special cases)$/.test(name)
    ? "" : normalizeTrailingNumber(name);
}

// Keep the existing directory reconciliation rules for historical entries.
export function canonicalBarangayName(name: string, municipality: string): string {
  const barangay = normalizeBarangayName(name);
  const locality = normalizeMunicipality(municipality);
  if (locality === "liliw" && barangay === "cabuyao") return "cabuyew";
  if (locality === "santa rosa" && barangay === "pook") return "pooc";
  return barangay;
}

interface PreparedBarangay extends ResolvedBarangayLocation {
  clean: string;
  phonetic: string;
  locality: string;
  provinceKey: string;
  regionKey: string;
}

// City and municipality postal codes from https://phlpost.gov.ph/zip-code-locator/.
const lagunaPostalLocalities: Readonly<Record<string, string>> = {
  "4000": "san pablo", "4001": "alaminos", "4002": "nagcarlan", "4003": "rizal",
  "4004": "liliw", "4005": "majayjay", "4007": "magdalena", "4008": "pagsanjan",
  "4009": "santa cruz", "4010": "pila", "4011": "victoria", "4012": "calauan",
  "4013": "cavinti", "4014": "lumban", "4015": "kalayaan", "4016": "paete",
  "4017": "pakil", "4018": "pangil", "4019": "siniloan", "4020": "mabitac",
  "4021": "famy", "4022": "santa maria", "4023": "san pedro", "4024": "binan",
  "4025": "cabuyao", "4026": "santa rosa", "4027": "calamba", "4030": "los banos",
  "4032": "luisiana", "4033": "bay",
};

// Geographic codes and historical name from the PSA city/municipality pages and 2020 census.
const santoTomasReference = [
  { code: "0403403003", legacy: "043403003", aliases: ["calabuso", "santo tomas calabuso"] },
  { code: "0403406017", legacy: "043406017", aliases: [] },
  { code: "0403412023", legacy: "043412023", aliases: [] },
];
// https://www.comelec.gov.ph/php-tpls-attachments/2022NLE/POP/LAGUNA.pdf#page=8
// https://lottomatik.pcso.gov.ph/agent-locator/laguna/binan
const santoTomasLandmarks = /\b(?:town and country south\s*ville|south city homes|adelina (?:3|iii)|mercedes homes (?:3|iii)|olivares (?:7|vii|homes south)|south plains (?:1|i)|santo tomas calabuso)\b/;
// Southville 5A is documented in both Langkiwa and Santo Tomas, so it supplies only the city.
const binanSouthville = /\bsouth\s*ville 5\s*a\b/;
const streetAddress = /\b(?:barangay|block|blk|lot|street|saint|purok|sitio|phase|subdivision|subd|village)\b/;
const escapePattern = (value: string) => value.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&");
const containsName = (text: string, name: string) => Boolean(name) && (" " + text + " ").includes(" " + name + " ");

export function createBarangayResolver(master: readonly BarangayMaster[], aliases: readonly VerifiedBarangayAlias[] = []) {
  const names = new Map<string, PreparedBarangay[]>();
  const localities = new Map<string, PreparedBarangay[]>();
  const provinces = new Map<string, PreparedBarangay[]>();
  const codes = new Map<string, PreparedBarangay[]>();
  const aliasesByName = new Map<string, PreparedBarangay[]>();
  const lengths = new Map<number, PreparedBarangay[]>();
  const ids = new Map<number, PreparedBarangay>();
  const regions = new Set<string>();
  for (const entity of master) {
    const clean = normalizeBarangayName(entity.barangayName);
    const locality = normalizeMunicipality(entity.municipality);
    const provinceKey = normalizeGeography(entity.province);
    if (entity.isActive === false || !clean || !locality || !provinceKey) continue;
    const isCarmonaReference = locality === "carmona" && provinceKey === "cavite" &&
      BORDER_CATCHMENT_BARANGAYS.some(reference => normalizeBarangayName(reference.barangayName) === clean);
    const regionKey = normalizeRegion(entity.region || (isCarmonaReference ? "Region IV-A" : undefined));
    const row = {
      ...entity, clean, phonetic: phPhoneticKey(clean), locality, provinceKey, regionKey,
      key: entity.id === undefined ? JSON.stringify([provinceKey, locality, clean]) : String(entity.id),
    };
    addToIndex(names, clean, row);
    addToIndex(localities, locality, row);
    addToIndex(provinces, provinceKey, row);
    addToIndex(lengths, clean.length, row);
    if (entity.id !== undefined) ids.set(entity.id, row);
    if (entity.psgc) {
      const code = entity.psgc.trim();
      addToIndex(codes, code, row);
      // Spreadsheet number cells can drop the leading zero of a 10-digit code.
      if (/^0\d{9}$/.test(code)) addToIndex(codes, code.slice(1), row);
    }
    if (regionKey) regions.add(regionKey);
  }
  for (const alias of aliases) {
    const row = ids.get(alias.barangayRegistryId);
    const name = normalizeBarangayName(alias.aliasName);
    if (name && row && alias.verificationStatus === "verified") addToIndex(aliasesByName, name, row);
  }
  for (const reference of santoTomasReference) {
    for (const row of codes.get(reference.code) ?? []) {
      addToIndex(codes, reference.legacy, row);
      for (const name of reference.aliases) addToIndex(aliasesByName, name, row);
    }
  }
  // The PSA correspondence codes also cover registry rows created before PSGC metadata was populated.
  for (const reference of BORDER_CATCHMENT_BARANGAYS) {
    const name = normalizeBarangayName(reference.barangayName);
    const matching = (names.get(name) ?? []).filter(row =>
      row.locality === normalizeMunicipality(reference.municipality) && row.provinceKey === normalizeGeography(reference.province));
    const official = matching.filter(row => row.psgc === reference.psgc);
    const legacy = matching.filter(row => !row.psgc || row.psgc === reference.correspondenceCode);
    const superseded = new Set(official.length === 1 ? legacy.map(row => row.key) : []);
    if (superseded.size) {
      names.set(name, names.get(name)!.filter(row => !superseded.has(row.key)));
    }
    const rows = official.length ? official : legacy;
    for (const code of [reference.psgc, reference.correspondenceCode, reference.psgc.slice(1), reference.correspondenceCode.slice(1)]) {
      const candidates = [...(codes.get(code) ?? []).filter(row => !superseded.has(row.key)), ...rows];
      if (candidates.length) codes.set(code, [...new Map(candidates.map(row => [row.key, row])).values()]);
    }
  }

  const localityNames = [...localities.keys()].sort((a, b) => b.length - a.length);
  const provinceNames = [...new Set([...provinces.keys(), "batangas", "metro manila"])].sort((a, b) => b.length - a.length);
  const localityPattern = localityNames.map(escapePattern).join("|");
  const provincePattern = provinceNames.map(escapePattern).join("|");
  const cityLabel = localityPattern
    ? new RegExp("\\b(?:(?:city|municipality|town) of (" + localityPattern + ")|(" + localityPattern + ") city)\\b", "g")
    : null;
  const cityProvincePair = localityPattern
    ? new RegExp(`\\b(${localityPattern}) (${provincePattern})\\b`, "g")
    : null;
  const cache = new Map<string, BarangayResolution>();
  function parseAddress(value?: string | null) {
    const segments = (value ?? "").split(/[,;\n]/).map(cleanBarangayText).filter(Boolean);
    const cities = new Set<string>();
    const places = new Set<string>();
    const extractedRegions = new Set<string>();
    const remainder: string[] = [];
    for (const segment of segments) {
      if (cityLabel) {
        for (const match of segment.matchAll(cityLabel)) {
          if (!/\bbarangay $/.test(segment.slice(0, match.index))) cities.add(match[1] ?? match[2]);
        }
      }
      const withoutCityLabel = cityLabel
        ? segment.replace(cityLabel, (_label, prefix, suffix) => prefix ?? suffix)
        : segment;
      // Imports sometimes append region or other fields after the city and province.
      for (const match of cityProvincePair ? withoutCityLabel.matchAll(cityProvincePair) : []) {
        if (/\bbarangay $/.test(withoutCityLabel.slice(0, match.index))) continue;
        cities.add(match[1]);
        places.add(match[2]);
      }
      const geography = withoutCityLabel.replace(/(?:^| )philippines$/, "");
      const postal = geography.match(/^(.*?)\s*(\d{4})$/);
      let part = postal?.[1].trim() ?? geography;
      const labeledPostal = /\b(?:zip|postal)(?: code)?$/.test(part);
      if (labeledPostal) part = part.replace(/(?:^| )(?:zip|postal)(?: code)?$/, "");
      const region = normalizeRegion(part);
      if (regions.has(region)) {
        extractedRegions.add(region);
        continue;
      }
      const province = provinceNames.find(name => part === name || part.endsWith(" " + name));
      if (province) {
        places.add(province);
        part = part.slice(0, -province.length).trim();
      }
      const city = localityNames.find(name => part === name || (name.length > 3 && part.endsWith(" " + name)));
      // A prefixed barangay name can also be a municipality name.
      if (city && part !== "barangay " + city) {
        cities.add(city);
        part = part.slice(0, -city.length).trim();
      }
      if (postal && (labeledPostal || Boolean(province) || Boolean(city) ||
        (!part && segments.length > 1) || names.has(normalizeBarangayName(part)))) {
        const locality = lagunaPostalLocalities[postal[2]];
        if (locality && localities.has(locality)) {
          cities.add(locality);
          places.add("laguna");
        }
      } else if (postal) {
        // Four digits in a street address can be a house number.
        part = geography;
      }
      if (part) remainder.push(part);
    }
    const marked = remainder.filter(part => /(?:^| )barangay /.test(part));
    const reportedBarangay = (marked.at(-1) ?? remainder.at(-1) ?? "").replace(/^.*?\bbarangay /, "");
    let name = normalizeBarangayName(reportedBarangay);
    if (marked.length && !names.has(name) && !aliasesByName.has(name)) {
      const street = reportedBarangay.search(streetAddress);
      const prefix = street > 0 ? normalizeBarangayName(reportedBarangay.slice(0, street)) : "";
      if (names.has(prefix) || aliasesByName.has(prefix)) name = prefix;
    }
    return { cities, places, regions: extractedRegions, name };
  }

  function resolve(input: MinimalScholarRecord, overrideId?: number | null): BarangayResolution {
    const fields = [input.barangay, input.municipality, input.province, input.region, input.barangayCode, input.address, input.iskolarNiKap];
    const cacheKey = JSON.stringify([overrideId, ...fields]);
    const cached = cache.get(cacheKey);
    if (cached) return cached;
    const explicit = normalizeBarangayName(input.barangay ?? "");
    const bareLocalityName = localities.has(normalizeMunicipality(input.barangay)) || provinces.has(normalizeGeography(input.barangay));
    const barangayField = parseAddress(bareLocalityName ? "" : input.barangay);
    const municipalityField = parseAddress(input.municipality);
    const addressField = parseAddress(input.address);
    const sources = [barangayField, municipalityField, addressField];
    const city = normalizeMunicipality(input.municipality);
    const province = normalizeGeography(input.province);
    const region = normalizeRegion(input.region);
    const cities = new Set(sources.flatMap(source => [...source.cities]));
    const provincesEntered = new Set(sources.flatMap(source => [...source.places]));
    const regionsEntered = new Set(sources.flatMap(source => [...source.regions]));
    if (province) provincesEntered.add(province);
    if (region) regionsEntered.add(region);
    // A separately reported province can corroborate a one-edit province typo
    // after an exact barangay and city in the imported municipality field.
    if (!municipalityField.cities.size && explicit && province && provinces.has(province)) {
      const cityAndProvince = cleanBarangayText(input.municipality ?? "").replace(/^barangay /, "");
      const prefix = `${explicit} `;
      const pair = cityAndProvince.startsWith(prefix) ? cityAndProvince.slice(prefix.length).match(/^(.+) (\S+)$/) : null;
      if (pair && !provinceNames.includes(pair[2]) && damerauLevenshtein(pair[2], province) === 1 &&
          (localities.get(pair[1]) ?? []).some(row => row.clean === explicit && row.provinceKey === province)) {
        municipalityField.cities.add(pair[1]);
        cities.add(pair[1]);
      }
    }
    const scholarshipName = /^[01]$/.test(input.iskolarNiKap?.trim() ?? "") ? "" : normalizeBarangayName(input.iskolarNiKap ?? "");
    const structuredBarangay = /[,;\n]/.test(input.barangay ?? "") ||
      (barangayField.name && (barangayField.cities.size > 0 || barangayField.places.size > 0));
    const name = (structuredBarangay ? barangayField.name : explicit) || addressField.name || municipalityField.name || scholarshipName;
    const searchableAddress = [input.barangay, input.address, input.municipality].map(value => cleanBarangayText(value ?? ""));
    const landmark = searchableAddress.some(value => santoTomasLandmarks.test(value));
    const landmarkRows = landmark && (!name || name === "santo tomas" || santoTomasLandmarks.test(name))
      ? codes.get("0403403003") ?? [] : [];
    // A full address imported into the city column can put the city before the barangay.
    if (explicit && !cities.size) {
      for (const row of names.get(explicit) ?? []) {
        if (containsName(searchableAddress[2], row.locality + " " + explicit)) cities.add(row.locality);
      }
    }
    if ((name === "santo tomas" || name === "langkiwa") && localities.has("binan") &&
      searchableAddress.some(value => binanSouthville.test(value))) {
      cities.add("binan");
      provincesEntered.add("laguna");
    }
    for (const row of landmarkRows) {
      cities.add(row.locality);
      provincesEntered.add(row.provinceKey);
    }
    const context = {
      municipality: [...cities].join(" | "),
      province: [...provincesEntered].join(" | "),
      region: [...regionsEntered].join(" | "),
    };
    const finish = (status: ResolutionStatus, method: BarangayResolution["method"], reason: string,
      candidates: Array<{ row: PreparedBarangay; score: number }> = [], entity?: PreparedBarangay) => {
      const result: BarangayResolution = {
        entity: entity ? {
          id: entity.id, key: entity.key, barangayName: entity.barangayName,
          municipality: entity.municipality, province: entity.province, region: entity.region,
          psgc: entity.psgc, latitude: entity.latitude, longitude: entity.longitude,
        } : null,
        status, method, reason, context, normalizedInput: name,
        candidates: candidates.slice(0, 5).map(({ row, score }) => ({
          id: row.id ?? null, name: row.barangayName, municipality: row.municipality, province: row.province, score,
        })),
      };
      if (cache.size >= 4000) cache.clear();
      cache.set(cacheKey, result);
      return result;
    };
    if (overrideId != null) {
      const assigned = ids.get(overrideId);
      if (assigned) return finish("confirmed", "override", "administrative_assignment", [{ row: assigned, score: 1 }], assigned);
    }

    const exactCandidates = [...new Map([...(names.get(name) ?? []), ...(aliasesByName.get(name) ?? []), ...landmarkRows]
      .map(row => [row.key, row])).values()].map(row => ({ row, score: 1 }));
    if (cities.size > 1 || provincesEntered.size > 1 || regionsEntered.size > 1) {
      return finish("unmatched", "context", "conflicting_geography", exactCandidates);
    }
    const municipalityInput = normalizeGeography(input.municipality);
    const legacyMunicipality = searchableAddress[2];
    const addressInMunicipality = streetAddress.test(legacyMunicipality) ||
      containsName(legacyMunicipality, explicit) || landmarkRows.length > 0;
    const unknownMunicipality = municipalityInput && !municipalityField.cities.size &&
      !provinces.has(city) && !addressInMunicipality && (!explicit || municipalityField.name !== explicit);
    if (unknownMunicipality || (context.province && !provinces.has(context.province)) ||
        (context.region && !regions.has(context.region))) {
      return finish("unmatched", "context", "geography_outside_directory", exactCandidates);
    }
    const inScope = (row: PreparedBarangay) => (!context.municipality || row.locality === context.municipality) &&
      (!context.province || row.provinceKey === context.province) && (!context.region || row.regionKey === context.region);
    const match = (rows: PreparedBarangay[], method: BarangayResolution["method"]) => {
      if (!rows.length) return;
      const scoped = [...new Map(rows.filter(inScope).map(row => [row.key, row])).values()];
      const candidates = (scoped.length ? scoped : rows).map(row => ({ row, score: 1 }));
      if (!scoped.length) return finish("unmatched", method, "geography_conflicts_with_candidate", candidates);
      if (scoped.length > 1) return finish("ambiguous", method, "multiple_canonical_candidates", candidates);
      return finish("confirmed", method, "unique_canonical_candidate", candidates, scoped[0]);
    };
    const code = input.barangayCode?.trim().replace(/\.0+$/, "");
    if (code) {
      const coded = codes.get(code) ?? [];
      const named = exactCandidates.filter(candidate => inScope(candidate.row));
      if (coded.length) {
        if (named.length && !named.some(candidate => coded.some(row => row.key === candidate.row.key))) {
          return finish("ambiguous", "identifier", "identifier_conflicts_with_name", named);
        }
        return match(coded, "identifier")!;
      }
      const approved = context.municipality && (aliasesByName.get(name) ?? []).some(inScope);
      if (approved) return match(named.map(candidate => candidate.row), "alias")!;
      return finish("unmatched", "identifier", "unknown_identifier", named);
    }
    if (!name || name.length > 120) return finish("missing_invalid", "none", "missing_or_invalid_barangay");
    const canonicalRows = names.get(name) ?? [];
    const canonicalizedName = canonicalBarangayName(name, context.municipality);
    const reconciledRows = canonicalizedName !== name ? (names.get(canonicalizedName) ?? []).filter(inScope) : [];
    const aliasRows = [...(aliasesByName.get(name) ?? []), ...reconciledRows];
    if (canonicalRows.some(inScope) && aliasRows.some(alias => inScope(alias) && !canonicalRows.some(row => row.key === alias.key))) {
      return match([...canonicalRows, ...aliasRows], "context")!;
    }
    const exact = match(canonicalRows, "exact");
    if (exact && exact.reason !== "geography_conflicts_with_candidate") return exact;
    const alias = match(aliasRows, "alias");
    if (alias && alias.reason !== "geography_conflicts_with_candidate") return alias;
    if (exact || alias) return exact ?? alias!;
    if (landmarkRows.length && (!name || santoTomasLandmarks.test(name))) {
      return match(landmarkRows, "context")!;
    }
    if (municipalityInput && !municipalityField.cities.size && municipalityField.name === explicit) {
      return finish("unmatched", "context", "barangay_repeated_in_municipality");
    }

    const phonetic = phPhoneticKey(name);
    const universe = context.municipality ? localities.get(context.municipality) ?? []
      : context.province ? provinces.get(context.province) ?? []
      : [-2, -1, 0, 1, 2].flatMap(delta => lengths.get(name.length + delta) ?? []);
    const ranked = universe.filter(row => inScope(row) && row.clean.length >= 4 &&
      Math.abs(row.clean.length - name.length) <= 2 && sameNumberedIdentity(name, row.clean))
      .map(row => {
        const distance = damerauLevenshtein(name, row.clean);
        const score = 1 - distance / Math.max(name.length, row.clean.length);
        const sound = stringSimilarity(phonetic, row.phonetic);
        return { row, distance, score: sound === 1 && score >= 0.72 ? Math.max(score, 0.92) : Math.max(score, score * 0.65 + sound * 0.35) };
      })
      .filter(item => item.distance <= 2 && item.score >= 0.65)
      .sort((a, b) => b.score - a.score || a.row.key.localeCompare(b.row.key));
    const [best, runnerUp] = ranked;
    if (!best) return finish("unmatched", "fuzzy", "no_candidate");
    if (runnerUp && best.score - runnerUp.score < 0.05) return finish("ambiguous", "fuzzy", "competing_similarity_scores", ranked);
    if (best.score >= 0.8 && (context.municipality || best.distance === 1)) {
      return finish("high_confidence", "fuzzy", "bounded_edit_distance", ranked, best.row);
    }
    return finish("low_confidence", "fuzzy", "similarity_below_assignment_policy", ranked);
  }
  return resolve;
}

const indexCache = new WeakMap<readonly BarangayMaster[], ReturnType<typeof createBarangayResolver>>();
const emptyDirectory: BarangayMaster[] = [];

export function explainBarangayResolution(input: MinimalScholarRecord, master: readonly BarangayMaster[] = emptyDirectory) {
  let resolver = indexCache.get(master);
  if (!resolver) {
    resolver = createBarangayResolver(master);
    indexCache.set(master, resolver);
  }
  return resolver(input);
}

export function resolveScholarBarangay(input: MinimalScholarRecord, master: readonly BarangayMaster[] = emptyDirectory) {
  return explainBarangayResolution(input, master).entity;
}
