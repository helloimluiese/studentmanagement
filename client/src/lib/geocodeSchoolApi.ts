import { api, type GeocodeSchoolResponse } from "@shared/routes";

export interface GeocodeSchoolRequest {
  schoolName: string;
  registryId?: number;
  municipality?: string | null;
  province?: string | null;
}

function readErrorMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === "object" && "message" in payload) {
    const message = (payload as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message.trim();
  }
  return fallback;
}

/** Build a clean JSON body — omits empty municipality so the API can do name-only lookup. */
export function buildGeocodeRequestBody(input: GeocodeSchoolRequest): { name: string; registryId?: number; municipality?: string; province?: string } {
  const name = input.schoolName?.trim() ?? "";
  if (name.length < 2) {
    throw new Error("School name is required");
  }

  const municipality = input.municipality?.trim();
  const body: { name: string; registryId?: number; municipality?: string; province?: string } = { name };
  if (input.registryId !== undefined) body.registryId = input.registryId;
  if (municipality) body.municipality = municipality;
  if (input.province?.trim()) body.province = input.province.trim();
  return body;
}

/**
 * Server-side matching proxy using local database and JSON Master Directory.
 * Returns null on 404 (no match) instead of throwing.
 */
export async function requestGeocodeSchool(
  input: GeocodeSchoolRequest,
): Promise<GeocodeSchoolResponse | null> {
  const body = buildGeocodeRequestBody(input);

  const response = await fetch(api.geocode.school.path, {
    method: api.geocode.school.method,
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  });

  const payload: unknown = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message = readErrorMessage(payload, "Unable to geolocate school.");
    console.warn("[geocode]", response.status, message, { body });
    if (response.status === 404) return null;
    throw new Error(message);
  }

  if (payload && typeof payload === "object" && (payload as { success?: boolean }).success === false) {
    const message = readErrorMessage(payload, "Unable to geolocate school.");
    console.warn("[geocode] rejected:", message, { body });
    throw new Error(message);
  }

  return api.geocode.school.responses[200].parse(payload);
}

/** Same as requestGeocodeSchool but always throws on failure (manual geolocate flows). */
export async function requestGeocodeSchoolOrThrow(
  input: GeocodeSchoolRequest,
): Promise<GeocodeSchoolResponse> {
  const result = await requestGeocodeSchool(input);
  if (!result) {
    throw new Error("No verified pin found. Check the school name and location, or enter coordinates manually.");
  }
  return result;
}
