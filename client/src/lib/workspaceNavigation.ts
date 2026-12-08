import { canAccessStaffPage, type StaffPage, type WorkspaceAccess } from "@shared/staffAccess";

export const workspaceTitle = "Student Mapping & Enrollment";

export type WorkspacePanel = "overview" | "map" | "students" | "scholars" | "referrals" | "analytics" | "registry" | "unmapped" | "data" | "archives" | "settings" | "targets" | "staging" | "aliases";
export type WorkspaceArea = "Operations" | "Analysis" | "Configuration";

export type Destination = {
  path: string;
  label: string;
  panel: WorkspacePanel;
  area: WorkspaceArea;
  primary?: boolean;
  admin?: boolean;
  staffPage?: StaffPage;
  section?: string;
};

export const workspaceDestinations: readonly Destination[] = [
  { path: "/dashboard", label: "Dashboard", panel: "overview", area: "Operations", primary: true, admin: true, staffPage: "dashboard" },
  { path: "/students", label: "Students", panel: "students", area: "Operations", primary: true, staffPage: "students" },
  { path: "/scholars", label: "Scholars", panel: "scholars", area: "Operations", primary: true, admin: true, staffPage: "scholars" },
  { path: "/referrals", label: "Referrals", panel: "referrals", area: "Operations", primary: true, admin: true },
  { path: "/map", label: "Map", panel: "map", area: "Analysis", primary: true, staffPage: "map" },
  { path: "/analytics", label: "Analytics", panel: "analytics", area: "Analysis", primary: true, staffPage: "analytics" },
  { path: "/data", label: "Data sources", panel: "data", area: "Operations", primary: true, admin: true, section: "sources" },
  { path: "/data/staging", label: "Staged imports", panel: "staging", area: "Operations", admin: true },
  { path: "/data/review", label: "Location review", panel: "unmapped", area: "Operations", admin: true },
  { path: "/data/schools", label: "School directory", panel: "registry", area: "Operations", admin: true, section: "schools" },
  { path: "/data/barangays", label: "Barangay registry", panel: "registry", area: "Operations", admin: true, section: "barangays" },
  { path: "/data/aliases", label: "Saved spellings", panel: "aliases", area: "Operations", admin: true },
  { path: "/data/sync", label: "Sync feed", panel: "data", area: "Operations", admin: true, section: "live-feed" },
  { path: "/data/imports", label: "Import history", panel: "data", area: "Operations", admin: true, section: "import-logs" },
  { path: "/data/archives", label: "Archives", panel: "archives", area: "Operations", admin: true },
  { path: "/data/maintenance", label: "Maintenance", panel: "data", area: "Operations", admin: true, section: "maintenance" },
  { path: "/settings", label: "Settings", panel: "settings", area: "Configuration", primary: true, section: "map", staffPage: "map-settings" },
  { path: "/settings/appearance", label: "Personalization", panel: "settings", area: "Configuration", section: "personalization", staffPage: "personalization" },
  { path: "/settings/accounts", label: "Accounts", panel: "settings", area: "Configuration", admin: true, section: "admins" },
  { path: "/settings/departments", label: "Departments", panel: "targets", area: "Configuration", admin: true },
];

const aliases: Readonly<Record<string, string>> = {
  "/admin": "/dashboard",
  "/admin/students": "/students",
  "/admin/scholars": "/scholars",
  "/admin/unmapped": "/data/review",
  "/admin/registry": "/data/schools",
  "/admin/data": "/data",
  "/admin/archives": "/data/archives",
  "/admin/settings": "/settings",
};

export function findDestination(path: string) {
  const normalized = path.replace(/\/$/, "") || "/";
  return workspaceDestinations.find(item => item.path === (aliases[normalized] ?? normalized));
}

export function canOpenDestination(destination: Destination, access: WorkspaceAccess) {
  if (access.role === "staff" && destination.staffPage) return canAccessStaffPage(access, destination.staffPage);
  return !destination.admin || access.role === "admin";
}

export function landingPath(access: WorkspaceAccess) {
  if (access.role !== "staff") return access.role === "admin" ? "/dashboard" : "/map";
  const students = findDestination("/students")!;
  if (canOpenDestination(students, access)) return students.path;
  return workspaceDestinations.find(destination => canOpenDestination(destination, access))?.path ?? "/";
}
