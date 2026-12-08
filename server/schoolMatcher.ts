import Fuse from "fuse.js";
import { normalizeMunicipality, normalizeSchoolName } from "@shared/schoolRegistry";
import { cleanRawText, computeTypoSimilarity, damerauLevenshtein } from "@shared/textNormalization";
import { addToIndex, normalizeGeography, normalizeTrailingNumber, sameNumberedIdentity, type ResolutionStatus } from "@shared/entityResolution";
import type { SchoolRegistry, SchoolAlias } from "@shared/schema";

export type MatchResult = {
  status: "matched" | "unmatched" | "suggested";
  school: SchoolRegistry | null;
  suggestions?: SchoolRegistry[];
  matchType?: "identifier" | "exact" | "alias" | "normalized" | "historical" | "address" | "municipality" | "province" | "program" | "fuzzy" | "acronym" | "override";
  confidence?: number;
  resolutionStatus?: ResolutionStatus;
  reason?: string;
  normalizedInput?: string;
  candidateScores?: Array<{ id: number; score: number }>;
};

export interface SchoolMatchContext {
  schoolId?: string | null;
  schoolRegistryId?: number | null;
  schoolMunicipality?: string | null;
  schoolProvince?: string | null;
  address?: string | null;
  municipality?: string | null;
  province?: string | null;
  program?: string | null;
}

const trigrams = (value: string) => new Set(Array.from({ length: Math.max(0, value.length - 2) }, (_, i) => value.slice(i, i + 3)));
const nameKey = (name: string) => normalizeTrailingNumber(normalizeSchoolName(name));
const schoolCodeKey = (value?: string | null) => {
  const code = value?.trim().toLowerCase() ?? "";
  return code.match(/^(?:deped[\s-]?)?(\d{6})(?:\.0+)?$/)?.[1] ?? code;
};
const explicitCampus = (name: string) => /\b(?:campus|branch)\b/i.test(cleanRawText(name));
const campusIdentity = (name: string) => {
  const tokens = cleanRawText(name).toLowerCase().split(" ");
  return tokens.filter(word => /^(main|annex|extension|standalone)$/.test(word)).sort().join(" ");
};

export class SchoolMatchingEngine {
  private readonly ids = new Map<number, SchoolRegistry>();
  private readonly officialIds = new Map<string, SchoolRegistry[]>();
  private readonly normalizedMap = new Map<string, SchoolRegistry[]>();
  private readonly aliasMap = new Map<string, SchoolRegistry[]>();
  private readonly acronymMap = new Map<string, SchoolRegistry[]>();
  private readonly trigramIndex = new Map<string, SchoolRegistry[]>();
  private readonly keys = new Map<number, string>();
  private readonly resultCache = new Map<string, MatchResult>();
  private readonly fuse: Fuse<SchoolRegistry>;

  constructor(schools: SchoolRegistry[], aliases: SchoolAlias[]) {
    schools = schools.filter(school => school.isActive !== false && !school.deletedAt && school.schoolType?.toLowerCase() !== "barangay");
    for (const school of schools) {
      this.ids.set(school.id, school);
      const code = schoolCodeKey(school.schoolId);
      if (code) addToIndex(this.officialIds, code, school);
      const key = nameKey(school.schoolName);
      this.keys.set(school.id, key);
      if (key) addToIndex(this.normalizedMap, key, school);
      for (const gram of trigrams(key)) addToIndex(this.trigramIndex, gram, school);
      const words = cleanRawText(school.schoolName).split(" ");
      const initials = (tokens: string[]) => tokens.map(word => word[0]).join("").toUpperCase();
      const acronyms = new Set([initials(words), initials(words.filter(word =>
        !/^(of|the|and|in|at|for|to|on|de|del|dela|la|ng|sa|inc|campus|branch)$/i.test(word)))]);
      for (const acronym of acronyms) if (acronym.length >= 2) addToIndex(this.acronymMap, acronym, school);
    }
    for (const alias of aliases) {
      const school = this.ids.get(alias.schoolRegistryId);
      const key = nameKey(alias.aliasName);
      if (school && key && alias.confidence === 100 && alias.verificationStatus === "verified") {
        addToIndex(this.aliasMap, key, school);
      }
    }
    this.fuse = new Fuse(schools, { keys: ["schoolName", "normalizedSchoolName"], threshold: 0.4, minMatchCharLength: 3 });
  }

  public suggestions(query: string, limit = 5): SchoolRegistry[] {
    return query ? this.fuse.search(query, { limit }).map(result => result.item) : [];
  }

  public async matchAsync(rawName: string, context?: SchoolMatchContext): Promise<MatchResult> {
    return this.match(rawName, context);
  }

  public match(rawName: string, context: SchoolMatchContext = {}): MatchResult {
    const municipality = normalizeMunicipality(context.schoolMunicipality);
    const province = normalizeGeography(context.schoolProvince);
    const key = nameKey(rawName);
    const cacheKey = JSON.stringify([rawName.trim(), municipality, province, context.schoolRegistryId, context.schoolId]);
    const cached = this.resultCache.get(cacheKey);
    if (cached) return cached;
    const inScope = (school: SchoolRegistry) => (!municipality || normalizeMunicipality(school.municipality) === municipality) &&
      (!province || normalizeGeography(school.province) === province);
    const finish = (resolutionStatus: ResolutionStatus, reason: string, matchType?: MatchResult["matchType"],
      ranked: Array<{ school: SchoolRegistry; score: number }> = []): MatchResult => {
      const matched = resolutionStatus === "confirmed" || resolutionStatus === "high_confidence";
      const result: MatchResult = {
        status: matched ? "matched" : ranked.length ? "suggested" : "unmatched",
        school: matched ? ranked[0].school : null, matchType, resolutionStatus, reason, normalizedInput: key,
        confidence: ranked[0]?.score,
        suggestions: matched ? undefined : ranked.slice(0, 5).map(item => item.school),
        candidateScores: ranked.slice(0, 5).map(item => ({ id: item.school.id, score: item.score })),
      };
      if (this.resultCache.size >= 4000) this.resultCache.clear();
      this.resultCache.set(cacheKey, result);
      return result;
    };
    const deterministic = (rows: SchoolRegistry[], method: MatchResult["matchType"]) => {
      const unique = [...new Map(rows.map(school => [school.id, school])).values()].sort((a, b) => a.id - b.id);
      const scoped = unique.filter(inScope);
      if (!scoped.length) return finish("unmatched", unique.length ? "conflicting_school_geography" : "unknown_identifier",
        method, unique.map(school => ({ school, score: 100 })));
      const ranked = scoped.map(school => ({ school, score: 100 }));
      return scoped.length === 1 ? finish("confirmed", "unique_canonical_candidate", method, ranked)
        : finish("ambiguous", "multiple_canonical_candidates", method, ranked);
    };

    if (context.schoolRegistryId != null || context.schoolId?.trim()) {
      const internal = context.schoolRegistryId != null ? this.ids.get(context.schoolRegistryId) : undefined;
      const official = this.officialIds.get(schoolCodeKey(context.schoolId)) ?? [];
      const rows = context.schoolRegistryId == null ? official
        : internal && (!context.schoolId?.trim() || official.some(school => school.id === internal.id)) ? [internal] : [];
      if (context.schoolRegistryId == null && !rows.length && key) {
        const byName = this.match(rawName, { ...context, schoolId: null });
        const ranked = (byName.candidateScores ?? []).flatMap(({ id, score }) => {
          const school = this.ids.get(id);
          return school ? [{ school, score }] : [];
        });
        if (municipality && byName.school && byName.matchType === "alias") {
          return finish("confirmed", "verified_alias_with_locality", "alias", ranked);
        }
        return finish(ranked.length ? "low_confidence" : "unmatched", "unknown_identifier", "identifier", ranked);
      }
      const named = context.schoolRegistryId == null && rows.length ? (this.normalizedMap.get(key) ?? []).filter(inScope) : [];
      if (named.length && !named.some(school => rows.some(row => row.id === school.id))) {
        return finish("ambiguous", "identifier_conflicts_with_name", "identifier", named.map(school => ({ school, score: 100 })));
      }
      return deterministic(rows, "identifier");
    }
    if (!key || key.length > 250 || /^(?:NONE|UNKNOWN|NA|N A|NULL|NOT APPLICABLE|NO PREVIOUS SCHOOL)$/.test(key)) {
      return finish("missing_invalid", "missing_or_invalid_school");
    }
    const campus = explicitCampus(rawName);
    const canonical = this.normalizedMap.get(key)?.filter(school => !campus || explicitCampus(school.schoolName));
    if (canonical?.length) {
      const exact = canonical.length === 1 && cleanRawText(canonical[0].schoolName).toLowerCase() === cleanRawText(rawName).toLowerCase();
      return deterministic(canonical, exact ? "exact" : "normalized");
    }
    const aliases = this.aliasMap.get(key);
    if (aliases?.length) return deterministic(aliases, "alias");

    const parts = cleanRawText(rawName).trim().split(" ");
    const initials = parts[0]?.toUpperCase();
    const branch = normalizeMunicipality(parts.slice(1).join(" "));
    const acronym = this.acronymMap.get(initials) ?? [];
    const branchMatches = acronym.filter(school => inScope(school) &&
      (!branch || normalizeMunicipality(school.municipality) === branch ||
        (" " + cleanRawText(school.schoolName).toLowerCase() + " ").includes(" " + branch + " ")));
    if (acronym.length && (parts.length === 1 || branchMatches.length)) {
      const choices = branchMatches.map(school => ({ school, score: 85 }));
      if (choices.length === 1 && (municipality || branch)) return finish("high_confidence", "acronym_with_locality", "acronym", choices);
      if (choices.length) return finish(choices.length > 1 ? "ambiguous" : "low_confidence", "acronym_requires_verification", "acronym", choices);
      return finish("unmatched", "conflicting_school_geography", "acronym");
    }

    const overlaps = new Map<SchoolRegistry, number>();
    const grams = trigrams(key);
    for (const gram of grams) for (const school of this.trigramIndex.get(gram) ?? []) {
      overlaps.set(school, (overlaps.get(school) ?? 0) + 1);
    }
    const qualifier = campusIdentity(rawName);
    const ranked = [...overlaps].filter(([school, common]) => {
      const candidateKey = this.keys.get(school.id)!;
      return inScope(school) && sameNumberedIdentity(key, candidateKey) && qualifier === campusIdentity(school.schoolName) &&
        (!campus || explicitCampus(school.schoolName)) &&
        common >= Math.max(1, Math.floor(grams.size / 5)) &&
        Math.abs(candidateKey.length - key.length) <= Math.max(3, Math.ceil(key.length * 0.25));
    }).map(([school]) => ({ school, score: Math.round(computeTypoSimilarity(key, this.keys.get(school.id)!) * 100) }))
      .filter(item => item.score >= 65)
      .sort((a, b) => b.score - a.score || a.school.id - b.school.id);
    const [best, runnerUp] = ranked;
    if (!best) return finish("unmatched", "no_candidate", "fuzzy");
    if (runnerUp && best.score - runnerUp.score < 5) return finish("ambiguous", "competing_similarity_scores", "fuzzy", ranked);
    if (best.score >= 82) return finish("high_confidence", "bounded_name_similarity", "fuzzy", ranked);
    if (municipality && province && key.length >= 5 && best.score >= 80 &&
      (!runnerUp || best.score - runnerUp.score >= 10) &&
      damerauLevenshtein(key, this.keys.get(best.school.id)!) === 1) {
      return finish("high_confidence", "single_edit_confirmed_locality", "fuzzy", ranked);
    }
    return finish("low_confidence", "similarity_below_assignment_policy", "fuzzy", ranked);
  }
}
