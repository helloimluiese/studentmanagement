import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { ChartColumn, ChevronLeft, Edit, GraduationCap, Layers, Map as MapIcon, MonitorPlay, Palette, XCircle } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useLocation } from "wouter";
import { WorkspaceShell } from "@/components/WorkspaceShell";
import { ControlTooltip } from "@/components/ui/tooltip";
import { PageSkeleton, PageState } from "@/components/ui/workspace-page";
import { workspaceDestinations, type Destination } from "@/lib/workspaceNavigation";
import { GEO_BOUNDS, isStudentActive } from "@shared/constants";
import type { SchoolRegistry } from "@shared/schema";
import { getSchoolStatus, hasCoordinates, normalizeSchoolName } from "@shared/schoolRegistry";
import {
  ALL_PROGRAM_FILTER,
  buildProgramAnalytics,
  buildProgramSchools,
  getProgramOptions,
  programFilterIsActive,
  getProgramInfo,
  isStudentActiveForProgramGis,
  type ProgramAnalytics,
  type ProgramFilters,
} from "@shared/programIntelligence";
import type { AdminPortalSection } from "@/components/AdminPortalWorkspace";
const AdminPortalWorkspace = lazy(() =>
  import("@/components/AdminPortalWorkspace").then((m) => ({ default: m.AdminPortalWorkspace })),
);
const AdminSchoolRegistry = lazy(() =>
  import("@/components/AdminSchoolRegistry").then((m) => ({ default: m.AdminSchoolRegistry })),
);
const ThesisIntelligenceWorkspace = lazy(() =>
  import("@/components/ThesisIntelligenceWorkspace").then((m) => ({ default: m.ThesisIntelligenceWorkspace })),
);
const ApiSettingsCenter = lazy(() =>
  import("@/components/ApiSettingsCenter").then((m) => ({ default: m.ApiSettingsCenter })),
);
import type { SchoolCluster } from "@/components/MapWrapper";
const MapWrapper = lazy(() => import("@/components/MapWrapper"));
const StagedImports = lazy(() => import("./StudentManagement"));
const ReferralWorkspace = lazy(() => import("@/components/ReferralWorkspace"));
import {
  DEFAULT_MAP_DISPLAY_SETTINGS,
  type AnalyticsVisibility,
  type DrawDisplaySettings,
  type MapDisplaySettings,
} from "@/lib/mapSettings";
const SchoolFormDialog = lazy(() => import("@/components/SchoolFormDialog").then(module => ({ default: module.SchoolFormDialog })));
const DuplicateSchoolReviewModal = lazy(() => import("@/components/DuplicateSchoolReviewModal").then(module => ({ default: module.DuplicateSchoolReviewModal })));
const BulkMergeReviewModal = lazy(() => import("@/components/BulkMergeReviewModal").then(module => ({ default: module.BulkMergeReviewModal })));
import { useDeleteSchool, useSchools } from "@/hooks/use-schools";
import { useGisOverview, useImportLogs, useProcessedStudents } from "@/hooks/use-gis-admin";
import { useAuth } from "@/hooks/use-auth";
import { canAccessStaffPage } from "@shared/staffAccess";
import { useToast } from "@/hooks/use-toast";
import { refreshRegistryMapping, saveVerifiedPin } from "@/lib/gisRegistry";
import { isBarangayScholar } from "@shared/scholarBarangayResolver";
import { reconcileStudents } from "@shared/studentIdentity";

import { cn } from "@/lib/utils";
import { exitFullscreenSafe, getFullscreenElement, requestFullscreenOnElement } from "@/lib/presentationFullscreen";
import { useQuery } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

const STORAGE_PREFIX = "trimex-gis-core";

const defaultAnalyticsVisibility: AnalyticsVisibility = {
  densityLegend: true,
  schoolStats: false,
  municipalitySummary: false,
  enrollmentOverlay: false,
  heatmap: false,
  charts: false,
  summaryBadge: true,
  summaryFeederCount: true,
  summaryEnrollmentTotal: true,
  floatingPanels: true,
};

const defaultMapSettings: MapDisplaySettings = DEFAULT_MAP_DISPLAY_SETTINGS;

const defaultDrawSettings: DrawDisplaySettings = {
  showDrawings: true,
  lockDrawingMode: false,
  annotationVisibility: true,
};

const defaultPresentationSettings = {
  cleanFullscreen: true,
  markerOnly: false,
};

const defaultSystemSettings = {
  compactMode: false,
};

const allPrograms: ProgramFilters = { college: ALL_PROGRAM_FILTER, program: ALL_PROGRAM_FILTER, track: ALL_PROGRAM_FILTER };
const emptySchools: SchoolRegistry[] = [];

export default function Dashboard({ destination }: { destination: Destination }) {
  const { user } = useAuth();
  const canOpenMap = Boolean(user && canAccessStaffPage(user, "map"));
  const [, navigate] = useLocation();
  const { panel } = destination;
  const mainTab = panel === "map" || panel === "analytics" || panel === "referrals" || panel === "staging" ? panel : "admin";
  const adminTab = mainTab === "admin" ? panel as AdminPortalSection : "overview";
  const showsMapData = mainTab === "map" || mainTab === "analytics";
  const needsRoster = showsMapData || ["students", "registry", "archives"].includes(panel) || destination.section === "live-feed";
  const needsSchools = showsMapData || ["students", "registry", "unmapped", "archives"].includes(panel) || destination.section === "live-feed";
  const openAdminSection = (section: AdminPortalSection, subsection?: string) => {
    const page = section === "queue" ? "unmapped" : section === "feed" || section === "import-logs" ? "data" : section;
    const tab = subsection ?? (section === "feed" ? "live-feed" : section === "import-logs" ? "import-logs" : undefined);
    const entry = workspaceDestinations.find(item => item.panel === page && (!tab || item.section === tab));
    if (entry) navigate(entry.path);
  };
  const { toast } = useToast();
  const [showAcronymsOnly, setShowAcronymsOnly] = useState(false);
  const schoolsQuery = useSchools(needsSchools);
  const schools = schoolsQuery.data ?? emptySchools;
  const isLoading = schoolsQuery.isLoading;
  const lastUpdatedMs = schoolsQuery.dataUpdatedAt || 0;
  const processedStudentsQuery = useProcessedStudents(needsRoster, showsMapData ? mainTab : "students");
  const processedStudents = useMemo(() => reconcileStudents(processedStudentsQuery.data ?? []).rows, [processedStudentsQuery.data]);
  const studentDataMessage = processedStudentsQuery.isError
    ? "Could not load student records."
    : !processedStudentsQuery.data
      ? "Loading student records..."
      : processedStudents.length === 0
        ? "No student records yet."
        : undefined;
  const gist = useGisOverview(panel === "overview");
  const importsQuery = useImportLogs(user?.role === "admin" && (panel === "overview" || destination.section === "import-logs"));
  const pageDataLoading = mainTab !== "map" && (
    (needsRoster && processedStudentsQuery.isLoading)
    || (needsSchools && schoolsQuery.isLoading)
    || (panel === "overview" && gist.isLoading)
    || (destination.section === "import-logs" && importsQuery.isLoading)
  );
  const { data: dbBarangays = [] } = useQuery<any[]>({ queryKey: ["/api/barangay-registry"], enabled: mainTab === "map" });
  const { data: departments = [] } = useQuery<any[]>({ queryKey: ["/api/departments"] });
  const schoolPinsPending = useRef(new Set<number>());
  const deleteSchool = useDeleteSchool();
  const [mapSettings, setMapSettings] = usePersistentState<MapDisplaySettings>(`${STORAGE_PREFIX}:map-v2`, defaultMapSettings);
  const [drawSettings, setDrawSettings] = usePersistentState<DrawDisplaySettings>(`${STORAGE_PREFIX}:draw`, defaultDrawSettings);
  const [analyticsVisibility, setAnalyticsVisibility] = usePersistentState<AnalyticsVisibility>(`${STORAGE_PREFIX}:analytics`, defaultAnalyticsVisibility);
  const [presentationSettings, setPresentationSettings] = usePersistentState(`${STORAGE_PREFIX}:presentation`, defaultPresentationSettings);
  const [systemSettings, setSystemSettings] = usePersistentState(`${STORAGE_PREFIX}:system`, defaultSystemSettings);
  const [isPresenting, setIsPresenting] = usePersistentState(`${STORAGE_PREFIX}:presenting`, false);
  const [isTouring, setIsTouring] = usePersistentState(`${STORAGE_PREFIX}:touring`, false);
  const [sidebarCollapsed, setSidebarCollapsed] = usePersistentState(`${STORAGE_PREFIX}:sidebar-collapsed`, false);
  const [selectedMapSchoolId, setSelectedMapSchoolId] = useState<number | null>(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const reduceMapMotion = useReducedMotion();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [bulkMergeOpen, setBulkMergeOpen] = useState(false);
  const [savedMapViewMode, setMapViewMode] = usePersistentState<"schools" | "scholars">(`${STORAGE_PREFIX}:map-view-mode`, "schools");
  const mapViewMode = mainTab === "map" ? savedMapViewMode : "schools";
  const [editingSchool, setEditingSchool] = useState<SchoolRegistry | null>(null);
  const [reviewingDuplicateSchool, setReviewingDuplicateSchool] = useState<SchoolRegistry | null>(null);
  const [reviewingOriginalSchool, setReviewingOriginalSchool] = useState<SchoolRegistry | null>(null);
  const [selectedCoords, setSelectedCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [registrySearch, setRegistrySearch] = useState("");
  const [savedProgramFilters, setProgramFilters] = usePersistentState<ProgramFilters>(`${STORAGE_PREFIX}:program-filters`, allPrograms);
  const programFilters = mainTab === "map" ? savedProgramFilters : allPrograms;
  const [programSort, setProgramSort] = usePersistentState(`${STORAGE_PREFIX}:program-sort`, "filtered-desc");
  const [selectedCluster, setSelectedCluster] = useState<SchoolCluster | null>(null);
  const chooseMapMode = (mode: "schools" | "scholars") => {
    if (mode !== savedMapViewMode) {
      setSelectedMapSchoolId(null);
      setSelectedCluster(null);
    }
    setMapViewMode(mode);
  };

  const presentationStageRef = useRef<HTMLDivElement>(null);
  const presentationBrowserFullscreenRef = useRef(false);
  const isPresentingRef = useRef(isPresenting);
  isPresentingRef.current = isPresenting;
  const mainTabRef = useRef(mainTab);
  mainTabRef.current = mainTab;
  const cleanFullscreenRef = useRef(presentationSettings.cleanFullscreen);
  cleanFullscreenRef.current = presentationSettings.cleanFullscreen;

  const applyPresentation = useCallback(
    (next: boolean) => {
      if (!next) {
        presentationBrowserFullscreenRef.current = false;
        void exitFullscreenSafe();
        setIsPresenting(false);
        setIsTouring(false);
        return;
      }
      setMobileSidebarOpen(false);
      setIsPresenting(true);
    },
    [setIsPresenting, setIsTouring],
  );

  useEffect(() => {
    if (!isPresenting || !presentationSettings.cleanFullscreen || mainTab !== "map") return;
    const stage = presentationStageRef.current;
    if (!stage || getFullscreenElement() === stage) return;
    let cancelled = false;
    queueMicrotask(() => {
      void (async () => {
        const ok = await requestFullscreenOnElement(stage);
        if (!cancelled && ok) presentationBrowserFullscreenRef.current = true;
      })();
    });
    return () => {
      cancelled = true;
    };
  }, [isPresenting, mainTab, presentationSettings.cleanFullscreen]);

  useEffect(() => {
    if (!presentationSettings.cleanFullscreen) {
      presentationBrowserFullscreenRef.current = false;
      void exitFullscreenSafe();
    }
  }, [presentationSettings.cleanFullscreen]);

  useEffect(() => {
    const onFullscreenChange = () => {
      if (!cleanFullscreenRef.current || !isPresentingRef.current || mainTabRef.current !== "map") return;
      if (getFullscreenElement() != null) return;
      if (!presentationBrowserFullscreenRef.current) return;
      presentationBrowserFullscreenRef.current = false;
      setIsPresenting(false);
      setIsTouring(false);
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange as EventListener);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", onFullscreenChange as EventListener);
    };
  }, [setIsPresenting, setIsTouring]);

  useEffect(() => {
    if (mainTab !== "map") {
      presentationBrowserFullscreenRef.current = false;
      void exitFullscreenSafe();
    }
  }, [mainTab]);

  const programOptions = useMemo(() => getProgramOptions(processedStudents), [processedStudents, departments]);
  const unmappedBarangayId = Number.MIN_SAFE_INTEGER;
  const programSchools = useMemo(() => {
    if (!showsMapData) return [];
    if (mapViewMode !== "scholars") return buildProgramSchools(schools, processedStudents, programFilters);

    const locations = dbBarangays.filter(b => b.isActive !== false && b.id && b.barangayName && b.municipality)
      .map(b => ({
        id: -b.id,
        schoolId: "brgy-" + b.id,
        schoolName: b.barangayName,
        normalizedSchoolName: b.normalizedName,
        schoolType: "Barangay",
        sector: "Public",
        municipality: b.municipality,
        province: b.province,
        barangay: b.barangayName,
        address: [b.barangayName, b.municipality, b.province].filter(Boolean).join(", ") || null,
        latitude: b.latitude,
        longitude: b.longitude,
        source: "Barangay registry",
        isActive: true,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
        deletedAt: null,
        deletedBy: null,
      }));
    locations.push({
      id: unmappedBarangayId, schoolId: "unmapped", schoolName: "Unmapped / Special Cases",
      normalizedSchoolName: "unmapped special cases", schoolType: "Special", sector: "Public",
      municipality: null, province: null, barangay: "Unmapped", address: null, latitude: null, longitude: null,
      source: "Scholar Mapping", isActive: true, createdAt: new Date(0), updatedAt: new Date(0), deletedAt: null, deletedBy: null,
    });
    const scholars = processedStudents.filter(s => isBarangayScholar(s.iskolarNiKap) && isStudentActiveForProgramGis(s)).map(student => ({
      ...student, resolvedSchoolRegistryId: student.resolvedBarangayRegistryId == null ? unmappedBarangayId : -student.resolvedBarangayRegistryId,
    }));
    const populated = buildProgramSchools(locations, scholars, programFilters);
    if (programFilterIsActive(programFilters)) return populated;
    const populatedIds = new Set(populated.map(location => location.id));
    return [...populated, ...locations.filter(location => !populatedIds.has(location.id)).map(location => ({
      ...location, totalStudentCount: 0, filteredStudentCount: 0, studentCount: 0, programDistribution: [],
      dominantProgram: undefined, dominantDepartment: undefined,
    }))];
  }, [showsMapData, schools, processedStudents, programFilters, mapViewMode, dbBarangays, unmappedBarangayId]);

  const filteredProcessedStudents = useMemo(() => {
    if (mapViewMode === "scholars") {
      const scholars = processedStudents.filter(s => isBarangayScholar(s.iskolarNiKap) && isStudentActiveForProgramGis(s));
      if (selectedMapSchoolId === null) return scholars;
      return scholars.filter(s => selectedMapSchoolId === unmappedBarangayId
        ? s.resolvedBarangayRegistryId == null : s.resolvedBarangayRegistryId === -selectedMapSchoolId);
    }
    return processedStudents.filter(student => student.schoolResolutionMethod !== "ineligible" &&
      (mainTab !== "map" || selectedMapSchoolId === null || student.resolvedSchoolRegistryId === selectedMapSchoolId));
  }, [processedStudents, selectedMapSchoolId, mapViewMode, unmappedBarangayId, mainTab]);

  const totalStudents = useMemo(() => {
    return filteredProcessedStudents.filter((student) => {
      // 1. Check if student is active
      if (!isStudentActiveForProgramGis(student)) return false;

      // 2. Check if matches program filters
      const info = getProgramInfo(student.course);
      if (!info) return !programFilterIsActive(programFilters);

      if (programFilters.college !== ALL_PROGRAM_FILTER && info.department !== programFilters.college) return false;
      if (programFilters.program !== ALL_PROGRAM_FILTER && info.program !== programFilters.program) return false;
      if (programFilters.track !== ALL_PROGRAM_FILTER && (info.track || "General") !== programFilters.track) return false;
      
      return true;
    }).length;
  }, [filteredProcessedStudents, programFilters, departments]);

  const mapStudentDataMessage = studentDataMessage ?? (totalStudents === 0
    ? mapViewMode === "scholars" ? "No scholars in this view." : "No enrollees in this view."
    : undefined);

  const programAnalytics = useMemo(() => {
    const analytics = buildProgramAnalytics(programSchools, programFilters, filteredProcessedStudents);
    return {
      ...analytics,
      totalStudents,
    };
  }, [programFilters, programSchools, totalStudents, filteredProcessedStudents, departments]);


  const mappedSchools = useMemo(() => {
    let schools = programSchools.filter(hasCoordinates);
    if (selectedMapSchoolId) {
      schools = schools.filter(s => s.id === selectedMapSchoolId);
    }
    return schools;
  }, [programSchools, selectedMapSchoolId]);

  const mappedStudentsCount = useMemo(() => {
    return mappedSchools
      .filter((school) => {
        if (school.schoolName === "Unspecified") return false;
        const lat = school.latitude;
        const lng = school.longitude;
        if (lat === null || lng === null) return false;
        return lat >= GEO_BOUNDS.LAGUNA.minLat && lat <= GEO_BOUNDS.LAGUNA.maxLat && 
               lng >= GEO_BOUNDS.LAGUNA.minLng && lng <= GEO_BOUNDS.LAGUNA.maxLng;
      })
      .reduce((sum, school) => sum + school.filteredStudentCount, 0);
  }, [mappedSchools]);
  
  const legendOffsetPx = isPresenting || sidebarCollapsed ? 16 : 336;
  const municipalityCount = useMemo(() => {
    const schoolsToCount = selectedMapSchoolId 
      ? programSchools.filter(s => s.id === selectedMapSchoolId)
      : programSchools;
    return new Set(schoolsToCount.map((school) => (school.municipality || "").trim()).filter(Boolean)).size;
  }, [programSchools, selectedMapSchoolId]);
  const sortedProgramSchools = useMemo(() => {
    if (mapViewMode === "scholars") {
      return [...programSchools].sort((a, b) => b.studentCount - a.studentCount);
    }
    return sortProgramSchools(programSchools, programSort);
  }, [programSchools, programSort, mapViewMode]);
  const { duplicateIds, duplicateMasterMap } = useMemo(() => findDuplicateSchoolInfo(schools), [schools]);
  const filteredSchools = useMemo(() => {
    let result = schools;
    if (showAcronymsOnly) {
      result = result.filter((s) => {
        const name = s.schoolName.trim();
        const noSpace = name.replace(/\s+/g, "");
        if (noSpace.length <= 8 && noSpace === noSpace.toUpperCase()) return true;
        return false;
      });
    }

    const query = registrySearch.trim().toLowerCase();
    if (!query) return result;
    return result.filter((school) =>
      [school.schoolName, school.municipality, school.schoolType, school.isActive]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query)),
    );
  }, [registrySearch, schools, showAcronymsOnly]);

  const studentOriginsMap = useMemo(() => {
    const map = new Map<number, string>();
    const schoolStudents = new Map<number, { municipality: string; province: string }[]>();
    
    for (const s of processedStudents) {
      if (!s.resolvedSchoolRegistryId) continue;
      if (!s.municipality && !s.province) continue;
      
      const students = schoolStudents.get(s.resolvedSchoolRegistryId) || [];
      students.push({ municipality: s.municipality || "", province: s.province || "" });
      schoolStudents.set(s.resolvedSchoolRegistryId, students);
    }
  
    for (const [schoolId, students] of Array.from(schoolStudents.entries())) {
      const mCount = new Map<string, number>();
      for (const s of students) {
        if (s.municipality) mCount.set(s.municipality, (mCount.get(s.municipality) || 0) + 1);
      }
      const topMunicipality = Array.from(mCount.entries()).sort((a,b) => b[1] - a[1])[0]?.[0];
      
      const pCount = new Map<string, number>();
      for (const s of students) {
        if (s.province) pCount.set(s.province, (pCount.get(s.province) || 0) + 1);
      }
      const topProvince = Array.from(pCount.entries()).sort((a,b) => b[1] - a[1])[0]?.[0];
  
      const origin = [topMunicipality, topProvince].filter(Boolean).join(", ");
      map.set(schoolId, origin);
    }
    return map;
  }, [processedStudents]);

  const openAddSchool = useCallback((coords?: { latitude: number; longitude: number }) => {
    setEditingSchool(null);
    setSelectedCoords(coords || null);
    setDialogOpen(true);
  }, []);

  const openEditSchool = useCallback((school: SchoolRegistry) => {
    setEditingSchool(school);
    setSelectedCoords(null);
    setDialogOpen(true);
  }, []);

  const geolocateSchool = async (school: SchoolRegistry) => {
    if (schoolPinsPending.current.has(school.id)) return false;
    schoolPinsPending.current.add(school.id);
    try {
      await saveVerifiedPin("school", school.id);
      await refreshRegistryMapping(queryClient, "school");
      toast({ title: "School pin saved", description: school.schoolName });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unable to geolocate school.";
      toast({ title: "School pin unavailable", description: message, variant: "destructive" });
      return false;
    } finally {
      schoolPinsPending.current.delete(school.id);
    }
  };

  const removeDuplicate = async (school: SchoolRegistry) => {
    const master = duplicateMasterMap.get(school.id);
    if (master) {
      setReviewingOriginalSchool(master);
      setReviewingDuplicateSchool(school);
    } else {
      const key = normalizeSchoolName(school.normalizedSchoolName || school.schoolName);
      const matches = schools.filter(s => normalizeSchoolName(s.normalizedSchoolName || s.schoolName) === key);
      const otherMatches = matches.filter(s => s.id !== school.id);
      if (otherMatches.length > 0) {
        setReviewingOriginalSchool(otherMatches[0]);
        setReviewingDuplicateSchool(school);
      }
    }
  };

  const updateMapSetting = <K extends keyof MapDisplaySettings>(key: K, value: MapDisplaySettings[K]) => {
    setMapSettings((current) => ({ ...current, [key]: value }));
  };

  const updateDrawSetting = (key: keyof DrawDisplaySettings, checked: boolean) => {
    setDrawSettings((current) => ({ ...current, [key]: checked }));
  };

  const updateAnalyticsVisibility = (key: keyof AnalyticsVisibility, checked: boolean) => {
    setAnalyticsVisibility((current) => ({ ...current, [key]: checked }));
  };

  const isSchoolsMap = mapViewMode === "schools";
  const schoolFilters = mainTab === "map" && isSchoolsMap && (
    <ProgramFiltersPanel
      filters={programFilters}
      options={programOptions}
      sort={programSort}
      onFiltersChange={setProgramFilters}
      onSortChange={setProgramSort}
      schoolsList={programSchools.map(school => ({ value: String(school.id), label: school.schoolName }))}
      selectedSchoolId={selectedMapSchoolId}
      onSchoolChange={setSelectedMapSchoolId}
      dropdownContainer={isPresenting ? presentationStageRef.current : undefined}
    />
  );
  const locationsList = (
    <ProgramSchoolList
      title={isSchoolsMap ? "Schools" : "Barangays"}
      schools={sortedProgramSchools}
      selectedSchoolId={selectedMapSchoolId}
      onSelectSchool={id => setSelectedMapSchoolId(current => current === id ? null : id)}
      showDominantProgram={isSchoolsMap && programFilterIsActive(programFilters)}
    />
  );

  return (
    <div
      className={cn(
        "gis-app-shell flex h-full w-full min-h-0 flex-col overflow-hidden bg-background",
        systemSettings.compactMode && "workspace-compact",
        isPresenting && mainTab === "map" && "dashboard-presentation-root",
      )}
    >
      <WorkspaceShell path={destination.path} hideChrome={mainTab === "map" && isPresenting}>
        {mainTab === "map" && (
            <div
              id="gis-presentation-stage"
              ref={presentationStageRef}
              className={cn(
                "presentation-stage relative isolate flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-100",
                "transition-opacity duration-300 ease-out motion-reduce:transition-none",
                isPresenting && "min-h-[100dvh]",
              )}
            >
            {!isPresenting && (
              <ControlTooltip label={mobileSidebarOpen ? "Close map stats" : "Map stats"}>
              <Button
                variant="outline"
                className="gis-map-action absolute left-3 top-3 z-[1140] lg:hidden"
                onClick={() => setMobileSidebarOpen(open => !open)}
                aria-label="Open map filters and stats"
                aria-expanded={mobileSidebarOpen}
              >
                <ChartColumn aria-hidden />
              </Button>
              </ControlTooltip>
            )}

            {/* PRESENTATION SETTINGS OVERLAY */}
            {isPresenting && (
              <div className="absolute left-3 right-3 top-3 z-[9999] flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border bg-card p-2 shadow-sm md:left-1/2 md:right-auto md:w-max md:-translate-x-1/2">
                <div className="hidden items-center gap-2 border-r border-border pr-3 lg:flex">
                  <MonitorPlay className="h-4 w-4 text-primary" />
                  <span className="text-sm font-bold text-foreground">Presentation</span>
                </div>
                
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <div className="flex items-center gap-2">
                    <Switch 
                      id="clean-fs" 
                      checked={presentationSettings.cleanFullscreen} 
                      onCheckedChange={(checked) => setPresentationSettings(c => ({ ...c, cleanFullscreen: checked }))} 
                      className="scale-75 data-[state=checked]:bg-primary" 
                    />
                    <Label htmlFor="clean-fs" className="cursor-pointer text-xs font-semibold text-muted-foreground">Clean fullscreen</Label>
                  </div>
                  
                  <div className="flex items-center gap-2">
                    <Switch 
                      id="marker-only" 
                      checked={presentationSettings.markerOnly} 
                      onCheckedChange={(checked) => {
                        setPresentationSettings(c => ({ ...c, markerOnly: checked }));
                        updateMapSetting("overlays", !checked);
                      }}
                      className="scale-75 data-[state=checked]:bg-primary"
                    />
                    <Label htmlFor="marker-only" className="cursor-pointer text-xs font-semibold text-muted-foreground">Marker-only</Label>
                  </div>

                  <div className="flex items-center gap-2">
                    <Switch 
                      id="tour-mode" 
                      checked={isTouring} 
                      onCheckedChange={setIsTouring}
                      className="scale-75 data-[state=checked]:bg-primary"
                    />
                    <Label htmlFor="tour-mode" className="cursor-pointer text-xs font-semibold text-muted-foreground">Tour</Label>
                  </div>
                </div>

                <div className="pl-2">
                  <Button
                    variant="destructive"
                    size="sm"
                    className="h-8 px-2.5 text-xs sm:px-3"
                    onClick={() => applyPresentation(false)}
                  >
                    Exit presentation
                  </Button>
                </div>
              </div>
            )}

            <AnimatePresence initial={false}>
            {mobileSidebarOpen && (
              <motion.button key="stats-backdrop" type="button" tabIndex={-1} aria-label="Close map filters and stats"
                className="absolute inset-0 z-[1150] bg-black/35 lg:hidden"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0, pointerEvents: "none" }}
                transition={{ duration: reduceMapMotion ? 0 : 0.18 }}
                onClick={() => setMobileSidebarOpen(false)} />
            )}
            {mobileSidebarOpen && (
              <motion.aside key="mobile-stats" aria-label="Map filters and stats"
                className="gis-liquid-glass gis-liquid-glass-map absolute left-0 top-0 z-[1160] flex h-full w-[min(320px,calc(100vw-1rem))] flex-col overflow-y-auto border-r border-border/40 bg-card/95 p-3 shadow-xl lg:hidden gis-custom-scrollbar"
                data-gis-draw-occlude="left"
                initial={{ x: reduceMapMotion ? 0 : -20, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: reduceMapMotion ? 0 : -12, opacity: 0, pointerEvents: "none" }}
                transition={{ duration: reduceMapMotion ? 0 : 0.22, ease: [0.2, 0, 0, 1] }}
              >
                <div className="mb-3 flex items-center justify-between gap-2 border-b border-border/60 pb-2.5">
                  <div className="flex items-center gap-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">GIS Stats</h3>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 shrink-0 text-muted-foreground hover:bg-muted/80 hover:text-foreground"
                    onClick={() => setMobileSidebarOpen(false)}
                    title="Close sidebar"
                    aria-label="Close map sidebar"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </Button>
                </div>

                <MapModeControl mode={mapViewMode} onChange={chooseMapMode} />

                <div className="flex min-h-0 flex-1 flex-col gap-2.5 [&>*]:shrink-0">
                  {schoolFilters}
                  {selectedCluster && (
                    <SelectedClusterPanel
                      cluster={selectedCluster}
                      programFilters={programFilters}
                      onClose={() => setSelectedCluster(null)}
                      onEditSchool={openEditSchool}
                      isScholarsMode={mapViewMode === "scholars"}
                    />
                  )}
                  {mapStudentDataMessage ? (
                    <p className="rounded-xl border border-border/50 bg-card/50 px-4 py-3 text-sm text-muted-foreground" role="status">
                      {mapStudentDataMessage}
                    </p>
                  ) : (
                    <>
                      {mapViewMode === "scholars" ? (
                        <Metric label="Total Scholars" value={totalStudents} />
                      ) : (
                        <>
                          <Metric label={programFilterIsActive(programFilters) ? "Filtered Enrollees (GIS)" : "Mapped Enrollees (GIS)"} value={totalStudents} />
                          <Metric label="Municipalities" value={municipalityCount} />
                        </>
                      )}
                      <AnalyticsInsightPanel analytics={programAnalytics} isScholarsMode={mapViewMode === "scholars"} />
                    </>
                  )}
                  <div className="rounded-xl border border-border/50 bg-card/50 px-4 py-3 shadow-sm backdrop-blur-md">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Last Updated</p>
                    <p className="mt-1 truncate font-mono text-xs text-foreground">{lastUpdatedMs ? new Date(lastUpdatedMs).toLocaleString() : "-"}</p>
                  </div>
                  {locationsList}
                </div>
              </motion.aside>
            )}
            </AnimatePresence>

            <AnimatePresence initial={false}>
            {!sidebarCollapsed && (
              <motion.aside key="desktop-stats"
                className="gis-liquid-glass gis-liquid-glass-map absolute left-0 top-0 z-[45] hidden h-full w-[320px] flex-col overflow-y-auto border-r border-border/40 bg-card/95 p-3 shadow-sm lg:flex gis-custom-scrollbar"
                data-gis-draw-occlude="left"
                initial={{ x: reduceMapMotion ? 0 : -16, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: reduceMapMotion ? 0 : -12, opacity: 0, pointerEvents: "none" }}
                transition={{ duration: reduceMapMotion ? 0 : 0.22, ease: [0.2, 0, 0, 1] }}
              >
              <div className="mb-3 flex items-center justify-between gap-2 border-b border-border/60 pb-2.5">
                <div className="flex items-center gap-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">GIS Stats</h3>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 shrink-0 text-muted-foreground hover:bg-muted/80 hover:text-foreground"
                  onClick={() => setSidebarCollapsed(true)}
                  title="Collapse sidebar"
                >
                  <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
                </Button>
              </div>

              <MapModeControl mode={mapViewMode} onChange={chooseMapMode} />

              <div className="flex min-h-0 flex-1 flex-col gap-2.5 [&>*]:shrink-0">
                {schoolFilters}
                {selectedCluster && (
                  <SelectedClusterPanel
                    cluster={selectedCluster}
                    programFilters={programFilters}
                    onClose={() => setSelectedCluster(null)}
                    onEditSchool={openEditSchool}
                  />
                )}
                {mapStudentDataMessage ? (
                  <p className="rounded-xl border border-border/50 bg-card/50 px-4 py-3 text-sm text-muted-foreground" role="status">
                    {mapStudentDataMessage}
                  </p>
                ) : (
                  <>
                    {mapViewMode === "scholars" ? (
                      <Metric label="Total Scholars" value={totalStudents} />
                    ) : (
                      <>
                        <Metric label="Total Enrollees" value={totalStudents} />
                        <Metric label="Mapped Enrollees (GIS)" value={mappedStudentsCount} />
                        <Metric label="Unmapped / Distant" value={totalStudents - mappedStudentsCount} />
                        <Metric label="Municipalities" value={municipalityCount} />
                      </>
                    )}
                    <AnalyticsInsightPanel analytics={programAnalytics} isScholarsMode={mapViewMode === "scholars"} />
                  </>
                )}
                <div className="rounded-xl border border-border/50 bg-card/50 px-4 py-3 shadow-sm backdrop-blur-md">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Last Updated</p>
                  <p className="mt-1 truncate font-mono text-xs text-foreground">{lastUpdatedMs ? new Date(lastUpdatedMs).toLocaleString() : "—"}</p>
                </div>
                {locationsList}
              </div>
            </motion.aside>
            )}
            </AnimatePresence>

            <div className="relative isolate flex h-full min-h-0 min-w-0 flex-1 flex-col">
              {sidebarCollapsed && (
                <ControlTooltip label="Map stats" container={isPresenting ? presentationStageRef.current : undefined}>
                <Button
                  variant="outline"
                  className="gis-map-action absolute left-3 top-3 z-[1140] hidden lg:inline-flex"
                  onClick={() => setSidebarCollapsed(false)}
                  aria-label="Expand map stats"
                  aria-expanded={false}
                >
                  <ChartColumn aria-hidden />
                </Button>
                </ControlTooltip>
              )}
              
              {isPresenting && sidebarCollapsed && selectedCluster && (
                <div className="absolute left-4 top-4 z-[9999] w-[320px] rounded-xl border border-border/60 bg-card/90 p-0 shadow-2xl backdrop-blur-2xl">
                  <SelectedClusterPanel
                    cluster={selectedCluster}
                    programFilters={programFilters}
                    onClose={() => setSelectedCluster(null)}
                    onEditSchool={openEditSchool}
                  />
                </div>
              )}
              <Suspense fallback={<PageSkeleton label="Loading map" layout="map" />}>
              <MapWrapper
                onEditSchool={openEditSchool}
                isPresenting={isPresenting}
                isTouring={isTouring}
                layoutKey={mainTab}
                analyticsVisibility={analyticsVisibility}
                mapSettings={mapSettings}
                drawSettings={drawSettings}
                onAnalyticsVisibilityChange={updateAnalyticsVisibility}
                onMapSettingChange={updateMapSetting}
                onDrawSettingChange={updateDrawSetting}
                onPresentationChange={applyPresentation}
                onTouringChange={setIsTouring}
                onMarkerClick={setSelectedCluster}
                onOpenSettings={() => navigate("/settings")}
                schools={mappedSchools}
                programFilters={programFilters}
                programAnalytics={programAnalytics}
                legendOffsetPx={legendOffsetPx}
              />
              </Suspense>
            </div>
          </div>
        )}

        {pageDataLoading && <PageSkeleton label={`Loading ${destination.label.toLowerCase()}`}
          layout={panel === "overview" ? "dashboard" : panel === "analytics" ? "analytics" : "table"} />}

        {mainTab === "admin" && !pageDataLoading && (
          <Suspense fallback={<PageSkeleton layout={panel === "overview" ? "dashboard" : panel === "settings" ? "settings" : "table"} />}>
              <AdminPortalWorkspace
                duplicateIds={duplicateIds}
                onEditSchool={openEditSchool}
                onSectionChange={openAdminSection}
                subsection={destination.section}
                renderGisWorkspaceSettings={() => (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <SettingsCard icon={<Layers className="h-4 w-4" />} title="Overlays & labels">
                      <SettingSwitch label="GIS overlays" checked={mapSettings.overlays} onChange={(checked) => updateMapSetting("overlays", checked)} />
                      <SettingSwitch label="School name labels" checked={mapSettings.schoolNameLabels ?? defaultMapSettings.schoolNameLabels} onChange={(checked) => updateMapSetting("schoolNameLabels", checked)} />
                      <SettingSwitch label="Barangay area labels" checked={mapSettings.barangayLabels} onChange={(checked) => updateMapSetting("barangayLabels", checked)} />
                      <SettingSwitch label="City / municipality labels" checked={mapSettings.cityLabels} onChange={(checked) => updateMapSetting("cityLabels", checked)} />
                      <SettingSwitch label="Marker clustering" checked={mapSettings.clusters} onChange={(checked) => updateMapSetting("clusters", checked)} />
                      <SettingSwitch label="Program legend" checked={mapSettings.programLegend ?? defaultMapSettings.programLegend} onChange={(checked) => updateMapSetting("programLegend", checked)} />
                    </SettingsCard>


                    <SettingsCard icon={<Palette className="h-4 w-4" />} title="Drawings">
                      <SettingSwitch label="Show drawings" checked={drawSettings.showDrawings} onChange={(checked) => updateDrawSetting("showDrawings", checked)} />
                      <SettingSwitch label="Drawing annotations" checked={drawSettings.annotationVisibility} onChange={(checked) => updateDrawSetting("annotationVisibility", checked)} />
                    </SettingsCard>
                  </div>
                )}
                renderPersonalization={() => (
                  <SettingSwitch label="Compact rows" checked={systemSettings.compactMode}
                    onChange={compactMode => setSystemSettings(current => ({ ...current, compactMode }))} />
                )}
                renderIntegrationControls={() => (
                  <Suspense fallback={<PageSkeleton label="Loading data tools" />}>
                    <ApiSettingsCenter view={destination.section === "maintenance" ? "maintenance" : "sources"} />
                  </Suspense>
                )}
                renderSchoolRegistry={() => (
                  <Suspense fallback={<PageSkeleton label="Loading school directory" />}>
                    {schoolsQuery.isError ? <PageState title="Could not load the school directory" onRetry={() => void schoolsQuery.refetch()} /> : <AdminSchoolRegistry
                      compact
                      duplicateIds={duplicateIds}
                      duplicateMasterMap={duplicateMasterMap}
                      filteredSchools={filteredSchools}
                      isLoading={isLoading}
                      registrySearch={registrySearch}
                      showAcronymsOnly={showAcronymsOnly}
                      onAcronymsToggle={setShowAcronymsOnly}
                      onAdd={() => openAddSchool()}
                      onDelete={(school) => deleteSchool.mutate(school.id)}
                      onEdit={openEditSchool}
                      onGeolocate={geolocateSchool}
                      onRemoveDuplicate={removeDuplicate}
                      onSearchChange={setRegistrySearch}
                      onBulkMergeOpen={() => setBulkMergeOpen(true)}
                      studentOriginsMap={studentOriginsMap}
                    />}
                  </Suspense>
                )}
                gisOverview={gist.data}
                overviewUnavailable={gist.isError}
                retryOverview={() => void gist.refetch()}
                importLogs={importsQuery.data ?? []}
                importLogsLoading={importsQuery.isPending}
                retryImportLogs={importsQuery.isError ? () => void importsQuery.refetch() : undefined}
                processedStudents={processedStudents}
                studentsLoading={processedStudentsQuery.isPending}
                studentDataMessage={studentDataMessage}
                retryStudents={() => void processedStudentsQuery.refetch()}
                schools={schools}
                schoolsUpdatedAt={lastUpdatedMs}
                section={adminTab}
              />
          </Suspense>
        )}

        {mainTab === "staging" && <Suspense fallback={<PageSkeleton />}><StagedImports /></Suspense>}

        {mainTab === "analytics" && !pageDataLoading && (
          <Suspense fallback={<PageSkeleton label="Loading enrollment analytics" layout="analytics" />}>
              <div className="workspace-scroll gis-custom-scrollbar">
                <div className="workspace-page">
                  <ThesisIntelligenceWorkspace
                    processedStudents={processedStudents}
                    loading={processedStudentsQuery.isPending || schoolsQuery.isPending}
                    unavailable={processedStudentsQuery.isError || schoolsQuery.isError}
                    retry={() => { void processedStudentsQuery.refetch(); void schoolsQuery.refetch(); }}
                    programSchools={programSchools}
                    programAnalytics={programAnalytics}
                    onLaunchDefenseMode={canOpenMap ? () => {
                      chooseMapMode("schools");
                      setSelectedMapSchoolId(null);
                      applyPresentation(true);
                      setIsTouring(true);
                      navigate("/map");
                    } : undefined}
                    onSelectSchoolOnMap={canOpenMap ? (schoolId) => {
                      setMapViewMode("schools");
                      setProgramFilters(allPrograms);
                      setSelectedCluster(null);
                      setSelectedMapSchoolId(schoolId);
                      navigate("/map");
                    } : undefined}
                  />
                </div>
              </div>
          </Suspense>
        )}

        {mainTab === "referrals" && (
          <div className="workspace-scroll"><Suspense fallback={<PageSkeleton />}><ReferralWorkspace /></Suspense></div>
        )}
      </WorkspaceShell>

      <Suspense fallback={null}>
      {dialogOpen && <SchoolFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        initialData={editingSchool}
        studentOrigin={editingSchool ? studentOriginsMap.get(editingSchool.id) : undefined}
        defaultCoordinates={selectedCoords ? { latitude: selectedCoords.latitude, longitude: selectedCoords.longitude } : null}
      />}
      
      {reviewingDuplicateSchool && <DuplicateSchoolReviewModal
        open={!!reviewingDuplicateSchool}
        onOpenChange={(open) => {
          if (!open) {
            setReviewingDuplicateSchool(null);
            setReviewingOriginalSchool(null);
          }
        }}
        duplicateSchool={reviewingDuplicateSchool}
        originalSchool={reviewingOriginalSchool}
        studentOriginsMap={studentOriginsMap}
        onDeleteDuplicate={async (school) => {
          await deleteSchool.mutateAsync(school.id);
        }}
        onEdit={(school) => {
          setReviewingDuplicateSchool(null);
          setReviewingOriginalSchool(null);
          openEditSchool(school);
        }}
        onGeocode={geolocateSchool}
      />}
      
      {bulkMergeOpen && <BulkMergeReviewModal
        open={bulkMergeOpen}
        onOpenChange={setBulkMergeOpen}
        schools={schools}
        duplicateIds={duplicateIds}
        duplicateMasterMap={duplicateMasterMap}
        studentOriginsMap={studentOriginsMap}
        onGeolocate={geolocateSchool}
      />}
      </Suspense>
    </div>
  );
}

function MapModeControl({ mode, onChange }: {
  mode: "schools" | "scholars";
  onChange: (mode: "schools" | "scholars") => void;
}) {
  return (
    <div role="group" aria-label="Map mode" className="mb-4 flex gap-1 rounded-lg border bg-muted/40 p-1">
      <Button type="button" size="sm" variant={mode === "schools" ? "secondary" : "ghost"}
        aria-pressed={mode === "schools"} className="flex-1" onClick={() => onChange("schools")}>Schools</Button>
      <Button type="button" size="sm" variant={mode === "scholars" ? "secondary" : "ghost"}
        aria-pressed={mode === "scholars"} className="flex-1" onClick={() => onChange("scholars")}>
        <GraduationCap aria-hidden /> Scholars
      </Button>
    </div>
  );
}

function SelectedClusterPanel({
  cluster,
  programFilters,
  onClose,
  onEditSchool,
  isScholarsMode,
}: {
  cluster: SchoolCluster;
  programFilters: ProgramFilters;
  onClose: () => void;
  onEditSchool: (school: SchoolRegistry) => void;
  isScholarsMode?: boolean;
}) {
  return (
    <div className="rounded-xl border border-border/50 bg-card/60 overflow-hidden flex flex-col mb-1 shadow-sm backdrop-blur-md">
      <div className="flex items-start justify-between border-b border-border/50 bg-muted/30 px-4 py-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            {cluster.schools.length > 1 ? (isScholarsMode ? "Barangay Cluster" : "School Cluster") : (isScholarsMode ? "Barangay" : "Feeder School")}
          </p>
          <h4 className="mt-0.5 font-display text-sm font-bold leading-tight text-foreground">
            {cluster.schools.length > 1 ? `${cluster.schools.length} ${isScholarsMode ? "Barangays" : "feeder schools"}` : cluster.schools[0].name}
          </h4>
        </div>
        <Button variant="ghost" size="icon" className="-mr-2 -mt-1 h-8 w-8 text-muted-foreground hover:bg-muted/80 hover:text-foreground" onClick={onClose}>
          <XCircle className="h-4 w-4" />
        </Button>
      </div>

      <div className="space-y-2 p-3 max-h-[60vh] overflow-y-auto gis-custom-scrollbar">
        {cluster.schools.map((school) => (
          <div key={school.id} className="rounded-lg border border-border/50 bg-card/80 p-3 shadow-sm backdrop-blur-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-foreground">{school.schoolName}</p>
                <p className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground">
                  <MapIcon className="mt-[2px] h-3 w-3 shrink-0" />
                  <span className="leading-snug">{school.municipality || school.province || "—"}</span>
                </p>
                <p className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground">
                  <Layers className="mt-[2px] h-3 w-3 shrink-0" />
                  <span className="leading-snug">{isScholarsMode ? "Scholar Location" : (school.dominantProgram?.collegeName || school.schoolType || "Feeder Institution")}</span>
                </p>
              </div>
              <div className="flex shrink-0 min-w-[3.5rem] flex-col items-center justify-center rounded-lg bg-primary/10 border border-primary/20 px-2.5 py-1.5 text-center text-primary">
                <p className="text-sm font-black font-mono leading-none">{school.filteredStudentCount}</p>
                <p className="mt-1 text-[9px] font-bold uppercase leading-none">Filtered</p>
              </div>
            </div>

            <div className="mt-3 space-y-1.5 text-[11px] text-muted-foreground">
              <div className="flex items-center justify-between border-b border-border/40 pb-1">
                <span className="font-medium text-muted-foreground">Filtered Students</span>
                <strong className="text-foreground font-mono">{school.filteredStudentCount.toLocaleString()}</strong>
              </div>
              <div className="flex items-center justify-between border-b border-border/40 pb-1">
                <span className="font-medium text-muted-foreground">Total Students</span>
                <strong className="text-foreground font-mono">{school.totalStudentCount.toLocaleString()}</strong>
              </div>
              {!isScholarsMode && <div className="flex items-center justify-between pb-1">
                <span className="font-medium text-muted-foreground">Dominant College</span>
                <strong className="truncate max-w-[120px] text-foreground ml-2" title={school.dominantProgram?.college || "Unknown"}>
                  {school.dominantProgram?.college || "Unknown"}
                </strong>
              </div>}
            </div>
            
            {school.programDistribution.length > 0 && (
              <div className="mt-3 rounded-md border border-border/50 bg-muted/20 p-2 shadow-sm">
                <p className="mb-1 text-[10px] font-bold uppercase text-muted-foreground">Program Distribution</p>
                <div className="space-y-1">
                  {school.programDistribution.slice(0, 5).map((entry: any) => (
                    <div key={entry.code} className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full shrink-0 shadow-xs" style={{ backgroundColor: entry.color }} />
                        <span className="truncate text-foreground font-medium">{entry.code}</span>
                      </span>
                      <strong className="text-foreground font-mono">{entry.count}</strong>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <Button
              variant="outline"
              size="sm"
              className="mt-3 h-8 w-full gap-2 border-border/60 bg-muted/40 text-foreground hover:bg-muted/80 font-semibold"
              onClick={() => onEditSchool(school)}
            >
              <Edit className="h-3.5 w-3.5" />
              Update Record
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

function ProgramFiltersPanel({
  filters,
  options,
  sort,
  onFiltersChange,
  onSortChange,
  schoolsList,
  selectedSchoolId,
  onSchoolChange,
  dropdownContainer,
}: {
  filters: ProgramFilters;
  options: ReturnType<typeof getProgramOptions>;
  sort: string;
  onFiltersChange: (next: ProgramFilters | ((current: ProgramFilters) => ProgramFilters)) => void;
  onSortChange: (next: string) => void;
  schoolsList: { value: string; label: string }[];
  selectedSchoolId: number | null;
  onSchoolChange: (id: number | null) => void;
  dropdownContainer?: HTMLElement | null;
}) {
  const active = programFilterIsActive(filters) || selectedSchoolId !== null;
  const updateFilter = (key: keyof ProgramFilters, value: string) => {
    onFiltersChange((current) => ({
      ...current,
      [key]: value,
      ...(key === "college" ? { program: ALL_PROGRAM_FILTER, track: ALL_PROGRAM_FILTER } : {}),
      ...(key === "program" ? { track: ALL_PROGRAM_FILTER } : {}),
    }));
  };

  return (
    <div className="rounded-xl border border-border/50 bg-card/60 p-3 shadow-sm backdrop-blur-md">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-foreground">School filters</p>
        </div>
        {active && (
          <Button
            type="button"
            variant="ghost"
            className="h-7 px-2 text-[11px] text-muted-foreground hover:text-foreground"
            onClick={() => {
              onFiltersChange({ college: ALL_PROGRAM_FILTER, program: ALL_PROGRAM_FILTER, track: ALL_PROGRAM_FILTER });
              onSchoolChange(null);
            }}
          >
            Reset
          </Button>
        )}
      </div>
      <div className="space-y-2">
        <SidebarSelect
          container={dropdownContainer}
          label="College"
          value={filters.college}
          onValueChange={(value) => updateFilter("college", value)}
          items={options.colleges}
          allLabel="All Colleges"
        />
        <SidebarSelect
          container={dropdownContainer}
          label="Program"
          value={filters.program}
          onValueChange={(value) => updateFilter("program", value)}
          items={options.programs}
          allLabel="All Programs"
        />
        <SidebarSelect
          container={dropdownContainer}
          label="Track"
          value={filters.track}
          onValueChange={(value) => updateFilter("track", value)}
          items={options.tracks}
          allLabel="All Tracks"
        />
        <SidebarSelect
          container={dropdownContainer}
          label="School"
          value={selectedSchoolId ? String(selectedSchoolId) : ALL_PROGRAM_FILTER}
          onValueChange={(value) => {
            if (value !== ALL_PROGRAM_FILTER) {
              onFiltersChange({ college: ALL_PROGRAM_FILTER, program: ALL_PROGRAM_FILTER, track: ALL_PROGRAM_FILTER });
            }
            onSchoolChange(value === ALL_PROGRAM_FILTER ? null : Number(value));
          }}
          items={schoolsList}
          allLabel="All Schools"
        />
        <SidebarSelect
          container={dropdownContainer}
          label="Sort"
          value={sort}
          onValueChange={onSortChange}
          items={[
            { value: "filtered-desc", label: "Filtered count" },
            { value: "total-desc", label: "Total count" },
            { value: "name-asc", label: "School A-Z" },
            { value: "municipality-asc", label: "Municipality" },
            { value: "college-asc", label: "College / Department" },
          ]}
        />
      </div>
    </div>
  );
}

function SidebarSelect({
  allLabel,
  container,
  items,
  label,
  onValueChange,
  value,
}: {
  allLabel?: string;
  container?: HTMLElement | null;
  items: Array<{ value: string; label: string }>;
  label: string;
  onValueChange: (value: string) => void;
  value: string;
}) {
  const triggerId = useId();
  return (
    <div className="space-y-1">
      <Label htmlFor={triggerId} className="block text-xs text-muted-foreground">{label}</Label>
      <Select value={value} onValueChange={onValueChange}>
        <SelectTrigger id={triggerId} className="h-11 min-w-0 border-border/60 bg-background text-sm shadow-sm lg:h-9">
          <SelectValue />
        </SelectTrigger>
        <SelectContent container={container} collisionPadding={8} className={cn("w-[var(--radix-select-trigger-width)]", container && "z-[10000]")}>
          {allLabel && <SelectItem value={ALL_PROGRAM_FILTER}>{allLabel}</SelectItem>}
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function ProgramSchoolList({ 
  title = "Schools",
  schools, 
  selectedSchoolId, 
  onSelectSchool,
  showDominantProgram,
}: { 
  title?: string;
  schools: any[]; 
  selectedSchoolId?: number | null;
  onSelectSchool?: (id: number) => void;
  showDominantProgram?: boolean;
}) {
  return (
    <div className="flex min-h-40 flex-1 flex-col overflow-hidden rounded-xl border border-border/50 bg-card/60 p-3 shadow-sm backdrop-blur-md">
      <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{title}</p>
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1 gis-custom-scrollbar">
        {schools.length === 0 ? (
          <p className="rounded-md border border-border/40 bg-muted/20 px-2 py-3 text-center text-xs text-muted-foreground shadow-sm">No {title.toLowerCase()} match the active filters.</p>
        ) : (
          schools.slice(0, 80).map((school) => {
            const isSelected = selectedSchoolId === school.id;
            return (
              <button
                type="button"
                key={school.id}
                aria-pressed={isSelected}
                onClick={() => onSelectSchool?.(school.id)}
                className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                  isSelected
                    ? "border-primary/60 bg-primary/15 text-primary"
                    : "border-border/40 bg-card/80 hover:bg-muted/50 text-foreground"
                }`}
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full shadow-xs"
                  style={{ backgroundColor: school.dominantProgram?.color || "#cbd5e1" }}
                />
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-xs font-semibold ${isSelected ? "text-primary" : "text-foreground"}`}>{school.schoolName}</span>
                  <span className="block truncate text-[10px] text-muted-foreground">
                    {school.municipality || school.province || "—"}
                    {showDominantProgram && school.dominantProgram?.code ? ` · ${school.dominantProgram.code}` : ""}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className={`block text-xs font-black font-mono ${isSelected ? "text-primary" : "text-foreground"}`}>{school.filteredStudentCount.toLocaleString()}</span>
                  <span className="block text-[10px] text-muted-foreground">of {school.totalStudentCount.toLocaleString()}</span>
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-border/50 bg-card/50 px-3.5 py-3 shadow-sm backdrop-blur-md">
      <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-black text-foreground">{value.toLocaleString()}</p>
    </div>
  );
}

function AnalyticsInsightPanel({ analytics, isScholarsMode }: { analytics: ProgramAnalytics, isScholarsMode?: boolean }) {
  return (
    <div className="rounded-xl border border-border/50 bg-card/50 px-3 py-2.5 shadow-sm backdrop-blur-md">
      <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{isScholarsMode ? "Scholar Analytics" : "Program Analytics"}</p>
      <div className="mt-2 space-y-1.5 text-xs">
        <div className="flex items-start justify-between gap-2">
          <span className="shrink-0 text-muted-foreground">{isScholarsMode ? "Top Barangay" : "Top Feeder"}</span>
          <strong className="min-w-0 truncate text-right text-foreground">{analytics.topFeederSchoolRegistry?.schoolName || "None"}</strong>
        </div>
        <div className="flex items-start justify-between gap-2">
          <span className="shrink-0 text-muted-foreground">Top Municipality</span>
          <strong className="min-w-0 truncate text-right text-foreground">{analytics.topMunicipality?.name || "None"}</strong>
        </div>
        {isScholarsMode && (
          <>
            <div className="flex items-start justify-between gap-2">
              <span className="shrink-0 text-muted-foreground">Top Program</span>
              <strong className="min-w-0 truncate text-right text-foreground">{analytics.programDistribution?.[0]?.code || "None"}</strong>
            </div>
            <div className="flex items-start justify-between gap-2">
              <span className="shrink-0 text-muted-foreground">Top Department</span>
              <strong className="min-w-0 truncate text-right text-foreground">{analytics.departmentDistribution?.[0]?.department || "None"}</strong>
            </div>
            <div className="flex items-start justify-between gap-2">
              <span className="shrink-0 text-muted-foreground">Top Track</span>
              <strong className="min-w-0 truncate text-right text-foreground">{analytics.trackDistribution?.[0]?.track || "None"}</strong>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function SettingsCard({
  icon,
  title,
  description,
  children,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Card className="rounded-xl border border-border/60 bg-card/70 shadow-sm backdrop-blur-md">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base text-foreground">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary border border-primary/20">{icon}</span>
          {title}
        </CardTitle>
        {description && <CardDescription className="text-muted-foreground">{description}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-2">{children}</CardContent>
    </Card>
  );
}

function SettingSwitch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border/50 bg-muted/40 hover:bg-muted/60 transition-colors px-3 py-2">
      <span className="text-sm font-semibold text-foreground">{label}</span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

export interface DuplicateInfo {
  duplicateIds: Set<number>;
  duplicateMasterMap: Map<number, SchoolRegistry>;
}

function findDuplicateSchoolInfo(schools: SchoolRegistry[]): DuplicateInfo {
  const duplicateIds = new Set<number>();
  const duplicateMasterMap = new Map<number, SchoolRegistry>();
  const groups = new Map<string, SchoolRegistry[]>();

  schools.forEach((school) => {
    // 1. Group by exact non-zero geocoded coordinates (~1 meter precision)
    if (
      hasCoordinates(school) &&
      typeof school.latitude === "number" &&
      typeof school.longitude === "number" &&
      school.latitude !== 0 &&
      school.longitude !== 0
    ) {
      const coordKey = `COORD-${school.latitude.toFixed(5)},${school.longitude.toFixed(5)}`;
      groups.set(coordKey, [...(groups.get(coordKey) || []), school]);
    }

    // 2. Group by exact normalized name (preserving structural words, minimum 8 characters)
    const rawName = (school.normalizedSchoolName || school.schoolName || "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .trim();

    if (rawName.length >= 8) {
      const muniKey = (school.municipality || "laguna").toLowerCase().replace(/[^a-z0-9]/g, "");
      const nameKey = `STRICTNAME-${muniKey}-${rawName}`;
      groups.set(nameKey, [...(groups.get(nameKey) || []), school]);
    }
  });

  groups.forEach((group) => {
    const uniqueGroup = Array.from(new Map(group.map(s => [s.id, s])).values());
    if (uniqueGroup.length > 1) {
      const sorted = [...uniqueGroup].sort((a, b) => {
        const aVerified = getSchoolStatus(a) === "Verified" ? 1 : 0;
        const bVerified = getSchoolStatus(b) === "Verified" ? 1 : 0;
        if (aVerified !== bVerified) return bVerified - aVerified;

        const aCoords = hasCoordinates(a) ? 1 : 0;
        const bCoords = hasCoordinates(b) ? 1 : 0;
        if (aCoords !== bCoords) return bCoords - aCoords;

        return b.schoolName.length - a.schoolName.length;
      });

      const master = sorted[0];
      const duplicates = sorted.slice(1);

      duplicates.forEach((dup) => {
        duplicateIds.add(dup.id);
        duplicateMasterMap.set(dup.id, master);
      });
    }
  });

  return { duplicateIds, duplicateMasterMap };
}

function sortProgramSchools(schools: any[], sort: string) {
  return schools.slice().sort((a, b) => {
    const nameA = a.schoolName || a.name || "";
    const nameB = b.schoolName || b.name || "";
    if (sort === "total-desc") return b.totalStudentCount - a.totalStudentCount;
    if (sort === "name-asc") return nameA.localeCompare(nameB);
    if (sort === "municipality-asc") return (a.municipality || "").localeCompare(b.municipality || "") || nameA.localeCompare(nameB);
    if (sort === "college-asc") {
      return (a.dominantDepartment?.departmentName || a.dominantProgram?.collegeName || "Unknown").localeCompare(b.dominantDepartment?.departmentName || b.dominantProgram?.collegeName || "Unknown") || nameA.localeCompare(nameB);
    }
    return b.filteredStudentCount - a.filteredStudentCount;
  });
}

function usePersistentState<T>(key: string, defaultValue: T) {
  const [value, setValue] = useState<T>(() => {
    if (typeof window === "undefined") return defaultValue;

    try {
      const stored = window.localStorage.getItem(key);
      if (!stored) return defaultValue;
      const parsed = JSON.parse(stored) as T;
      if (
        defaultValue &&
        parsed &&
        typeof defaultValue === "object" &&
        typeof parsed === "object" &&
        !Array.isArray(defaultValue) &&
        !Array.isArray(parsed)
      ) {
        return { ...defaultValue, ...parsed } as T;
      }
      return parsed;
    } catch {
      return defaultValue;
    }
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(key, JSON.stringify(value));
  }, [key, value]);

  return [value, setValue] as const;
}
