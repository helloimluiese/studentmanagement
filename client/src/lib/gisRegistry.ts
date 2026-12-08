import type { QueryClient } from "@tanstack/react-query";
import type { barangayRegistry, SchoolRegistry } from "@shared/schema";
import { api } from "@shared/routes";
import { hasCoordinates } from "@shared/schoolRegistry";
import { apiRequest } from "@/lib/queryClient";

export type RegistryDimension = "school" | "barangay";
export type BarangayRecord = typeof barangayRegistry.$inferSelect;
export const barangayRegistryQueryKey = ["/api/barangay-registry"] as const;
export const resolutionReviewQueryKey = ["/api/admin/gis/resolution"] as const;

export async function saveVerifiedPin(dimension: RegistryDimension, id: number) {
  const base = dimension === "school" ? api.schoolRegistry.list.path : barangayRegistryQueryKey[0];
  const response = await apiRequest("POST", `${base}/${id}/geocode`);
  const row: SchoolRegistry | BarangayRecord = await response.json();
  if (!hasCoordinates(row)) throw new Error("The location has no saved pin. Try entering coordinates manually.");
  return row;
}

export async function refreshRegistryMapping(queryClient: QueryClient, dimension: RegistryDimension) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: dimension === "school" ? [api.schoolRegistry.list.path] : barangayRegistryQueryKey }),
    queryClient.invalidateQueries({ queryKey: [api.gis.processedStudents.path] }),
    queryClient.invalidateQueries({ queryKey: [api.gis.mapData.path] }),
    queryClient.invalidateQueries({ queryKey: [api.gis.overview.path] }),
    queryClient.invalidateQueries({ queryKey: resolutionReviewQueryKey }),
  ]);
}
