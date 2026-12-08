import { cleanRawText } from "./textNormalization";

export type ResolutionStatus = "confirmed" | "high_confidence" | "ambiguous" | "low_confidence" | "unmatched" | "missing_invalid";

export interface ResolutionCandidate {
  id: number | null;
  name: string;
  municipality: string | null;
  province: string | null;
  score: number;
}

export function normalizeGeography(value?: string | null): string {
  const clean = cleanRawText(value ?? "").toLowerCase().replace(/^province (?:of )?/, "");
  return /^(unknown|none|null|undefined|n a|na|not provided)$/.test(clean) ? "" : clean;
}

export function normalizeRegion(value?: string | null): string {
  const region = normalizeGeography(value).replace(/^region /, "");
  return /^(?:iv a|4 a|4a|calabarzon)$/.test(region) ? "calabarzon" : region;
}

const romanNumbers: Record<string, string> = {
  i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9", x: "10",
};

export function normalizeTrailingNumber(name: string): string {
  return name.replace(/\b(i|ii|iii|iv|v|vi|vii|viii|ix|x)$/i, numeral => romanNumbers[numeral.toLowerCase()]);
}

export function sameNumberedIdentity(a: string, b: string): boolean {
  const signature = (name: string) => (name.match(/\d+/g) ?? []).join(" ");
  return signature(a) === signature(b);
}

export function addToIndex<K, V>(index: Map<K, V[]>, key: K, value: V) {
  const bucket = index.get(key);
  if (bucket) bucket.push(value);
  else index.set(key, [value]);
}
