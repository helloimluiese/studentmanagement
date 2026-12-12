import { useId, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearch } from "wouter";
import { OperationsOverview } from "./OperationsOverview";
import { SavedLocationAliases } from "./SavedLocationAliases";
import { Link } from "wouter";
import { PageHeader, PageSkeleton, PageState } from "@/components/ui/workspace-page";
import { AlertCircle, Archive, CheckCircle2, ChevronLeft, Columns3, Download, Edit, Ellipsis, Eye, ListFilter, Loader2, MapPin, RotateCcw, Sparkles, Trash2, UserMinus } from "lucide-react";
import { UnmappedSmartMapperModal } from "./UnmappedSmartMapperModal";
import type { Import, SchoolRegistry as School, StudentProcessed } from "@shared/schema";
import { hasCoordinates } from "@shared/schoolRegistry";
import { GEO_BOUNDS, isStudentActive } from "@shared/constants";
import { ALL_PROGRAM_FILTER, getFullCatalog, setDynamicCatalog, normalizeStudentProgramValue, recognizeProgram } from "@shared/programIntelligence";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Checkbox } from "@/components/ui/checkbox";
import { TableToolbar } from "@/components/ui/table-toolbar";
import { cn } from "@/lib/utils";
import { EntityResolutionReview, type UnmappedFilter } from "./EntityResolutionReview";
import { resolutionReviewQueryKey } from "@/lib/gisRegistry";
import { DepartmentManagementWorkspace } from "./DepartmentManagementWorkspace";
import { useAuth } from "@/hooks/use-auth";
import { ThemeToggle } from "./ThemeToggle";
import { AdminAccountsSettings } from "./AdminAccountsSettings";
import { AdminThemeSettings } from "./AdminThemeSettings";
import { AdminScholarManagement } from "./AdminScholarManagement";
import { AdminBarangayRegistry } from "./AdminBarangayRegistry";

export type AdminPortalSection = "overview" | "students" | "scholars" | "feed" | "queue" | "registry" | "import-logs" | "data" | "unmapped" | "targets" | "settings" | "archives" | "aliases";
type PortalStudent = StudentProcessed & { resolvedSchoolRegistryId?: number | null; resolvedBarangayRegistryId?: number | null };
const studentColumns = [
  { id: "college", label: "College / department" },
  { id: "program", label: "Program" },
  { id: "track", label: "Track" },
  { id: "year", label: "Year level" },
  { id: "school", label: "Last school attended" },
  { id: "municipality", label: "Residence municipality" },
  { id: "status", label: "Status" },
  { id: "date", label: "Enrollment date" },
] as const;
type StudentColumn = (typeof studentColumns)[number]["id"];
const studentColumnKey = "trimex-gis-core:student-table-columns";
const defaultStudentColumns: StudentColumn[] = ["program", "status"];

function getStudentColumns(): StudentColumn[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(studentColumnKey) ?? "null");
    if (Array.isArray(stored)) return studentColumns.filter(column => stored.includes(column.id)).map(column => column.id);
  } catch {
    // The default columns are still available when storage is unavailable.
  }
  return defaultStudentColumns;
}

export interface AdminPortalWorkspaceProps {
  section: AdminPortalSection;
  onSectionChange: (section: AdminPortalSection, subsection?: string) => void;
  subsection?: string;
  overviewUnavailable?: boolean;
  retryOverview?: () => void;
  retryStudents?: () => void;
  schools: School[];
  processedStudents: PortalStudent[];
  studentDataMessage?: string;
  studentsLoading?: boolean;
  gisOverview?: {
    totalStudentsSynced: number;
    freshmenCount: number;
    transfereeCount: number;
    verifiedSchools: number;
    unmappedSchools: number;
  } | null;
  importLogs: Import[];
  importLogsLoading?: boolean;
  retryImportLogs?: () => void;
  schoolsUpdatedAt: number;
  duplicateIds: Set<number>;
  renderGisWorkspaceSettings?: () => ReactNode;
  renderPersonalization?: () => ReactNode;
  renderIntegrationControls?: () => ReactNode;
  renderSchoolRegistry: () => ReactNode;
  onEditSchool: (school: School) => void;
}

type StudentEditDraft = {
  studentNumber: string;
  fullName: string;
  course: string;
  lastSchoolName: string;
  lastSchoolType: string;
  municipality: string;
  province: string;
  yearLevel: string;
  enrollmentStatus: string;
  enrollmentDate: string;
};

function formatSyncTime(ts: number): string {
  if (!ts) return "—";
  return new Date(ts).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
}

export function AdminPortalWorkspace({
  section,
  onSectionChange,
  subsection,
  overviewUnavailable,
  retryOverview,
  retryStudents,
  schools,
  processedStudents,
  studentDataMessage,
  studentsLoading,
  gisOverview,
  importLogs,
  importLogsLoading,
  retryImportLogs,
  schoolsUpdatedAt,
  duplicateIds,
  renderGisWorkspaceSettings,
  renderPersonalization,
  renderIntegrationControls,
  renderSchoolRegistry,
  onEditSchool,
}: AdminPortalWorkspaceProps) {
  const settingsPanel = subsection ?? "map";
  const dataTab = subsection ?? "sources";
  const registryTab = subsection ?? "schools";
  const reviewParams = new URLSearchParams(useSearch());
  const reviewLocation = reviewParams.get("location");
  const reviewIssue = reviewParams.get("issue");
  const [barangayEditId, setBarangayEditId] = useState<number>();
  const [initialReviewDimension, setInitialReviewDimension] = useState<"school" | "barangay">("school");
  const [initialReviewSearch, setInitialReviewSearch] = useState("");
  const [initialReviewIssue, setInitialReviewIssue] = useState<UnmappedFilter>("match");
  const { toast } = useToast();
  const { user } = useAuth();
  const isStaff = user?.role !== "admin";
  const canMarkDropped = user?.role === "admin" || user?.role === "staff";

  const [feedSearch, setFeedSearch] = useState("");
  const [feedSelected, setFeedSelected] = useState<Set<number>>(new Set());
  const [isDeletingFeed, setIsDeletingFeed] = useState(false);

  const [studentSearch, setStudentSearch] = useState("");
  const [showStudentFilters, setShowStudentFilters] = useState(false);
  const [shownStudentColumns, setShownStudentColumns] = useState(getStudentColumns);
  const visibleStudentColumns = studentColumns.filter(column => shownStudentColumns.includes(column.id));
  const saveStudentColumns = (columns: StudentColumn[]) => {
    setShownStudentColumns(columns);
    try { localStorage.setItem(studentColumnKey, JSON.stringify(columns)); } catch { /* Keep the current view. */ }
  };
  const [studentSelected, setStudentSelected] = useState<Set<number>>(new Set());
  const [studentCollegeFilter, setStudentCollegeFilter] = useState(ALL_PROGRAM_FILTER);
  const [studentProgramFilter, setStudentProgramFilter] = useState(ALL_PROGRAM_FILTER);
  const [studentTrackFilter, setStudentTrackFilter] = useState(ALL_PROGRAM_FILTER);
  const [studentYearFilter, setStudentYearFilter] = useState(ALL_PROGRAM_FILTER);
  const [studentMunicipalityFilter, setStudentMunicipalityFilter] = useState(ALL_PROGRAM_FILTER);
  const [studentStatusFilter, setStudentStatusFilter] = useState(ALL_PROGRAM_FILTER);
  const [studentMappingFilter, setStudentMappingFilter] = useState(ALL_PROGRAM_FILTER);
  const [studentSort, setStudentSort] = useState("Newest");
  const activeStudentFilters = [studentCollegeFilter, studentProgramFilter, studentTrackFilter, studentYearFilter,
    studentMunicipalityFilter, studentStatusFilter, studentMappingFilter].filter(value => value !== ALL_PROGRAM_FILTER).length;
  const [studentPage, setStudentPage] = useState(1);
  const [isStudentBulkAction, setIsStudentBulkAction] = useState(false);
  const [viewingStudent, setViewingStudent] = useState<StudentProcessed | null>(null);
  const [editingStudent, setEditingStudent] = useState<StudentProcessed | null>(null);
  const [studentEditDraft, setStudentEditDraft] = useState<StudentEditDraft | null>(null);
  const [savingStudent, setSavingStudent] = useState(false);

  const [logsSearch, setLogsSearch] = useState("");
  const [logsSelected, setLogsSelected] = useState<Set<number>>(new Set());
  const [isDeletingLogs, setIsDeletingLogs] = useState(false);

  const [selectedArchiveFolder, setSelectedArchiveFolder] = useState<string | null>(null);
  const [smartMapperOpen, setSmartMapperOpen] = useState(false);
  const [smartMapperFocusSchool, setSmartMapperFocusSchool] = useState<string | null>(null);

  const openSmartMapper = (schoolName?: string | null) => {
    setSmartMapperFocusSchool(schoolName?.trim() || null);
    setSmartMapperOpen(true);
  };
  const openSchoolReview = (name = "", issue: UnmappedFilter = "match") => {
    setInitialReviewDimension("school");
    setInitialReviewSearch(name.slice(0, 120));
    setInitialReviewIssue(issue);
    onSectionChange("unmapped");
  };

  const [passwordPrompt, setPasswordPrompt] = useState<{
    isOpen: boolean;
    title: string;
    description: string;
    action: (() => void) | null;
  }>({
    isOpen: false,
    title: "",
    description: "",
    action: null
  });
  const [adminPassword, setAdminPassword] = useState("");
  const [isVerifyingPassword, setIsVerifyingPassword] = useState(false);

  const confirmWithPassword = async () => {
    if (!passwordPrompt.action) return;
    setIsVerifyingPassword(true);
    try {
      const res = await apiRequest("POST", "/api/admin/verify-password", { password: adminPassword });
      if (!res.ok) throw new Error("Verification failed");
      const data = await res.json();
      if (!data.success) throw new Error(data.message || "Invalid password");

      passwordPrompt.action();

      setPasswordPrompt({ isOpen: false, title: "", description: "", action: null });
      setAdminPassword("");
    } catch (e) {
      toast({ title: "Verification Failed", description: "Incorrect admin password.", variant: "destructive" });
    } finally {
      setIsVerifyingPassword(false);
    }
  };

  const deleteFeed = async () => {
    try {
      setIsDeletingFeed(true);
      const res = await apiRequest("POST", "/api/students/processed/batch-delete", { ids: Array.from(feedSelected) });
      const data = await res.json();
      if (data.success) {
        toast({ title: "Success", description: data.message });
        setFeedSelected(new Set());
        void queryClient.invalidateQueries({ queryKey: ["/api/gis/overview"] });
        void queryClient.invalidateQueries({ queryKey: ["/api/students/processed"] });
      } else {
        toast({ title: "Delete Error", description: data.message, variant: "destructive" });
      }
    } catch (e) {
      toast({ title: "Delete Failed", description: String(e), variant: "destructive" });
    } finally {
      setIsDeletingFeed(false);
    }
  };

  const refreshStudentManagement = () => {
    void queryClient.invalidateQueries({ queryKey: ["/api/gis/overview"] });
    void queryClient.invalidateQueries({ queryKey: ["/api/students/processed"] });
    void queryClient.invalidateQueries({ queryKey: ["/api/schoolRegistry"] });
  };

  const updateSelectedStudentStatus = async (status: string) => {
    try {
      setIsStudentBulkAction(true);
      const res = await apiRequest("POST", "/api/students/processed/batch-status", {
        ids: Array.from(studentSelected),
        enrollmentStatus: status,
      });
      const data = await res.json();
      if (data.success) {
        toast({ title: "Students updated", description: data.message });
        setStudentSelected(new Set());
        refreshStudentManagement();
      } else {
        toast({ title: "Update failed", description: data.message, variant: "destructive" });
      }
    } catch (e) {
      toast({ title: "Update failed", description: String(e), variant: "destructive" });
    } finally {
      setIsStudentBulkAction(false);
    }
  };

  const updateStudentStatusByIds = async (ids: number[], status: string) => {
    try {
      setIsStudentBulkAction(true);
      const res = await apiRequest("POST", "/api/students/processed/batch-status", {
        ids,
        enrollmentStatus: status,
      });
      const data = await res.json();
      if (data.success) {
        toast({ title: "Student updated", description: data.message });
        refreshStudentManagement();
      } else {
        toast({ title: "Update failed", description: data.message, variant: "destructive" });
      }
    } catch (e) {
      toast({ title: "Update failed", description: String(e), variant: "destructive" });
    } finally {
      setIsStudentBulkAction(false);
    }
  };

  const markDropped = (ids: number[]) => {
    if (ids.length && confirm(`Mark ${ids.length} student${ids.length === 1 ? "" : "s"} as dropped? Active GIS counts will decrease.`)) {
      void updateStudentStatusByIds(ids, "Dropped");
      setStudentSelected(new Set());
    }
  };

  const deleteSelectedStudents = async () => {
    try {
      setIsStudentBulkAction(true);
      const res = await apiRequest("POST", "/api/students/processed/batch-delete", { ids: Array.from(studentSelected) });
      const data = await res.json();
      if (data.success) {
        toast({ title: "Students deleted", description: data.message });
        setStudentSelected(new Set());
        refreshStudentManagement();
      } else {
        toast({ title: "Delete failed", description: data.message, variant: "destructive" });
      }
    } catch (e) {
      toast({ title: "Delete failed", description: String(e), variant: "destructive" });
    } finally {
      setIsStudentBulkAction(false);
    }
  };

  const deleteStudentsByIds = async (ids: number[]) => {
    try {
      setIsStudentBulkAction(true);
      const res = await apiRequest("POST", "/api/students/processed/batch-delete", { ids });
      const data = await res.json();
      if (data.success) {
        toast({ title: "Student deleted", description: data.message });
        refreshStudentManagement();
      } else {
        toast({ title: "Delete failed", description: data.message, variant: "destructive" });
      }
    } catch (e) {
      toast({ title: "Delete failed", description: String(e), variant: "destructive" });
    } finally {
      setIsStudentBulkAction(false);
    }
  };

  const { data: dynamicProgs } = useQuery({ queryKey: ["/api/programs"] });
  if (dynamicProgs) {
    setDynamicCatalog(dynamicProgs as any);
  }

  const { data: departments = [] } = useQuery<any[]>({ queryKey: ["/api/departments"] });

  const startEditStudent = (student: StudentProcessed) => {
    setEditingStudent(student);
    setStudentEditDraft({
      studentNumber: student.studentNumber || "",
      fullName: student.fullName || "",
      course: student.course || "",
      lastSchoolName: student.lastSchoolName || "",
      lastSchoolType: student.lastSchoolType || "",
      municipality: student.municipality ?? "",
      province: student.province ?? "",
      yearLevel: student.yearLevel || "",
      enrollmentStatus: student.enrollmentStatus || "OE",
      enrollmentDate: toInputDate(student.enrollmentDate),
    });
  };

  const saveStudentEdit = async () => {
    if (!editingStudent || !studentEditDraft || savingStudent) return;
    setSavingStudent(true);
    try {
      await apiRequest("PATCH", `/api/students/processed/${editingStudent.id}`, {
        ...studentEditDraft,
        municipality: studentEditDraft.municipality.trim() || undefined,
        province: studentEditDraft.province.trim() || undefined,
        enrollmentStatus: studentEditDraft.enrollmentStatus !== editingStudent.enrollmentStatus ? studentEditDraft.enrollmentStatus : undefined,
        course: normalizeStudentProgramValue(studentEditDraft.course),
        lastSchoolType: studentEditDraft.lastSchoolType || null,
        yearLevel: studentEditDraft.yearLevel || null,
        enrollmentDate: studentEditDraft.enrollmentDate && studentEditDraft.enrollmentDate !== toInputDate(editingStudent.enrollmentDate)
          ? studentEditDraft.enrollmentDate : undefined,
      });
      toast({ title: "Student updated", description: "Student Management and GIS counts were refreshed." });
      setEditingStudent(null);
      setStudentEditDraft(null);
      refreshStudentManagement();
    } catch (e) {
      toast({ title: "Update failed", description: String(e), variant: "destructive" });
    } finally {
      setSavingStudent(false);
    }
  };

  const exportStudents = (rows: ManagedStudent[]) => {
    const csv = toStudentCsv(rows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `student-management-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const deleteLogs = async () => {
    try {
      setIsDeletingLogs(true);
      const res = await apiRequest("POST", "/api/imports/batch-delete", { ids: Array.from(logsSelected) });
      const data = await res.json();
      if (data.success) {
        toast({ title: "Success", description: data.message });
        setLogsSelected(new Set());
        void queryClient.invalidateQueries({ queryKey: ["/api/imports/logs"] });
        void queryClient.invalidateQueries({ queryKey: ["/api/students/processed"] });
      } else {
        toast({ title: "Delete Error", description: data.message, variant: "destructive" });
      }
    } catch (e) {
      toast({ title: "Delete Failed", description: String(e), variant: "destructive" });
    } finally {
      setIsDeletingLogs(false);
    }
  };

  const archiveAllData = async () => {
    if (!confirm("Are you sure you want to archive all current student data? This will reset the active dashboard.")) return;
    try {
      const res = await apiRequest("POST", "/api/students/processed/archive-all");
      const data = await res.json();
      if (data.success) {
        toast({ title: "Data Archived", description: data.message });
        void queryClient.invalidateQueries({ queryKey: ["/api/students/processed"] });
        void queryClient.invalidateQueries({ queryKey: ["/api/gis/overview"] });
      } else {
        toast({ title: "Archive Failed", description: data.message, variant: "destructive" });
      }
    } catch (e) {
      toast({ title: "Archive Failed", description: String(e), variant: "destructive" });
    }
  };

  const schoolsById = useMemo(() => new Map(schools.filter(school => school.isActive && !school.deletedAt).map(school => [school.id, school])), [schools]);
  const studentRows = useMemo(() => processedStudents.map(student => enrichStudentRow(student, schoolsById)), [processedStudents, schoolsById, departments]);
  const studentOptions = useMemo(() => ({
    colleges: uniqueSorted([...getFullCatalog().map((program) => program.college), ...studentRows.map((row) => row.college)].filter(Boolean)),
    programs: uniqueSorted([...getFullCatalog().map((program) => program.program), ...studentRows.map((row) => row.program)].filter(Boolean)),
    tracks: uniqueSorted([...getFullCatalog().map((program) => program.track || "General"), ...studentRows.map((row) => row.track || "General")]),
    years: uniqueSorted(studentRows.map((row) => row.yearLevel || "Unspecified")),
    municipalities: uniqueSorted(studentRows.map((row) => row.municipality || "Unspecified")),
    statuses: STUDENT_STATUSES,
    mappingStatuses: ["Mapped in study area", "Unmapped", "Outside map area"],
  }), [studentRows]);

  const studentStats = useMemo(() => {
    const active = studentRows.filter((row) => isMapActiveStatus(row.enrollmentStatus)).length;
    const eligible = studentRows.filter(row => isMapActiveStatus(row.enrollmentStatus) && row.schoolResolutionMethod !== "ineligible");
    const mapped = eligible.filter(row => row.matchedSchool && hasCoordinates(row.matchedSchool)).length;
    return {
      total: active,
      unmapped: eligible.length - mapped,
      dropped: studentRows.filter((row) => row.enrollmentStatus?.toLowerCase() === "dropped").length,
    };
  }, [studentRows]);

  const archiveFolders = useMemo(() => {
    const folders = new Map<string, number>();
    studentRows.forEach(s => {
      if (s.enrollmentStatus === "Archived") {
        const dateStr = s.archivedAt ? toInputDate(s.archivedAt) : (s.processedAt ? toInputDate(s.processedAt) : toInputDate(s.syncedAt));
        folders.set(dateStr, (folders.get(dateStr) || 0) + 1);
      }
    });
    return Array.from(folders.entries())
      .map(([date, count]) => ({ date, count, label: `Enrollment Data - ${date}` }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [studentRows]);

  const studentsManaged = useMemo(() => {
    const query = studentSearch.trim().toLowerCase();
    return studentRows
      .filter((row) => !query || [
        row.studentNumber,
        row.fullName,
        row.course || "",
        row.lastSchoolName,
        row.municipality,
        row.enrollmentStatus,
      ].some((value) => value?.toLowerCase().includes(query)))
      .filter((row) => studentCollegeFilter === ALL_PROGRAM_FILTER || row.college === studentCollegeFilter)
      .filter((row) => studentProgramFilter === ALL_PROGRAM_FILTER || row.program === studentProgramFilter)
      .filter((row) => studentTrackFilter === ALL_PROGRAM_FILTER || (row.track || "General") === studentTrackFilter)
      .filter((row) => studentYearFilter === ALL_PROGRAM_FILTER || (row.yearLevel || "Unspecified") === studentYearFilter)
      .filter((row) => studentMunicipalityFilter === ALL_PROGRAM_FILTER || (row.municipality || "Unspecified") === studentMunicipalityFilter)
      .filter((row) => {
        if (studentStatusFilter === ALL_PROGRAM_FILTER) {
          return row.enrollmentStatus !== "Archived";
        }
        return row.enrollmentStatus === studentStatusFilter;
      })
      .filter((row) => {
        if (studentMappingFilter === ALL_PROGRAM_FILTER) return true;
        if (row.schoolResolutionMethod === "ineligible") return false;
        const matchedSchool = row.matchedSchool;
        const hasPin = matchedSchool && hasCoordinates(matchedSchool);
        const isMapped = matchedSchool && hasCoordinates(matchedSchool) &&
          matchedSchool.latitude >= GEO_BOUNDS.LAGUNA.minLat && matchedSchool.latitude <= GEO_BOUNDS.LAGUNA.maxLat &&
          matchedSchool.longitude >= GEO_BOUNDS.LAGUNA.minLng && matchedSchool.longitude <= GEO_BOUNDS.LAGUNA.maxLng;
        if (studentMappingFilter === "Mapped in study area") return isMapped;
        if (studentMappingFilter === "Unmapped") return !hasPin;
        if (studentMappingFilter === "Outside map area") return hasPin && !isMapped;
        return true;
      })
      .sort((a, b) => sortStudents(a, b, studentSort));
  }, [
    studentRows,
    studentSearch,
    studentCollegeFilter,
    studentProgramFilter,
    studentTrackFilter,
    studentYearFilter,
    studentMunicipalityFilter,
    studentStatusFilter,
    studentMappingFilter,
    studentSort,
  ]);

  const studentPageSize = 25;
  const studentTotalPages = Math.max(1, Math.ceil(studentsManaged.length / studentPageSize));
  const studentCurrentPage = Math.min(studentPage, studentTotalPages);
  const studentPageRows = studentsManaged.slice((studentCurrentPage - 1) * studentPageSize, studentCurrentPage * studentPageSize);
  const selectedManagedRows = studentsManaged.filter((row) => studentSelected.has(row.id));

  const studentsFiltered = useMemo(() => {
    let list = [...processedStudents];
    if (feedSearch) {
      const q = feedSearch.toLowerCase();
      list = list.filter(s =>
        (s.studentNumber && s.studentNumber.toLowerCase().includes(q)) ||
        (s.fullName && s.fullName.toLowerCase().includes(q)) ||
        (s.course && s.course.toLowerCase().includes(q)) ||
        (s.lastSchoolName && s.lastSchoolName.toLowerCase().includes(q)) ||
        (s.admissionType && s.admissionType.toLowerCase().includes(q))
      );
    }
    return list.sort((a, b) => new Date(b.syncedAt).getTime() - new Date(a.syncedAt).getTime());
  }, [processedStudents, feedSearch]);

  const importLogsFiltered = useMemo(() => {
    let list = [...importLogs];
    if (logsSearch) {
      const q = logsSearch.toLowerCase();
      list = list.filter(log =>
        (log.source && log.source.toLowerCase().includes(q)) ||
        (log.status && log.status.toLowerCase().includes(q)) ||
        (log.notes && log.notes.toLowerCase().includes(q))
      );
    }
    return list;
  }, [importLogs, logsSearch]);

  function mappingStatusLabel(status: string) {
    if (status === "verified") return "Verified";
    if (status === "mapped") return "Mapped";
    if (status === "needs_review") return "Needs review";
    return "Pending";
  }

  const selectedSection = section;

  return (
    <div className="admin-portal-shell flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {selectedSection === "aliases" && <SavedLocationAliases />}
      {selectedSection === "overview" && (
        <OperationsOverview overview={gisOverview} unavailable={overviewUnavailable} retry={retryOverview}
          imports={importLogs} importsLoading={importLogsLoading} retryImports={retryImportLogs} />
      )}

      {selectedSection === "students" && (studentsLoading ? <PageSkeleton label="Loading student records" /> : (
        <section className="m-0 mt-0 flex min-h-0 flex-1 flex-col overflow-hidden">

            <div className="workspace-scroll">
              <div className="workspace-page">
              <PageHeader title="Students" actions={
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" className="bg-card"><Columns3 aria-hidden /> Columns</Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    {studentColumns.map(column => (
                      <DropdownMenuCheckboxItem key={column.id} checked={shownStudentColumns.includes(column.id)}
                        onSelect={event => event.preventDefault()}
                        onCheckedChange={checked => saveStudentColumns(checked
                          ? [...shownStudentColumns, column.id]
                          : shownStudentColumns.filter(id => id !== column.id))}>
                        {column.label}
                      </DropdownMenuCheckboxItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => saveStudentColumns(defaultStudentColumns)}>Reset columns</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              } />
              {studentDataMessage?.startsWith("Could not") && <PageState title={studentDataMessage} onRetry={retryStudents} />}
              {!studentDataMessage && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <StudentStat title="Active Students" value={studentStats.total} />
                  <StudentStat
                    title="Unmapped Students"
                    value={studentStats.unmapped}
                    tone="amber"
                    onClick={isStaff ? undefined : () => openSchoolReview()}
                    actionLabel={isStaff ? undefined : "Review mapping cases"}
                  />
                  <StudentStat title="Dropped Students" value={studentStats.dropped} tone="amber" />
                </div>
              )}

              <div className="flex shrink-0 flex-col gap-2 rounded-xl border border-border/50 bg-card p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 grow basis-full sm:basis-48">
                    <Input
                      className="h-9 border-border/60 bg-muted/30 text-sm text-foreground placeholder:text-muted-foreground"
                      aria-label="Search students"
                      placeholder="Search number, name, program, or school"
                      value={studentSearch}
                      onChange={(event) => {
                        setStudentSearch(event.target.value);
                        setStudentPage(1);
                      }}
                    />
                  </div>
                  <Button variant="outline" size="sm" aria-expanded={showStudentFilters} aria-controls="student-filters"
                    onClick={() => setShowStudentFilters(open => !open)}>
                    <ListFilter aria-hidden /> Filters{activeStudentFilters ? ` (${activeStudentFilters})` : ""}
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" size="sm" disabled={studentSelected.size === 0}>Bulk actions</Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem disabled={selectedManagedRows.length === 0} onSelect={() => exportStudents(selectedManagedRows)}>
                        <Download aria-hidden /> Export selected
                      </DropdownMenuItem>
                      {canMarkDropped && <DropdownMenuItem disabled={isStudentBulkAction} onSelect={() => markDropped(Array.from(studentSelected))}>
                        <UserMinus aria-hidden /> Mark selected dropped
                      </DropdownMenuItem>}
                      {!isStaff && <>
                        <DropdownMenuItem disabled={isStudentBulkAction} onSelect={() => updateSelectedStudentStatus("Archived")}>
                          <Archive aria-hidden /> Archive selected
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={isStudentBulkAction} className="text-destructive focus:text-destructive" onSelect={deleteSelectedStudents}>
                          <Trash2 aria-hidden /> Delete selected
                        </DropdownMenuItem>
                      </>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <div id="student-filters" className={cn("grid grid-cols-2 gap-2 lg:grid-cols-4", !showStudentFilters && "hidden")}>
                  <StudentFilterSelect label="College" value={studentCollegeFilter} values={studentOptions.colleges} allLabel="All Colleges" onChange={(value) => { setStudentCollegeFilter(value); setStudentPage(1); }} />
                  <StudentFilterSelect label="Program" value={studentProgramFilter} values={studentOptions.programs} allLabel="All Programs" onChange={(value) => { setStudentProgramFilter(value); setStudentPage(1); }} />
                  <StudentFilterSelect label="Track" value={studentTrackFilter} values={studentOptions.tracks} allLabel="All Tracks" onChange={(value) => { setStudentTrackFilter(value); setStudentPage(1); }} />
                  <StudentFilterSelect label="Year" value={studentYearFilter} values={studentOptions.years} allLabel="All Years" onChange={(value) => { setStudentYearFilter(value); setStudentPage(1); }} />
                  <StudentFilterSelect label="Residence municipality" value={studentMunicipalityFilter} values={studentOptions.municipalities} allLabel="All Municipalities" onChange={(value) => { setStudentMunicipalityFilter(value); setStudentPage(1); }} />
                  <StudentFilterSelect label="Status" value={studentStatusFilter} values={studentOptions.statuses} allLabel="All Statuses" onChange={(value) => { setStudentStatusFilter(value); setStudentPage(1); }} />
                  <StudentFilterSelect label="Mapping" value={studentMappingFilter} values={studentOptions.mappingStatuses} allLabel="All Mapping" onChange={(value) => { setStudentMappingFilter(value); setStudentPage(1); }} />
                  <StudentFilterSelect label="Sort" value={studentSort} values={STUDENT_SORTS} onChange={(value) => { setStudentSort(value); setStudentPage(1); }} />
                </div>
              </div>

              <Card className="flex flex-col overflow-hidden rounded-xl border border-border/50 bg-card">
                  <Table aria-label="Student records" className="min-w-[17rem] text-xs">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-9 px-2 sm:px-3">
                          <Checkbox
                            checked={studentPageRows.length > 0 && studentPageRows.every((row) => studentSelected.has(row.id))}
                            onCheckedChange={(checked) => {
                              const next = new Set(studentSelected);
                              studentPageRows.forEach((row) => checked ? next.add(row.id) : next.delete(row.id));
                              setStudentSelected(next);
                            }}
                            aria-label="Select page students"
                          />
                        </TableHead>
                        <TableHead className="min-w-28 px-2 sm:px-3">Student</TableHead>
                        {visibleStudentColumns.map(column => (
                          <TableHead key={column.id} className="min-w-20 px-2 sm:px-3">{column.label}</TableHead>
                        ))}
                        <TableHead className="student-table-actions bg-muted text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {studentPageRows.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={visibleStudentColumns.length + 3} className="h-32 text-center text-muted-foreground">
                            {studentDataMessage ?? "No students match the current filters."}
                          </TableCell>
                        </TableRow>
                      ) : studentPageRows.map((student) => {
                        const canDrop = canMarkDropped && student.enrollmentStatus?.toLowerCase() !== "dropped";
                        const canReviewSchool = !isStaff && student.schoolResolutionMethod !== "ineligible" &&
                          (!student.matchedSchool || !hasCoordinates(student.matchedSchool));
                        const reviewSchool = () => student.matchedSchool
                          ? openSchoolReview(student.matchedSchool.schoolName, "pin")
                          : openSchoolReview(student.studentNumber);
                        const values: Record<StudentColumn, ReactNode> = {
                          college: student.collegeName,
                          program: student.program,
                          track: student.track || "General",
                          year: student.yearLevel || "Unspecified",
                          school: <div className="max-w-52 space-y-1">
                            <span className="block break-words">{student.lastSchoolName}</span>
                            {canReviewSchool && (
                              <button type="button" onClick={reviewSchool}
                                className="rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 hover:bg-amber-500/20 dark:text-amber-400"
                                title="Open this student's mapping case">
                                {student.matchedSchool ? "Needs pin" : "Needs match"}
                              </button>
                            )}
                          </div>,
                          municipality: student.municipality || "Unspecified",
                          status: <StudentStatusBadge status={student.enrollmentStatus} />,
                          date: formatSyncTime(new Date(student.enrollmentDate).getTime()),
                        };
                        return (
                        <TableRow key={student.id} className="group" data-state={studentSelected.has(student.id) ? "selected" : undefined}>
                          <TableCell className="px-2 py-2 sm:px-3">
                            <Checkbox
                              checked={studentSelected.has(student.id)}
                              onCheckedChange={(checked) => {
                                const next = new Set(studentSelected);
                                if (checked) next.add(student.id);
                                else next.delete(student.id);
                                setStudentSelected(next);
                              }}
                              aria-label={`Select student ${student.studentNumber}`}
                            />
                          </TableCell>
                          <TableCell className="px-2 py-2 sm:px-3">
                            <span className="block break-words font-semibold text-foreground">{student.fullName}</span>
                            <span className="block break-all font-mono text-[11px] text-muted-foreground">{student.studentNumber}</span>
                          </TableCell>
                          {visibleStudentColumns.map(column => (
                            <TableCell key={column.id} className="px-2 py-2 text-muted-foreground [overflow-wrap:anywhere] sm:px-3">
                              {values[column.id]}
                            </TableCell>
                          ))}
                          <TableCell className="student-table-actions bg-card group-hover:bg-background group-data-[state=selected]:bg-muted">
                            <div className="flex justify-end">
                              <Button variant="ghost" size="icon" className="size-8 rounded-full" onClick={() => setViewingStudent(student)} title="View student" aria-label={`View ${student.fullName}`}>
                                <Eye aria-hidden />
                              </Button>
                              {isStaff ? (canDrop && (
                                <Button variant="ghost" size="icon" className="size-8 rounded-full" disabled={isStudentBulkAction}
                                  onClick={() => markDropped([student.id])} title="Mark dropped" aria-label={`Mark ${student.fullName} dropped`}><UserMinus aria-hidden /></Button>
                              )) : (
                                <>
                                  <Button variant="ghost" size="icon" className="size-8 rounded-full" onClick={() => startEditStudent(student)}
                                    title="Edit student" aria-label={`Edit ${student.fullName}`}><Edit aria-hidden /></Button>
                                  <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                      <Button variant="ghost" size="icon" className="size-8 rounded-full" title="More actions"
                                        aria-label={`More actions for ${student.fullName}`}><Ellipsis aria-hidden /></Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end">
                                      {canReviewSchool && <DropdownMenuItem onSelect={reviewSchool}><MapPin aria-hidden /> Review school mapping</DropdownMenuItem>}
                                      {canDrop && <DropdownMenuItem disabled={isStudentBulkAction} onSelect={() => markDropped([student.id])}><UserMinus aria-hidden /> Mark dropped</DropdownMenuItem>}
                                      <DropdownMenuItem onSelect={() => updateStudentStatusByIds([student.id], "Archived")}><Archive aria-hidden /> Archive student</DropdownMenuItem>
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => deleteStudentsByIds([student.id])}><Trash2 aria-hidden /> Delete student</DropdownMenuItem>
                                    </DropdownMenuContent>
                                  </DropdownMenu>
                                </>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                <div className="flex shrink-0 flex-col gap-2 border-t border-border/50 px-3 py-2 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
                  <span>{studentsManaged.length.toLocaleString()} students · {studentSelected.size.toLocaleString()} selected</span>
                  <div className="flex items-center justify-end gap-2">
                    <Button variant="outline" size="sm" className="h-8 text-xs border-border/60 bg-muted/30 text-foreground hover:bg-muted/60" disabled={studentCurrentPage <= 1} onClick={() => setStudentPage((page) => Math.max(1, page - 1))}>Previous</Button>
                    <span className="min-w-[92px] text-center">Page {studentCurrentPage} of {studentTotalPages}</span>
                    <Button variant="outline" size="sm" className="h-8 text-xs border-border/60 bg-muted/30 text-foreground hover:bg-muted/60" disabled={studentCurrentPage >= studentTotalPages} onClick={() => setStudentPage((page) => Math.min(studentTotalPages, page + 1))}>Next</Button>
                  </div>
                </div>
              </Card>
              </div>
            </div>
        </section>
      ))}

      {selectedSection === "scholars" && (
        <section className="m-0 mt-0 min-h-0 flex-1">

            <ScrollArea className="h-full">
              <div className="p-4 sm:p-6 lg:p-8">
                <AdminScholarManagement onReviewUnmapped={() => {
                  setInitialReviewDimension("barangay");
                  setInitialReviewSearch("");
                  setInitialReviewIssue("match");
                  onSectionChange("unmapped");
                }} />
              </div>
            </ScrollArea>
        </section>
      )}

      {selectedSection === "registry" && (
        <div className="workspace-scroll">
          <div className="workspace-page">
            {registryTab === "schools" ? (
              <>
                <PageHeader title="School directory" />
                {renderSchoolRegistry()}
              </>
            ) : (
              <AdminBarangayRegistry processedStudents={processedStudents} editId={barangayEditId}
                onEditOpened={() => setBarangayEditId(undefined)} />
            )}
          </div>
        </div>
      )}

      {selectedSection === "unmapped" && (
        <section className="m-0 min-h-0 flex-1 overflow-hidden">

            <ScrollArea className="h-full">
              <div className="workspace-page">
                <PageHeader title="Location review" actions={
                  <Button variant="outline" size="sm" asChild><Link href="/data/aliases">Saved spellings</Link></Button>
                } />
                <EntityResolutionReview key={reviewParams.toString() || initialReviewDimension}
                  initialDimension={reviewLocation === "barangay" || reviewLocation === "school" ? reviewLocation : initialReviewDimension} schools={schools}
                  initialSearch={reviewLocation ? "" : initialReviewSearch}
                  initialIssue={reviewIssue === "pin" || reviewIssue === "match" ? reviewIssue : initialReviewIssue}
                  onSmartMapping={() => openSmartMapper()}
                  onOpenRegistry={(dimension) => {
                    onSectionChange("registry", dimension === "school" ? "schools" : "barangays");
                  }}
                  onEditPin={(dimension, id) => {
                    if (dimension === "school") {
                      const school = schools.find(row => row.id === id);
                      if (school) onEditSchool(school);
                    } else {
                      setBarangayEditId(id);
                      onSectionChange("registry", "barangays");
                    }
                  }}
                />
              </div>
            </ScrollArea>
        </section>
      )}

      {selectedSection === "data" && (
        <section className="m-0 flex min-h-0 flex-1 flex-col overflow-hidden">

              {(dataTab === "sources" || dataTab === "maintenance") && (
                <div className="workspace-scroll"><div className="workspace-page">
                  <PageHeader title={dataTab === "maintenance" ? "Data maintenance" : "Data sources"} />
                  {renderIntegrationControls?.()}
                </div></div>
              )}
              {dataTab === "live-feed" && (
                <section className="m-0 flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4 sm:p-6">

                <PageHeader title="Sync feed" actions={
                  <Button size="sm" variant="outline" asChild><Link href="/data">Import spreadsheet</Link></Button>
                } />
                <TableToolbar
                  searchQuery={feedSearch}
                  onSearchChange={setFeedSearch}
                  searchPlaceholder="Search student number, name, course..."
                  selectedCount={feedSelected.size}
                  onClearSelection={() => setFeedSelected(new Set())}
                  onDelete={deleteFeed}
                  isDeleting={isDeletingFeed}
                  deleteItemName="students"
                />
                <Card className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/50 bg-card">
                  <CardHeader className="shrink-0 border-b border-border/50 py-3">
                    <CardTitle className="text-sm font-semibold text-foreground">Recent student syncs</CardTitle>
                  </CardHeader>
                  <div className="min-h-0 flex-1 overflow-auto">
                    <Table className="min-w-[800px] text-xs">
                      <TableHeader className="sticky top-0 z-10 bg-card/95 border-b border-border/50 backdrop-blur-md">
                        <TableRow>
                          <TableHead className="w-10 px-4">
                            <Checkbox
                              checked={studentsFiltered.length > 0 && feedSelected.size === studentsFiltered.length}
                              onCheckedChange={(checked) => {
                                if (checked) {
                                  setFeedSelected(new Set(studentsFiltered.map(s => s.id)));
                                } else {
                                  setFeedSelected(new Set());
                                }
                              }}
                              aria-label="Select all students"
                            />
                          </TableHead>
                          <TableHead className="font-semibold uppercase text-[10px] text-muted-foreground">Student</TableHead>
                          <TableHead className="hidden font-semibold uppercase text-[10px] text-muted-foreground sm:table-cell">Course</TableHead>
                          <TableHead className="hidden font-semibold uppercase text-[10px] text-muted-foreground md:table-cell">Raw School</TableHead>
                          <TableHead className="font-semibold uppercase text-[10px] text-muted-foreground">Matched To</TableHead>
                          <TableHead className="hidden font-semibold uppercase text-[10px] text-muted-foreground lg:table-cell">Type</TableHead>
                          <TableHead className="hidden font-semibold uppercase text-[10px] text-muted-foreground lg:table-cell">Status</TableHead>
                          <TableHead className="hidden font-semibold uppercase text-[10px] text-muted-foreground lg:table-cell">Synced</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {studentsFiltered.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={8} className="h-32 text-center">
                              <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-muted-foreground/60" />
                              <p className="text-sm font-medium text-foreground">No students found</p>
                              <p className="text-xs text-muted-foreground">Imported students will appear here.</p>
                            </TableCell>
                          </TableRow>
                        ) : (
                          studentsFiltered.map((st) => {
                            const matchedSchool = schoolsById.get((st.resolvedSchoolRegistryId === undefined ? st.schoolRegistryId : st.resolvedSchoolRegistryId) ?? 0);
                            const matchedSchoolName = matchedSchool?.schoolName || null;

                            return (
                              <TableRow key={st.id} className="hover:bg-muted/40" data-state={feedSelected.has(st.id) ? "selected" : undefined}>
                                <TableCell className="px-4">
                                  <Checkbox
                                    checked={feedSelected.has(st.id)}
                                    onCheckedChange={(checked) => {
                                      const next = new Set(feedSelected);
                                      if (checked) next.add(st.id);
                                      else next.delete(st.id);
                                      setFeedSelected(next);
                                    }}
                                    aria-label={`Select student ${st.studentNumber}`}
                                  />
                                </TableCell>
                                <TableCell>
                                  <div className="font-medium text-foreground">{st.studentNumber}</div>
                                  <div className="text-[10px] text-muted-foreground">{st.fullName || "—"}</div>
                                </TableCell>
                                <TableCell className="hidden text-foreground/90 sm:table-cell">{st.course || "—"}</TableCell>
                                <TableCell className="hidden max-w-[150px] truncate text-muted-foreground md:table-cell" title={st.lastSchoolName || undefined}>
                                  {st.lastSchoolName || "—"}
                                </TableCell>
                                <TableCell className="max-w-[150px] truncate" title={matchedSchoolName || undefined}>
                                  {matchedSchoolName ? (
                                    <span className="font-medium text-foreground">{matchedSchoolName}</span>
                                    ) : st.schoolResolutionMethod === "ineligible" ? (
                                      <span className="text-muted-foreground">Outside school mapping</span>
                                    ) : (
                                    <button
                                      type="button"
                                        onClick={() => openSchoolReview(st.lastSchoolName)}
                                      className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 transition-colors"
                                        title="Review the school match"
                                    >
                                      <Sparkles className="h-3 w-3" />
                                        Review match
                                    </button>
                                  )}
                                </TableCell>
                                <TableCell className="hidden align-top text-muted-foreground lg:table-cell">{st.lastSchoolType || "—"}</TableCell>
                                <TableCell className="hidden align-top lg:table-cell">
                                  <Badge variant="outline" className="text-[10px] font-normal border-border/60 bg-muted/40 text-muted-foreground">
                                    {mappingStatusLabel(st.mappingStatus)}
                                  </Badge>
                                </TableCell>
                                <TableCell className="hidden whitespace-nowrap align-top text-muted-foreground lg:table-cell">
                                  {formatSyncTime(new Date(st.syncedAt).getTime())}
                                </TableCell>
                              </TableRow>
                            );
                          })
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </Card>
                </section>
              )}

              {dataTab === "import-logs" && (
                <section className="m-0 min-h-0 flex-1 overflow-hidden">

                <ScrollArea className="h-full">
                  <div className="space-y-4 p-4 sm:p-6">
                    <PageHeader title="Import history" />
                    {retryImportLogs ? <PageState title="Could not load import history" onRetry={retryImportLogs} /> : importLogsLoading ? (
                      <PageSkeleton label="Loading import history" />
                    ) : <>
                    <TableToolbar
                      searchQuery={logsSearch}
                      onSearchChange={setLogsSearch}
                      searchPlaceholder="Search logs..."
                      selectedCount={logsSelected.size}
                      onClearSelection={() => setLogsSelected(new Set())}
                      onDelete={deleteLogs}
                      isDeleting={isDeletingLogs}
                      deleteItemName="import logs"
                    />
                    <Card className="border border-border bg-card">
                      <CardContent className="overflow-x-auto">
                        <Table className="min-w-[600px]">
                          <TableHeader>
                            <TableRow>
                              <TableHead className="w-10 px-4">
                                <Checkbox
                                  checked={importLogsFiltered.length > 0 && logsSelected.size === importLogsFiltered.length}
                                  onCheckedChange={(checked) => {
                                    if (checked) {
                                      setLogsSelected(new Set(importLogsFiltered.map(log => log.id)));
                                    } else {
                                      setLogsSelected(new Set());
                                    }
                                  }}
                                  aria-label="Select all logs"
                                />
                              </TableHead>
                              <TableHead className="text-[10px] font-semibold uppercase">Time</TableHead>
                              <TableHead className="text-[10px] font-semibold uppercase">Source</TableHead>
                              <TableHead className="text-[10px] font-semibold uppercase">Imported</TableHead>
                              <TableHead className="text-[10px] font-semibold uppercase">Failed</TableHead>
                              <TableHead className="text-[10px] font-semibold uppercase">Status</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {importLogsFiltered.length === 0 ? (
                              <TableRow>
                                <TableCell colSpan={6} className="py-10 text-center">
                                  <AlertCircle className="mx-auto mb-2 h-7 w-7 text-slate-300" />
                                  <p className="text-xs font-medium text-slate-700">No sync runs logged yet</p>
                                  <p className="mt-1 text-xs text-muted-foreground">Run a sync from Data sources to create a log.</p>
                                </TableCell>
                              </TableRow>
                            ) : (
                              importLogsFiltered.map((log) => (
                                <TableRow key={log.id} className="text-xs" data-state={logsSelected.has(log.id) ? "selected" : undefined}>
                                  <TableCell className="px-4">
                                    <Checkbox
                                      checked={logsSelected.has(log.id)}
                                      onCheckedChange={(checked) => {
                                        const next = new Set(logsSelected);
                                        if (checked) next.add(log.id);
                                        else next.delete(log.id);
                                        setLogsSelected(next);
                                      }}
                                      aria-label={`Select log from ${log.source}`}
                                    />
                                  </TableCell>
                                  <TableCell className="whitespace-nowrap">
                                    {formatSyncTime(new Date(log.startedAt).getTime())}
                                  </TableCell>
                                  <TableCell>{log.source}</TableCell>
                                  <TableCell className="tabular-nums">{log.importedCount}</TableCell>
                                  <TableCell className="tabular-nums">{log.failedCount}</TableCell>
                                  <TableCell>
                                    <Badge variant="outline" className="text-[10px] font-normal">
                                      {log.status}
                                    </Badge>
                                  </TableCell>
                                </TableRow>
                              ))
                            )}
                          </TableBody>
                        </Table>
                      </CardContent>
                    </Card>
                    </>}
                  </div>
                </ScrollArea>
                </section>
              )}
        </section>
      )}

      {selectedSection === "targets" && (
        <section className="m-0 mt-0 min-h-0 flex-1 flex-col overflow-y-auto">

            <DepartmentManagementWorkspace />
        </section>
      )}

      {selectedSection === "settings" && (
        <div className="workspace-scroll">
          <div className="workspace-page">
            <PageHeader title={settingsPanel === "personalization" ? "Personalization" : settingsPanel === "admins" ? "Accounts" : "Map settings"} />
            {settingsPanel === "map" && renderGisWorkspaceSettings?.()}
            {settingsPanel === "admins" && user?.role === "admin" && <AdminAccountsSettings />}
            {settingsPanel === "personalization" && (
              <section className="max-w-2xl space-y-4">
                <Card className="space-y-4 p-4">
                  <ThemeToggle />
                  {renderPersonalization?.()}
                </Card>
                {user?.role === "admin" && <AdminThemeSettings />}
              </section>
            )}
          </div>
        </div>
      )}

      {selectedSection === "archives" && (
        <section className="m-0 mt-0 flex min-h-0 flex-1 flex-col overflow-hidden">

            <div className="flex min-h-0 flex-1 flex-col gap-3 p-3 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-2xl font-semibold tracking-tight">Archives</h1>
                <Button variant="outline" onClick={archiveAllData} className="gap-2">
                  <Archive className="h-4 w-4" />
                  Archive Current Students
                </Button>
              </div>

              {!selectedArchiveFolder ? (
                <div className="min-h-0 overflow-auto rounded-lg border bg-card">
                  <Table aria-label="Student archive batches">
                    <TableHeader className="bg-muted/40"><TableRow>
                      <TableHead scope="col">Archive date</TableHead>
                      <TableHead scope="col" className="text-right">Students</TableHead>
                      <TableHead scope="col" className="text-right">Action</TableHead>
                    </TableRow></TableHeader>
                    <TableBody>
                      {archiveFolders.map(folder => (
                        <TableRow key={folder.date}>
                          <TableCell>{folder.label}</TableCell>
                          <TableCell className="text-right tabular-nums">{folder.count.toLocaleString()}</TableCell>
                          <TableCell className="text-right">
                            <Button size="sm" variant="outline" onClick={() => setSelectedArchiveFolder(folder.date)}
                              aria-label={`Open archive from ${folder.label}`}>Open</Button>
                          </TableCell>
                        </TableRow>
                      ))}
                      {archiveFolders.length === 0 && <TableRow><TableCell colSpan={3} className="py-8 text-center text-muted-foreground">
                        {studentDataMessage || "No archived students."}
                      </TableCell></TableRow>}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button variant="outline" className="w-fit gap-2" onClick={() => setSelectedArchiveFolder(null)}>
                      <ChevronLeft className="h-4 w-4" /> All archives
                    </Button>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="outline" className="gap-2" onClick={() => {
                        setPasswordPrompt({
                          isOpen: true,
                          title: `Restore Students from ${selectedArchiveFolder}`,
                          description: "Please enter your admin password to confirm restoring these students to the officially enrolled registry.",
                          action: () => {
                            const folderStudents = studentRows.filter(s => s.enrollmentStatus === "Archived" && (s.archivedAt ? toInputDate(s.archivedAt) : (s.processedAt ? toInputDate(s.processedAt) : toInputDate(s.syncedAt))) === selectedArchiveFolder);
                            updateStudentStatusByIds(folderStudents.map(s => s.id), "OE");
                            setSelectedArchiveFolder(null);
                          }
                        });
                      }}>
                        <RotateCcw className="h-4 w-4" /> Restore Folder
                      </Button>
                      <Button variant="outline" className="gap-2 border-rose-200 text-rose-700 hover:bg-rose-50" onClick={() => {
                        setPasswordPrompt({
                          isOpen: true,
                          title: `Permanently Delete Students from ${selectedArchiveFolder}`,
                          description: "Please enter your admin password to confirm permanently deleting these students. This action cannot be undone.",
                          action: () => {
                            const folderStudents = studentRows.filter(s => s.enrollmentStatus === "Archived" && (s.archivedAt ? toInputDate(s.archivedAt) : (s.processedAt ? toInputDate(s.processedAt) : toInputDate(s.syncedAt))) === selectedArchiveFolder);
                            deleteStudentsByIds(folderStudents.map(s => s.id));
                            setSelectedArchiveFolder(null);
                          }
                        });
                      }}>
                        <Trash2 className="h-4 w-4" /> Delete Folder
                      </Button>
                    </div>
                  </div>
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/50 bg-card">
                    <ScrollArea className="flex-1">
                      <Table>
                        <TableHeader className="sticky top-0 z-10 bg-card/95 border-b border-border/50 backdrop-blur">
                          <TableRow>
                            <TableHead className="w-[120px]">Student #</TableHead>
                            <TableHead>Full Name</TableHead>
                            <TableHead>Program</TableHead>
                            <TableHead>Archived Date</TableHead>
                            <TableHead className="w-[120px] text-right">Actions</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {studentRows
                            .filter(s => s.enrollmentStatus === "Archived" && (s.archivedAt ? toInputDate(s.archivedAt) : (s.processedAt ? toInputDate(s.processedAt) : toInputDate(s.syncedAt))) === selectedArchiveFolder)
                            .map((student) => (
                              <TableRow key={student.id}>
                                <TableCell className="font-medium text-foreground">{student.studentNumber}</TableCell>
                                <TableCell className="text-foreground">{student.fullName}</TableCell>
                                <TableCell>
                                  <div className="flex flex-col">
                                    <span className="truncate text-foreground font-medium">{student.program}</span>
                                    {student.collegeName !== "Unknown" && <span className="text-[10px] text-muted-foreground">{student.collegeName}</span>}
                                  </div>
                                </TableCell>
                                <TableCell className="text-muted-foreground">
                                  {toInputDate(student.archivedAt || student.processedAt || student.syncedAt)}
                                </TableCell>
                                <TableCell className="text-right">
                                  <div className="flex justify-end items-center gap-1">
                                    <Button variant="ghost" size="icon" className="h-8 w-8 text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10" onClick={() => updateStudentStatusByIds([student.id], "OE")} title="Restore to OE">
                                      <RotateCcw className="h-3.5 w-3.5" />
                                    </Button>
                                    <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground hover:bg-muted/40" onClick={() => startEditStudent(student)} title="Edit student details">
                                      <Edit className="h-3.5 w-3.5" />
                                    </Button>
                                    <Button variant="ghost" size="icon" className="h-8 w-8 text-rose-400 hover:text-rose-300 hover:bg-rose-500/10" onClick={() => deleteStudentsByIds([student.id])} title="Permanently Delete">
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            ))}
                        </TableBody>
                      </Table>
                    </ScrollArea>
                  </div>
                </div>
              )}
            </div>
        </section>
      )}


      <Dialog open={Boolean(viewingStudent)} onOpenChange={(open) => !open && setViewingStudent(null)}>
        <DialogContent className="max-h-[85dvh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Student profile</DialogTitle>
            <DialogDescription>Enrollment and mapping details.</DialogDescription>
          </DialogHeader>
          {viewingStudent ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {studentProfileFields(viewingStudent).map((field) => (
                <div key={field.label} className="rounded-md border border-border bg-muted/40 px-3 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{field.label}</p>
                  <p className="mt-1 break-words text-sm font-medium text-foreground">{field.value}</p>
                </div>
              ))}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editingStudent)} onOpenChange={(open) => {
        if (!open) {
          setEditingStudent(null);
          setStudentEditDraft(null);
        }
      }}>
        <DialogContent className="max-h-[85dvh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit student</DialogTitle>
            <DialogDescription>Update the student’s enrollment or school details.</DialogDescription>
          </DialogHeader>
          {studentEditDraft ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <EditField label="Student Number" value={studentEditDraft.studentNumber} onChange={(value) => setStudentEditDraft((draft) => draft && { ...draft, studentNumber: value })} />
              <EditField label="Full Name" value={studentEditDraft.fullName} onChange={(value) => setStudentEditDraft((draft) => draft && { ...draft, fullName: value })} />
              <EditField label="Program / Course" value={studentEditDraft.course} onChange={(value) => setStudentEditDraft((draft) => draft && { ...draft, course: value })} />
              <EditField label="Year Level" value={studentEditDraft.yearLevel} onChange={(value) => setStudentEditDraft((draft) => draft && { ...draft, yearLevel: value })} />
              <EditField label="Last School Attended" value={studentEditDraft.lastSchoolName} onChange={(value) => setStudentEditDraft((draft) => draft && { ...draft, lastSchoolName: value })} />
              <EditField label="Last School Type" value={studentEditDraft.lastSchoolType} onChange={(value) => setStudentEditDraft((draft) => draft && { ...draft, lastSchoolType: value })} />
              <EditField label="Municipality" value={studentEditDraft.municipality} onChange={(value) => setStudentEditDraft((draft) => draft && { ...draft, municipality: value })} />
              <EditField label="Province" value={studentEditDraft.province} onChange={(value) => setStudentEditDraft((draft) => draft && { ...draft, province: value })} />
              <div className="space-y-1">
                <Label className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Status</Label>
                <Select value={studentEditDraft.enrollmentStatus} onValueChange={(value) => setStudentEditDraft((draft) => draft && { ...draft, enrollmentStatus: value })}>
                  <SelectTrigger aria-label="Enrollment status" className="h-9 bg-muted/40 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {STUDENT_STATUSES.map((status) => <SelectItem key={status} value={status}>{status}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Enrollment Date</Label>
                <Input aria-label="Enrollment date" type="date" className="h-9 bg-muted/40 text-sm" value={studentEditDraft.enrollmentDate} onChange={(event) => setStudentEditDraft((draft) => draft && { ...draft, enrollmentDate: event.target.value })} />
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => { setEditingStudent(null); setStudentEditDraft(null); }}>Cancel</Button>
            <Button disabled={savingStudent} onClick={saveStudentEdit}>{savingStudent ? "Saving…" : "Save changes"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={passwordPrompt.isOpen} onOpenChange={(open) => {
        if (!open) {
          setPasswordPrompt({ isOpen: false, title: "", description: "", action: null });
          setAdminPassword("");
        }
      }}>
        <DialogContent className="max-w-sm rounded-lg">
          <DialogHeader>
            <DialogTitle>{passwordPrompt.title}</DialogTitle>
            <DialogDescription>{passwordPrompt.description}</DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <Input
              type="password"
              aria-label="Administrator password"
              autoComplete="current-password"
              placeholder="Enter Admin Password"
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && adminPassword && !isVerifyingPassword) confirmWithPassword();
              }}
              className="font-mono text-center tracking-widest bg-muted/40"
                          />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => {
              setPasswordPrompt({ isOpen: false, title: "", description: "", action: null });
              setAdminPassword("");
            }}>
              Cancel
            </Button>
            <Button variant="default" onClick={confirmWithPassword} disabled={!adminPassword || isVerifyingPassword}>
              {isVerifyingPassword && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Verify & Confirm
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <UnmappedSmartMapperModal
        open={smartMapperOpen}
        onOpenChange={(open) => {
          setSmartMapperOpen(open);
          if (!open) void queryClient.invalidateQueries({ queryKey: resolutionReviewQueryKey });
        }}
        existingSchools={schools}
        initialFocusSchool={smartMapperFocusSchool}
      />
    </div>
  );
}

const STUDENT_STATUSES = ["OE", "NOE", "PULL OUT", "Officially Enrolled", "Enrolled", "Pending", "Dropped", "Transferred", "Graduated", "Archived"];
const STUDENT_SORTS = [
  "Newest",
  "Student Number",
  "Full Name",
  "College",
  "Program",
  "Municipality",
  "Status",
];

type ManagedStudent = PortalStudent & {
  matchedSchool?: School;
  college: string;
  collegeName: string;
  program: string;
  track: string;
};

function enrichStudentRow(student: PortalStudent, schoolsById: Map<number, School>): ManagedStudent {
  const program = recognizeProgram(student.course);
  const schoolId = student.resolvedSchoolRegistryId === undefined ? student.schoolRegistryId : student.resolvedSchoolRegistryId;
  const matchedSchool = schoolId == null ? undefined : schoolsById.get(schoolId);

  return {
    ...student,
    matchedSchool,
    municipality: student.municipality?.trim() || null,
    province: student.province?.trim() || null,
    enrollmentStatus: student.enrollmentStatus || "OE",
    importedSource: student.importedSource || "API",
    college: program?.college || "Unknown",
    collegeName: program?.collegeName || "Unknown",
    program: program?.program || student.course || "Unknown",
    track: program?.track || "",
  };
}

function isMapActiveStatus(status?: string | null) {
  return isStudentActive(status);
}

function uniqueSorted(values: string[]) {
  return Array.from(new Set(values.filter(Boolean))).sort((a, b) => a.localeCompare(b));
}

function sortStudents(a: ManagedStudent, b: ManagedStudent, sort: string) {
  if (sort === "Student Number") return a.studentNumber.localeCompare(b.studentNumber);
  if (sort === "Full Name") return a.fullName.localeCompare(b.fullName);
  if (sort === "College") return a.collegeName.localeCompare(b.collegeName) || a.fullName.localeCompare(b.fullName);
  if (sort === "Program") return a.program.localeCompare(b.program) || a.fullName.localeCompare(b.fullName);
  if (sort === "Municipality") return (a.municipality || "").localeCompare(b.municipality || "") || a.fullName.localeCompare(b.fullName);
  if (sort === "Status") return (a.enrollmentStatus || "").localeCompare(b.enrollmentStatus || "") || a.fullName.localeCompare(b.fullName);
  return new Date(b.syncedAt).getTime() - new Date(a.syncedAt).getTime();
}

function toInputDate(value?: Date | string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

function toStudentCsv(rows: ManagedStudent[]) {
  const headers = [
    "Student Number",
    "Full Name",
    "College",
    "Program",
    "Track",
    "Year Level",
    "Last School Attended",
    "Municipality",
    "Status",
    "Enrollment Date",
    "Imported Source",
  ];
  const body = rows.map((row) => [
    row.studentNumber,
    row.fullName,
    row.collegeName,
    row.program,
    row.track || "General",
    row.yearLevel || "",
    row.lastSchoolName,
    row.municipality || "Unspecified",
    row.enrollmentStatus || "OE",
    toInputDate(row.enrollmentDate),
    row.importedSource || "API",
  ]);
  return [headers, ...body].map((line) => line.map(csvCell).join(",")).join("\n");
}

function csvCell(value: unknown) {
  const raw = String(value ?? "");
  const text = /^[\s]*[=+\-@]|^[\t\r\n]/.test(raw) ? "'" + raw : raw;
  return `"${text.replace(/"/g, '""')}"`;
}

function studentProfileFields(student: StudentProcessed) {
  const program = recognizeProgram(student.course);
  return [
    { label: "Student Number", value: student.studentNumber },
    { label: "Full Name", value: student.fullName },
    { label: "College", value: program?.collegeName || "Unknown" },
    { label: "Program", value: program?.program || student.course || "Unknown" },
    { label: "Track", value: program?.track || "General" },
    { label: "Year Level", value: student.yearLevel || "Unspecified" },
    { label: "Last School Attended", value: student.lastSchoolName || "Unspecified" },
    { label: "Municipality", value: student.municipality || "Unspecified" },
    { label: "Province", value: student.province || "Unspecified" },
    { label: "Enrollment Date", value: formatSyncTime(new Date(student.enrollmentDate || student.syncedAt).getTime()) },
    { label: "Status", value: student.enrollmentStatus || "OE" },
    { label: "Imported Source", value: student.importedSource || "API" },
  ];
}

function StudentStat({
  title,
  value,
  tone = "default",
  onClick,
  actionLabel,
}: {
  title: string;
  value: number;
  tone?: "default" | "emerald" | "sky" | "amber" | "violet" | "slate";
  onClick?: () => void;
  actionLabel?: string;
}) {
  const toneStyles = {
    default: "border-border/60 bg-card text-foreground",
    emerald: "border-emerald-500/20 bg-card text-foreground",
    sky: "border-sky-500/20 bg-card text-foreground",
    amber: "border-amber-500/30 bg-amber-500/[0.06] text-foreground",
    violet: "border-violet-500/20 bg-card text-foreground",
    slate: "border-border/60 bg-card text-foreground",
  }[tone];

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "group rounded-xl border px-3.5 py-2.5 text-left transition-all hover:border-amber-500/60 hover:bg-amber-500/15 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-amber-500/40 cursor-pointer",
          toneStyles,
        )}
      >
        <div className="flex items-center justify-between gap-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground group-hover:text-amber-600 dark:group-hover:text-amber-300 transition-colors">
            {title}
          </p>
          <Sparkles className="h-3.5 w-3.5 text-amber-500 opacity-80 group-hover:opacity-100 group-hover:scale-110 transition-all shrink-0" />
        </div>
        <p className="mt-1 text-2xl font-black font-mono tracking-tight text-foreground">
          {value.toLocaleString()}
        </p>
        {actionLabel && (
          <p className="mt-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400 truncate">
            {actionLabel}
          </p>
        )}
      </button>
    );
  }

  return (
    <div className={cn("rounded-xl border px-3.5 py-2.5", toneStyles)}>
      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{title}</p>
      <p className="mt-1 text-2xl font-black font-mono tracking-tight text-foreground">{value.toLocaleString()}</p>
    </div>
  );
}

function StudentFilterSelect({
  allLabel,
  label,
  onChange,
  value,
  values,
}: {
  allLabel?: string;
  label: string;
  onChange: (value: string) => void;
  value: string;
  values: string[];
}) {
  return (
    <div className="space-y-1">
      <Label className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="h-8 border-border/60 bg-muted/30 text-xs text-foreground">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {allLabel ? <SelectItem value={ALL_PROGRAM_FILTER}>{allLabel}</SelectItem> : null}
          {values.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

function StudentStatusBadge({ status }: { status?: string | null }) {
  const label = status || "OE";
  const tone = label === "OE" || label === "Officially Enrolled" || label === "Enrolled"
    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
    : label === "Pending"
      ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
      : label === "Archived"
        ? "border-border/60 bg-muted/40 text-muted-foreground"
        : "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400";
  return <Badge variant="outline" className={cn("text-[10px] font-semibold", tone)}>{label}</Badge>;
}

function EditField({ label, onChange, value }: { label: string; onChange: (value: string) => void; value: string }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{label}</Label>
      <Input id={id} className="h-9 border-border/60 bg-muted/30 text-sm text-foreground placeholder:text-muted-foreground" value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}
