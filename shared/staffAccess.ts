export const staffPageLabels = {
  dashboard: "Dashboard",
  students: "Students",
  scholars: "Scholars",
  map: "Map",
  analytics: "Analytics",
  "map-settings": "Map settings",
  personalization: "Personalization",
} as const;

export type StaffPage = keyof typeof staffPageLabels;
export const staffPages = Object.keys(staffPageLabels) as StaffPage[];
export const defaultStaffPages: readonly StaffPage[] = ["students", "map", "analytics", "map-settings", "personalization"];
export type WorkspaceAccess = { role: string; staffPages?: StaffPage[] | null };

export function canAccessStaffPage(user: WorkspaceAccess, page: StaffPage) {
  return user.role !== "staff" || (user.staffPages ?? defaultStaffPages).includes(page);
}
