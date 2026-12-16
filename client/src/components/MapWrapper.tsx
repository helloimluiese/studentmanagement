import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
  ZoomControl,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// Guarantee standard raster tile layers (Carto, ESRI, OSM) never request non-integer zoom levels (e.g. 11.25), preventing 404 errors
if (typeof window !== "undefined" && L && L.TileLayer && L.TileLayer.prototype) {
  const originalGetZoomForUrl = (L.TileLayer.prototype as any)._getZoomForUrl;
  if (originalGetZoomForUrl && !(L.TileLayer.prototype as any).__roundedZoomPatched) {
    (L.TileLayer.prototype as any)._getZoomForUrl = function () {
      const z = originalGetZoomForUrl.call(this);
      return typeof z === "number" ? Math.round(z) : z;
    };
    (L.TileLayer.prototype as any).__roundedZoomPatched = true;
  }
}
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Building2,
  Check,
  Compass,
  Edit2,
  Eye,
  EyeOff,
  Globe,
  Heart,
  Layers,
  List,
  Map as MapIcon,
  MapPin,
  Minus,
  MonitorPlay,
  Moon,
  Mountain,
  Navigation,
  PencilLine,
  Plus,
  RotateCcw,
  Sparkles,
  Zap,
  X,
  Wrench,
} from "lucide-react";
import { useSchools } from "@/hooks/use-schools";
import { useMapInteractionProfile } from "@/hooks/useMapInteractionProfile";
import { useDrawing } from "@/hooks/useDrawing";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ControlTooltip } from "@/components/ui/tooltip";
import { Switch } from "@/components/ui/switch";
import { DrawingToolbar } from "./DrawingToolbar";
import { DrawingCanvas } from "./DrawingCanvas";
import { DrawingLabelLayer } from "./DrawingLabelLayer";
import { SchoolRegistry as School } from "@shared/schema";
import { hasCoordinates } from "@shared/schoolRegistry";
import {
  ALL_PROGRAM_FILTER,
  distributionMatchesFilters,
  programFilterIsActive,
  type ProgramAnalytics,
  type ProgramFilters,
} from "@shared/programIntelligence";
type ProgramSchool = any;
import { cn } from "@/lib/utils";
import { debounce } from "@/lib/performanceUtils";
import { resolveAnnotationInteractionPhase } from "@/lib/annotationInteraction";

import {
  LAGUNA_CENTER,
  LAGUNA_BOUNDS,
  PHILIPPINES_BOUNDS,
  BASEMAP_OPTIONS,
  DEFAULT_MAP_DISPLAY_SETTINGS,
  normalizeMapDisplaySettings,
  resolveBasemapTileUrl,
  type BasemapStyle,
  type MapDisplaySettings,
  type AnalyticsVisibility,
  type DrawDisplaySettings,
} from "@/lib/mapSettings";

export type { MapDisplaySettings, AnalyticsVisibility, DrawDisplaySettings, BasemapStyle };


interface MapWrapperProps {
  onEditSchool: (school: School) => void;
  onMarkerClick?: (cluster: SchoolCluster) => void;
  isPresenting?: boolean;
  isTouring?: boolean;
  layoutKey?: string;
  analyticsVisibility: AnalyticsVisibility;
  mapSettings: MapDisplaySettings;
  drawSettings: DrawDisplaySettings;
  onAnalyticsVisibilityChange?: (key: keyof AnalyticsVisibility, checked: boolean) => void;
  onMapSettingChange?: <K extends keyof MapDisplaySettings>(key: K, value: MapDisplaySettings[K]) => void;
  onDrawSettingChange?: (key: keyof DrawDisplaySettings, checked: boolean) => void;
  onPresentationChange?: (presenting: boolean) => void;
  onTouringChange?: (touring: boolean) => void;
  onOpenSettings?: () => void;
  schools?: ProgramSchool[];
  programFilters?: ProgramFilters;
  programAnalytics?: ProgramAnalytics;
  legendOffsetPx?: number;
  isScholarsMode?: boolean;
}

export type MappedSchool = ProgramSchool & { lat: number; lng: number };

export interface SchoolCluster {
  id: string;
  lat: number;
  lng: number;
  schools: MappedSchool[];
  totalStudents: number;
}

function getMarkerColor(count: number) {
  if (count >= 250) return "#e11d48";
  if (count >= 100) return "#2563eb";
  if (count >= 40) return "#0f766e";
  return "#64748b";
}

function getSchoolProgramColor(school: any, filters: ProgramFilters, isScholarsMode?: boolean) {
  if (isScholarsMode) return "#4f46e5"; // Indigo for Scholar mode
  if (programFilterIsActive(filters)) {
    const filteredProgram = school.programDistribution.find((entry: any) => distributionMatchesFilters(entry, filters));
    if (filteredProgram) return filteredProgram.color;
  }
  return school.dominantProgram?.color || getMarkerColor((school as any).filteredStudentCount || (school as any).studentCount);
}

function getClusterProgramColors(cluster: SchoolCluster, filters: ProgramFilters, isScholarsMode?: boolean) {
  if (isScholarsMode) return { primary: "#4f46e5", secondary: "#4338ca" }; // Indigo cluster for scholars

  const programCounts = new Map<string, { color: string; count: number }>();
  for (const school of cluster.schools) {
    const program = programFilterIsActive(filters)
      ? (school as any).programDistribution.find((entry: any) => distributionMatchesFilters(entry, filters))
      : (school as any).dominantProgram;
    if (!program) continue;
    const current = programCounts.get(program.code) || { color: program.color, count: 0 };
    programCounts.set(program.code, { color: program.color, count: current.count + (school as any).filteredStudentCount });
  }
  const sorted = Array.from(programCounts.values()).sort((a, b) => b.count - a.count);
  return {
    primary: sorted[0]?.color || getMarkerColor(cluster.totalStudents),
    secondary: sorted[1]?.color || sorted[0]?.color || getMarkerColor(cluster.totalStudents),
  };
}

function getStableIndex(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash << 5) - hash + id.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash) % 20;
}

function createSchoolIcon(
  cluster: SchoolCluster,
  options: { showLabel: boolean; showNameLabel: boolean; hideLabels: boolean; zoom: number; isPresenting: boolean; programFilters: ProgramFilters; isScholarsMode?: boolean },
) {
  const { showLabel, showNameLabel, hideLabels, zoom, isPresenting, programFilters, isScholarsMode } = options;
  const isCluster = cluster.schools.length > 1;
  const clusterColors = isCluster ? getClusterProgramColors(cluster, programFilters, isScholarsMode) : null;
  const color = clusterColors?.primary || getSchoolProgramColor(cluster.schools[0], programFilters, isScholarsMode);
  const secondaryColor = clusterColors?.secondary || color;
  const countLabel = isCluster ? `${cluster.schools.length}` : `${cluster.totalStudents}`;
  const primaryTitle = isCluster
    ? (isScholarsMode ? `${cluster.schools.length} Barangays` : `${cluster.schools.length} feeder schools`)
    : cluster.schools[0].schoolName;
  const subtitle = isCluster
    ? `${cluster.totalStudents.toLocaleString()} students in this area`
    : `${cluster.schools[0].municipality || "Laguna"} - ${cluster.schools[0].filteredStudentCount.toLocaleString()} students`;
  const meta = isCluster
    ? "Cluster"
    : (isScholarsMode ? "Barangay" : cluster.schools[0].dominantProgram?.code || cluster.schools[0].institutionType || "Feeder Institution");

  const shouldShowNameBadge = !hideLabels && showNameLabel && !isCluster && (zoom >= 13 || (isPresenting && zoom >= 12));
  const stableIndex = getStableIndex(cluster.id);

  return L.divIcon({
    html: `
      <div class="gis-marker ${isCluster ? "gis-marker-cluster" : ""} ${showLabel ? "gis-marker-show-label" : ""}" style="--marker-color:${color}; --marker-secondary-color:${secondaryColor}; animation-delay:${Math.min(stableIndex * 12, 120)}ms">
        <div class="gis-marker-core">
          <div class="gis-pin-svg-wrap">
            <svg class="gis-pin-svg" viewBox="0 0 28 36" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M14 36C14 36 27 22.8 27 13.5C27 6.04416 21.1797 0 14 0C6.8203 0 1 6.04416 1 13.5C1 22.8 14 36 14 36Z" fill="#ffffff" class="gis-pin-border"/>
              <path d="M14 33.5C14 33.5 25 21.2 25 13.5C25 7.42487 20.0751 2.5 14 2.5C7.92487 2.5 3 7.42487 3 13.5C3 21.2 14 33.5 14 33.5Z" fill="${color}" class="gis-pin-fill"/>
              <circle cx="14" cy="13.5" r="9.5" fill="rgba(255,255,255,0.2)" class="gis-pin-glow"/>
            </svg>
            <span class="gis-marker-count ${countLabel.length >= 3 ? "text-tight" : ""}">${countLabel}</span>
          </div>
        </div>
        ${shouldShowNameBadge ? `<div class="gis-marker-name-label" aria-hidden="false">${escapeHtml(primaryTitle)}</div>` : ""}
        ${hideLabels ? "" : `<div class="gis-marker-label" role="tooltip" aria-hidden="${showLabel ? "false" : "true"}">
          <span class="gis-marker-label-title">${escapeHtml(primaryTitle)}</span>
          <span class="gis-marker-label-subtitle">${escapeHtml(subtitle)}</span>
          <span class="gis-marker-label-meta">${escapeHtml(meta)}</span>
        </div>`}
      </div>
    `,
    className: "custom-leaflet-icon",
    iconSize: [28, 36],
    iconAnchor: [14, 35],
    popupAnchor: [0, -32],
  });
}

function escapeHtml(value?: string | null) {
  if (!value) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function mappedSchools(schools: ProgramSchool[] = []): MappedSchool[] {
  return schools
    .filter((school) => {
      if (school.schoolName === "Unspecified") return false;
      if (!hasCoordinates(school)) return false;
      if (((school as any).filteredStudentCount ?? (school as any).studentCount ?? 0) <= 0) return false;
      const lat = school.latitude;
      const lng = school.longitude;
      // Coordinates must lie strictly inside Laguna's bounding box
      return lat >= 13.78 && lat <= 14.58 && lng >= 120.88 && lng <= 121.72;
    })
    .map((school) => ({
      ...school,
      lat: school.latitude,
      lng: school.longitude,
    })) as MappedSchool[];
}

function coerceProgramSchools(schools: School[] = []): ProgramSchool[] {
  return schools.map((school) => ({
    ...school,
    totalStudentCount: (school as any).studentCount,
    filteredStudentCount: (school as any).studentCount,
    programDistribution: [],
  }));
}

function clusterSchools(schools: MappedSchool[], zoom: number, enabled: boolean): SchoolCluster[] {
  const gridSize = enabled ? getGridSize(zoom) : 0;
  if (gridSize === 0) {
    return schools.map((school) => ({
      id: `school-${school.id}`,
      lat: school.lat,
      lng: school.lng,
      schools: [school],
      totalStudents: (school as any).filteredStudentCount,
    }));
  }

  const groups = new Map<string, MappedSchool[]>();
  for (const school of schools) {
    const key = `${Math.round(school.lat / gridSize)}:${Math.round(school.lng / gridSize)}`;
    const group = groups.get(key);
    if (group) group.push(school);
    else groups.set(key, [school]);
  }

  return Array.from(groups.entries()).map(([key, group]) => {
    const totalStudents = group.reduce((sum, school) => sum + (school as any).filteredStudentCount, 0);
    return {
      id: `cluster-${key}`,
      lat: group.reduce((sum, school) => sum + school.lat, 0) / group.length,
      lng: group.reduce((sum, school) => sum + school.lng, 0) / group.length,
      schools: group,
      totalStudents,
    };
  });
}

function getGridSize(zoom: number) {
  if (zoom >= 14) return 0;
  if (zoom >= 13) return 0.008;
  if (zoom >= 12) return 0.016;
  if (zoom >= 11) return 0.03;
  return 0.055;
}

function MapSizeController({
  schools,
  suspendAutoFit,
}: {
  schools: MappedSchool[];
  suspendAutoFit: boolean;
}) {
  const map = useMap();
  const lastFitSignature = useRef("");

  useEffect(() => {
    const invalidate = debounce(() => {
      map.invalidateSize({ animate: false, pan: false });
    }, 50);
    const resizeObserver = new ResizeObserver(invalidate);
    const container = map.getContainer();
    resizeObserver.observe(container);

    // Also observe parent elements for layout changes
    const parent = container.parentElement;
    if (parent) {
      resizeObserver.observe(parent);
    }

    window.addEventListener("resize", invalidate);
    document.addEventListener("fullscreenchange", invalidate);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", invalidate);
      document.removeEventListener("fullscreenchange", invalidate);
    };
  }, [map]);

  useEffect(() => {
    const signature = schools
      .map((school) => `${school.id}:${school.lat.toFixed(4)}:${school.lng.toFixed(4)}`)
      .sort()
      .join("|");

    if (signature === lastFitSignature.current) return;
    lastFitSignature.current = signature;
    if (suspendAutoFit) return;

    const timer = window.setTimeout(() => {
      map.invalidateSize({ animate: false, pan: false });

      if (schools.length > 0) {
        const bounds = L.latLngBounds(schools.map((school) => [school.lat, school.lng] as L.LatLngTuple)).pad(0.18);
        map.fitBounds(bounds, {
          animate: true,
          duration: 0.65,
          paddingTopLeft: [90, 90],
          paddingBottomRight: [90, 90],
          maxZoom: 13,
        });
      } else {
        map.fitBounds(LAGUNA_BOUNDS, { animate: false, padding: [42, 42] });
      }
    }, 220);

    return () => window.clearTimeout(timer);
  }, [schools, map, suspendAutoFit]);

  return null;
}

function ViewportWatcher({ onBoundsChange }: { onBoundsChange: (bounds: L.LatLngBounds) => void }) {
  const debouncedBoundsChange = useMemo(
    () => debounce((bounds: L.LatLngBounds) => onBoundsChange(bounds), 50),
    [onBoundsChange]
  );

  const map = useMapEvents({
    moveend() {
      debouncedBoundsChange(map.getBounds());
    },
    zoomend() {
      debouncedBoundsChange(map.getBounds());
    },
  });

  useEffect(() => {
    debouncedBoundsChange(map.getBounds());
  }, [map, debouncedBoundsChange]);

  return null;
}

function ZoomWatcher({ onZoomChange }: { onZoomChange: (zoom: number) => void }) {
  const map = useMapEvents({
    zoomend() {
      onZoomChange(map.getZoom());
    },
  });

  useEffect(() => onZoomChange(map.getZoom()), [map, onZoomChange]);
  return null;
}

function MapInstanceBridge({ onReady }: { onReady: (map: L.Map) => void }) {
  const map = useMap();

  useEffect(() => {
    onReady(map);
  }, [map, onReady]);

  return null;
}

function TourHandler({ isTouring, schools }: { isTouring: boolean; schools: MappedSchool[] }) {
  const map = useMap();

  useEffect(() => {
    if (!isTouring || schools.length === 0) return;

    const topSchools = [...schools].sort((a, b) => b.filteredStudentCount - a.filteredStudentCount).slice(0, 5);
    let index = 0;

    const tourInterval = window.setInterval(() => {
      const school = topSchools[index];
      map.flyTo([school.lat, school.lng], 14, { duration: 1.7 });
      index = (index + 1) % topSchools.length;
    }, 5200);

    return () => window.clearInterval(tourInterval);
  }, [isTouring, schools, map]);

  return null;
}

const SchoolMarker = memo(function SchoolMarker({
  cluster,
  onEditSchool,
  onMarkerClick,
  isPresenting,
  showLabel,
  showNameLabel,
  hideLabels,
  zoom,
  programFilters,
  isScholarsMode,
}: {
  cluster: SchoolCluster;
  onEditSchool: (school: School) => void;
  onMarkerClick?: (cluster: SchoolCluster) => void;
  isPresenting: boolean;
  showLabel: boolean;
  showNameLabel: boolean;
  hideLabels: boolean;
  zoom: number;
  programFilters: ProgramFilters;
  isScholarsMode?: boolean;
}) {
  const icon = useMemo(
    () => createSchoolIcon(cluster, { showLabel, showNameLabel, hideLabels, zoom, isPresenting, programFilters, isScholarsMode }),
    [cluster, isPresenting, programFilters, showLabel, showNameLabel, hideLabels, zoom, isScholarsMode],
  );

  return (
    <Marker
      position={[cluster.lat, cluster.lng]}
      icon={icon}
      riseOnHover
      eventHandlers={{
        click: () => onMarkerClick?.(cluster),
      }}
    />
  );
});

function AnalyticsOverlays({
  schools,
  visibility,
  overlaysEnabled,
}: {
  schools: MappedSchool[];
  visibility: AnalyticsVisibility;
  overlaysEnabled: boolean;
}) {
  void schools;
  void visibility;
  void overlaysEnabled;
  return null;
}

function getMunicipalityStats(schools: MappedSchool[]) {
  const groups = new Map<string, { schools: number; students: number }>();

  for (const school of schools) {
    const name = school.municipality || "Unspecified";
    const current = groups.get(name) || { schools: 0, students: 0 };
    groups.set(name, {
      schools: current.schools + 1,
      students: current.students + (school as any).filteredStudentCount,
    });
  }

  return Array.from(groups.entries())
    .map(([name, values]) => ({ name, ...values }))
    .sort((a, b) => b.students - a.students);
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border/50 bg-card/70 px-2.5 py-2">
      <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="truncate text-lg font-black text-foreground">{value}</p>
    </div>
  );
}

const scholarDensityLegend = [
  { id: "high", color: "#e11d48", label: "High (250+)" },
  { id: "medium-high", color: "#2563eb", label: "Medium-high (100–249)" },
  { id: "medium", color: "#0f766e", label: "Medium (40–99)" },
  { id: "low", color: "#64748b", label: "Low (1–39)" },
];

function ProgramMapLegend({
  analytics,
  filters,
  leftOffset,
  isScholarsMode,
}: {
  analytics: ProgramAnalytics;
  filters: ProgramFilters;
  leftOffset: number;
  isScholarsMode?: boolean;
}) {
  const [view, setView] = useState<"expanded" | "minimized" | "closed">(
    () => window.matchMedia("(min-width: 768px)").matches ? "expanded" : "minimized",
  );
  const panelId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const expanded = view === "expanded";
  const closed = view === "closed";
  const title = isScholarsMode ? "Scholar density" : "Program legend";
  const description = isScholarsMode ? "Scholars per barangay" :
    [filters.college, filters.program, filters.track].filter(filter => filter !== ALL_PROGRAM_FILTER).join(" / ");
  const legendItems: { id: string; label: string; color: string; count?: number }[] = isScholarsMode
    ? scholarDensityLegend
    : analytics.departmentDistribution.map(item => ({
      id: item.department,
      label: item.departmentName || item.department,
      color: item.color,
      count: item.count,
    }));
  const toggleLabel = `${expanded ? "Minimize" : closed ? "Show" : "Expand"} ${title.toLowerCase()}`;
  const totalLabel = isScholarsMode
    ? (analytics.totalStudents === 1 ? "scholar" : "scholars")
    : (analytics.totalStudents === 1 ? "student" : "students");

  return (
    <div className={cn("program-map-legend", expanded && "program-map-legend-expanded")}
      style={{ "--program-legend-left": `${leftOffset}px` } as CSSProperties}>
      <div className="flex items-center gap-0.5 p-1.5">
        <button ref={toggleRef} type="button"
          className="group flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-[10px] px-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={toggleLabel} title={toggleLabel} aria-expanded={expanded} aria-controls={panelId}
          aria-describedby={closed ? undefined : `${panelId}-total`}
          onClick={() => setView(expanded ? "minimized" : "expanded")}>
          <List className="size-4 shrink-0 text-[var(--workspace-accent-ink)]" aria-hidden />
          <span className="min-w-0 flex-1 py-1">
            <span className="block text-xs font-semibold leading-4">{closed ? "Legend" : title}</span>
            {!closed && <span id={`${panelId}-total`} className={cn("text-[11px] leading-4 tabular-nums text-muted-foreground", !expanded && "sr-only")}>
              {analytics.totalStudents.toLocaleString()} {totalLabel}
            </span>}
          </span>
          {!closed && <span className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground group-hover:text-foreground">
            {expanded ? <Minus className="size-3.5" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
          </span>}
        </button>
        {!closed && (
          <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 rounded-[9px] text-muted-foreground hover:bg-muted/60 hover:text-foreground"
            title={`Close ${title.toLowerCase()}`} aria-label={`Close ${title.toLowerCase()}`}
            onClick={() => {
              setView("closed");
              toggleRef.current?.focus({ preventScroll: true });
            }}>
            <X aria-hidden />
          </Button>
        )}
      </div>
      <div id={panelId} hidden={!expanded} className="program-map-legend-body">
        {description && <p className="mb-2 px-1 text-[11px] leading-snug text-muted-foreground">{description}</p>}
        {legendItems.length ? (
          <ul className="divide-y divide-border/70 rounded-xl bg-muted/45 px-2.5 text-xs">
            {legendItems.map(({ id, color, label, count }) => (
              <li key={id} className="flex min-h-7 items-center gap-2 py-1.5">
                <span className="size-2 shrink-0 self-center rounded-full border border-black/10 dark:border-white/15" style={{ backgroundColor: color }} aria-hidden />
                <span className="min-w-0 flex-1 break-words">{label}</span>
                {count !== undefined && <span className="shrink-0 tabular-nums text-muted-foreground">{count.toLocaleString()}</span>}
              </li>
            ))}
          </ul>
        ) : <p className="rounded-xl bg-muted/45 px-2.5 py-2 text-xs text-muted-foreground">No program matches.</p>}
      </div>
    </div>
  );
}

function MunicipalityLabels({ schools }: { schools: MappedSchool[] }) {
  const labels = useMemo(() => {
    const groups = getMunicipalityStats(schools);
    return groups.map((group) => {
      const members = schools.filter((school) => (school.municipality || "Unspecified") === group.name);
      return {
        name: group.name,
        students: group.students,
        lat: members.reduce((sum, school) => sum + school.lat, 0) / members.length,
        lng: members.reduce((sum, school) => sum + school.lng, 0) / members.length,
      };
    });
  }, [schools]);

  return (
    <>
      {labels.map((label) => (
        <Marker
          key={`municipality-${label.name}`}
          position={[label.lat, label.lng]}
          interactive={false}
          icon={L.divIcon({
            className: "custom-leaflet-icon",
            html: `<div class="gis-municipality-label"><strong>${escapeHtml(label.name)}</strong><span>${label.students.toLocaleString()} students</span></div>`,
            iconSize: [150, 34],
            iconAnchor: [75, 17],
          })}
        />
      ))}
    </>
  );
}

function MapAnnotationClickBridge({
  active,
  onClearSelection,
}: {
  active: boolean;
  onClearSelection: () => void;
}) {
  useMapEvents({
    click: () => {
      if (!active) return;
      (document.activeElement as HTMLElement | null)?.blur?.();
      onClearSelection();
    },
  });
  return null;
}

function getBasemapIcon(id: BasemapStyle) {
  switch (id) {
    case "natgeo":
      return <Heart className="h-3.5 w-3.5 text-amber-600 fill-amber-500/20" />;
    case "street":
      return <Navigation className="h-3.5 w-3.5" />;
    case "minimal":
      return <Sparkles className="h-3.5 w-3.5" />;
    case "topo":
    case "topo-clean":
      return <Mountain className="h-3.5 w-3.5" />;
    case "satellite":
      return <Globe className="h-3.5 w-3.5" />;
    case "dark":
      return <Moon className="h-3.5 w-3.5" />;
    case "osm":
      return <Compass className="h-3.5 w-3.5" />;
    default:
      return <MapIcon className="h-3.5 w-3.5" />;
  }
}

export default function MapWrapper({
  onEditSchool,
  onMarkerClick,
  isPresenting = false,
  isTouring = false,
  layoutKey = "default",
  analyticsVisibility,
  mapSettings,
  drawSettings,
  onAnalyticsVisibilityChange,
  onMapSettingChange,
  onDrawSettingChange,
  onPresentationChange,
  onTouringChange,
  onOpenSettings,
  schools: providedSchools,
  programFilters = {
    college: ALL_PROGRAM_FILTER,
    program: ALL_PROGRAM_FILTER,
    track: ALL_PROGRAM_FILTER,
  },
  programAnalytics,
  legendOffsetPx = 12,
  isScholarsMode,
}: MapWrapperProps) {
  const schoolsQuery = useSchools(providedSchools === undefined);
  const schools = providedSchools || coerceProgramSchools(schoolsQuery.data || []);
  const [mounted, setMounted] = useState(false);
  const [zoom, setZoom] = useState(11);
  const [currentBounds, setCurrentBounds] = useState<L.LatLngBounds | null>(null);
  const [isDrawingEnabled, setIsDrawingEnabled] = usePersistentState("trimex-gis-map:draw-toolbar-open-v2", false);
  const drawing = useDrawing(isDrawingEnabled ? "free" : null);
  const [leafletMap, setLeafletMap] = useState<L.Map | null>(null);

  const customizationTitleId = useId();
  const mapControlsId = useId();
  const [mapControlsOpen, setMapControlsOpen] = useState(false);
  const reduceMapMotion = useReducedMotion();
  const mapTooltipContainer = isPresenting ? document.getElementById("gis-presentation-stage") : undefined;
  const interactionProfile = useMapInteractionProfile();
  const uiMapSettings = useMemo(() => normalizeMapDisplaySettings(mapSettings), [mapSettings]);
  const tileConfig = useMemo(() => resolveBasemapTileUrl(uiMapSettings), [uiMapSettings]);

  const plottedSchools = useMemo(() => mappedSchools(schools || []), [schools]);
  const clusters = useMemo(() => clusterSchools(plottedSchools, zoom, uiMapSettings.clusters), [plottedSchools, zoom, uiMapSettings.clusters]);

  const currentBasemap: BasemapStyle =
    uiMapSettings.mapTheme === "dark"
      ? "dark"
      : uiMapSettings.basemapStyle || (uiMapSettings.minimalistMode ? "minimal" : "street");
  const isCleanTopographic = currentBasemap === "topo-clean";

  const handleSelectBasemap = useCallback((styleId: BasemapStyle) => {
    if (!onMapSettingChange) return;
    onMapSettingChange("basemapStyle", styleId);
    if (styleId === "dark") {
      onMapSettingChange("mapTheme", "dark");
    } else {
      onMapSettingChange("mapTheme", "light");
      if (styleId === "minimal") {
        onMapSettingChange("minimalistMode", true);
      } else {
        onMapSettingChange("minimalistMode", false);
      }
    }
  }, [onMapSettingChange]);

  const handleResetMapSettings = useCallback(() => {
    if (!onMapSettingChange) return;
    (Object.keys(DEFAULT_MAP_DISPLAY_SETTINGS) as Array<keyof MapDisplaySettings>).forEach((key) => {
      onMapSettingChange(key, DEFAULT_MAP_DISPLAY_SETTINGS[key]);
    });
  }, [onMapSettingChange]);
  
  // Performance optimization: only render clusters/markers visible in the current viewport bounds
  const visibleClusters = useMemo(() => {
    if (!currentBounds) return clusters;
    const paddedBounds = currentBounds.pad(0.15); // pad by 15% so pins don't pop out abruptly at screen edges
    return clusters.filter((cluster) => paddedBounds.contains([cluster.lat, cluster.lng]));
  }, [clusters, currentBounds]);

  const showMunicipalityLayer = !isCleanTopographic && uiMapSettings.overlays && (uiMapSettings.barangayLabels || uiMapSettings.cityLabels);

  const annotationLayerActive = Boolean(leafletMap) && drawSettings.showDrawings;
  const annotationInteractionEnabled = annotationLayerActive && drawSettings.annotationVisibility && isDrawingEnabled;

  const annotationPhase = useMemo(
    () =>
      resolveAnnotationInteractionPhase({
        mode: drawing.mode,
        selectedAnnotationId: drawing.selectedAnnotationId,
      }),
    [drawing.mode, drawing.selectedAnnotationId],
  );

  const labelObjects = useMemo(
    () => drawing.objects.filter((object) => object.type === "label"),
    [drawing.objects],
  );

  const setDrawingEnabled = useCallback((enabled: boolean) => {
    setIsDrawingEnabled(enabled);
    drawing.cancelCurrentStroke();
    drawing.setMode(enabled ? "free" : null);
    drawing.setSelectedAnnotationId(null);
  }, [drawing, setIsDrawingEnabled]);

  const handleDeleteSelected = useCallback(() => {
    if (!drawing.selectedAnnotationId) return;
    drawing.deleteObject(drawing.selectedAnnotationId);
  }, [drawing]);
  const handleZoomChange = useCallback((nextZoom: number) => {
    setZoom((currentZoom) => currentZoom === nextZoom ? currentZoom : nextZoom);
  }, []);
  const handleMapReady = useCallback((map: L.Map) => {
    setLeafletMap((currentMap) => currentMap === map ? currentMap : map);
  }, []);

  useEffect(() => setMounted(true), []);

  const handleUndo = useCallback(() => {
    if (drawing.canUndo) {
      drawing.undo();
    }
  }, [drawing]);

  const handleRedo = useCallback(() => {
    if (drawing.canRedo) {
      drawing.redo();
    }
  }, [drawing]);

  const handleClear = useCallback(() => {
    drawing.clear();
  }, [drawing]);

  useEffect(() => {
    const map = leafletMap;
    if (!map) return;
    const bump = () => {
      requestAnimationFrame(() => {
        map.invalidateSize({ animate: false, pan: false });
      });
    };
    document.addEventListener("fullscreenchange", bump);
    document.addEventListener("webkitfullscreenchange", bump as EventListener);
    return () => {
      document.removeEventListener("fullscreenchange", bump);
      document.removeEventListener("webkitfullscreenchange", bump as EventListener);
    };
  }, [leafletMap]);

  if (!mounted) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-slate-100">
        <MapIcon className="h-10 w-10 text-slate-300" />
      </div>
    );
  }

  return (
    <div
      className={cn(
        "relative h-full w-full overflow-hidden bg-[#f8fafc]",
        isDrawingEnabled && "drawing-mode",
        annotationInteractionEnabled && drawing.mode && "draw-tool-active",
        isPresenting && "presenting-map",
      )}
      data-annotation-phase={annotationPhase}
    >
      <MapContainer
        center={LAGUNA_CENTER}
        zoom={11}
        minZoom={4}
        maxZoom={19}
        maxBoundsViscosity={0.75}
        zoomControl={false}
        className="relative z-0 h-full w-full"
        preferCanvas
        zoomSnap={1}
        zoomDelta={1}
        wheelPxPerZoomLevel={120}
        touchZoom
        inertia={true}
        inertiaDeceleration={3000}
        inertiaMaxSpeed={1500}
        easeLinearity={0.2}
        zoomAnimation={true}
        fadeAnimation={true}
        markerZoomAnimation={true}
      >
        <TileLayer
          key={currentBasemap}
          attribution={tileConfig.attribution}
          url={tileConfig.url}
          subdomains={tileConfig.subdomains || "abc"}
          maxNativeZoom={tileConfig.maxNativeZoom}
          maxZoom={19}
          updateWhenIdle
          updateWhenZooming={false}
          keepBuffer={4}
          className={cn(
            uiMapSettings.mapTheme === "dark" && "osm-dark-tiles",
            currentBasemap === "workspace" && "workspace-basemap-tiles",
          )}
        />
        <ZoomControl position="bottomright" />
        <MapInstanceBridge onReady={handleMapReady} />
        <MapSizeController schools={plottedSchools} suspendAutoFit={annotationInteractionEnabled} />
        <ZoomWatcher onZoomChange={handleZoomChange} />
        <ViewportWatcher onBoundsChange={setCurrentBounds} />
        <TourHandler isTouring={isTouring} schools={plottedSchools} />
        <MapAnnotationClickBridge
          active={Boolean(drawing.selectedAnnotationId)}
          onClearSelection={() => drawing.setSelectedAnnotationId(null)}
        />

        <AnalyticsOverlays
          schools={plottedSchools}
          visibility={analyticsVisibility}
          overlaysEnabled={uiMapSettings.overlays}
        />
        {showMunicipalityLayer && <MunicipalityLabels schools={plottedSchools} />}

        {visibleClusters.map((cluster) => (
          <SchoolMarker
            key={cluster.id}
            cluster={cluster}
            onEditSchool={onEditSchool}
            onMarkerClick={(clickedCluster) => {
              if (clickedCluster.schools.length > 1 && leafletMap) {
                leafletMap.flyTo([clickedCluster.lat, clickedCluster.lng], Math.min(zoom + 2, 16), {
                  duration: 0.5,
                });
              }
              onMarkerClick?.(clickedCluster);
            }}
            isPresenting={isPresenting}
            showLabel={false}
            showNameLabel={uiMapSettings.schoolNameLabels}
            hideLabels={isCleanTopographic}
            zoom={zoom}
            programFilters={programFilters}
          />
        ))}
      </MapContainer>

      <DrawingCanvas
        drawing={drawing}
        layerActive={annotationLayerActive}
        interactionEnabled={annotationInteractionEnabled}
        showStrokeAnnotations={drawSettings.annotationVisibility}
        map={leafletMap}
      />

      <DrawingLabelLayer
        map={leafletMap}
        labels={labelObjects}
        visible={annotationLayerActive && drawSettings.annotationVisibility}
        selectedId={drawing.selectedAnnotationId}
        onSelect={drawing.setSelectedAnnotationId}
        onUpdateText={drawing.updateLabelText}
        onUpdateColor={drawing.updateLabelColor}
        onUpdateSize={drawing.updateLabelSize}
        onUpdateStyle={drawing.updateLabelStyle}
        onDelete={drawing.deleteObject}
        onMovePoint={drawing.moveLabelToLatLng}
        interactive={annotationInteractionEnabled && drawing.mode === null}
      />

      {uiMapSettings.programLegend && programAnalytics && programAnalytics.totalStudents > 0 && (
        <ProgramMapLegend
          analytics={programAnalytics}
          filters={programFilters}
          leftOffset={legendOffsetPx}
          isScholarsMode={isScholarsMode}
        />
      )}

      <div className="pointer-events-none absolute right-3 top-3 z-[9999] flex flex-col items-end gap-2">
        <div className="relative flex items-center" data-gis-draw-occlude="right">
          <AnimatePresence initial={false}>
            {mapControlsOpen && (
              <motion.div
                id={mapControlsId}
                key="map-options"
                className="gis-map-tool-palette pointer-events-auto absolute right-full top-0 mr-2 flex h-11 items-center gap-1 rounded-full border px-1 shadow-md"
                data-gis-draw-occlude="right"
                initial={{ opacity: 0, x: reduceMapMotion ? 0 : 8 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: reduceMapMotion ? 0 : 6, pointerEvents: "none" }}
                transition={{ duration: reduceMapMotion ? 0 : 0.22, ease: [0.2, 0, 0, 1] }}
              >
                {onMapSettingChange && (
                  <Popover>
                    <ControlTooltip label="Map layers and theme" container={mapTooltipContainer}>
                    <PopoverTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="gis-map-tool-option"
                        aria-label="Map layers and theme"
                      >
                        <Layers aria-hidden />
                      </Button>
                    </PopoverTrigger>
                    </ControlTooltip>
                    <PopoverContent
                      align="end"
                      sideOffset={10}
                      collisionBoundary={leafletMap?.getContainer()}
                      className="z-[10000] flex w-96 flex-col overflow-hidden rounded-2xl border-border/60 bg-card p-0 text-foreground shadow-2xl"
                      aria-labelledby={customizationTitleId}
                      container={isPresenting ? document.getElementById("gis-presentation-stage") : null}
                    >
                      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-2 sm:px-4">
                        <h4 id={customizationTitleId} className="text-sm font-semibold leading-tight">Map Customization</h4>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-11 gap-1.5 px-2 text-xs"
                            onClick={handleResetMapSettings}
                          >
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                            Reset
                          </Button>
                          <PopoverClose asChild>
                            <Button type="button" variant="ghost" size="icon" className="h-11 w-11" aria-label="Close Map Customization">
                              <X className="h-4 w-4" aria-hidden />
                            </Button>
                          </PopoverClose>
                        </div>
                      </div>

                      <div
                        className="gis-custom-scrollbar min-h-0 touch-pan-y overflow-y-auto overscroll-contain p-3 sm:p-4"
                        tabIndex={0}
                        role="region"
                        aria-label="Map settings"
                      >
                        {/* Basemap Styles Grid */}
                        <div className="mb-4">
                          <h5 className="mb-2 text-sm font-semibold text-foreground">Basemap style</h5>
                          <div className="grid grid-cols-2 gap-2">
                            {BASEMAP_OPTIONS.map((opt) => {
                              const isSelected = currentBasemap === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  aria-pressed={isSelected}
                                  onClick={() => handleSelectBasemap(opt.id)}
                                  className={cn(
                                    "flex flex-col items-start text-left p-2.5 rounded-xl border transition-all text-xs relative overflow-hidden",
                                    opt.previewImage && "col-span-full",
                                    isSelected
                                      ? "border-primary bg-primary/10 text-primary ring-1 ring-primary shadow-sm font-semibold"
                                      : "border-border/60 bg-card/60 hover:bg-muted/50 hover:border-border text-foreground hover:shadow-xs"
                                  )}
                                >
                                  <div className="flex items-center justify-between w-full mb-1">
                                    <div className="flex items-center gap-1.5">
                                      <span className={cn("p-1 rounded-md", isSelected ? "bg-primary text-white" : "bg-muted text-muted-foreground")}>
                                        {getBasemapIcon(opt.id)}
                                      </span>
                                      <span className="font-bold truncate text-[11.5px]">{opt.name}</span>
                                    </div>
                                    {isSelected && <Check className="h-3.5 w-3.5 text-primary shrink-0" strokeWidth={2.5} />}
                                  </div>
                                  <p className="text-[10px] text-muted-foreground leading-tight line-clamp-1">{opt.description}</p>
                                  {opt.previewImage && (
                                    <img src={opt.previewImage} alt="" decoding="async" className="mt-2 h-20 w-full rounded-md object-cover object-[center_40%]" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Performance & Markers */}
                        <div className="mb-4 rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-2.5">
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-1.5">
                              <Zap className="h-3.5 w-3.5 text-emerald-500" />
                              <span className="text-[11px] font-bold uppercase tracking-wider text-foreground">Pins</span>
                            </div>
                          </div>
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-3 min-h-11 py-1">
                              <div className="min-w-0">
                                <Label className="text-xs font-semibold text-foreground cursor-pointer">Marker clustering</Label>
                                <p className="text-[10px] text-muted-foreground leading-none mt-0.5">Group nearby pins at lower zoom levels</p>
                              </div>
                              <Switch
                                aria-label="Marker clustering" checked={uiMapSettings.clusters}
                                onCheckedChange={(v) => onMapSettingChange("clusters", v)}
                                className="data-[state=checked]:bg-emerald-600"
                              />
                            </div>
                            <div className="flex items-center justify-between gap-3 min-h-11 py-1">
                              <div className="min-w-0">
                                <Label className="text-xs font-semibold text-foreground cursor-pointer">School name badges</Label>
                                <p className="text-[10px] text-muted-foreground leading-none mt-0.5">Show titles under pins on high zoom</p>
                              </div>
                              <Switch
                                aria-label="School name badges" checked={!isCleanTopographic && uiMapSettings.schoolNameLabels}
                                disabled={isCleanTopographic}
                                onCheckedChange={(v) => onMapSettingChange("schoolNameLabels", v)}
                              />
                            </div>
                          </div>
                        </div>

                        {/* GIS Layers & Overlays */}
                        <div>
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">GIS Layers &amp; Labels</span>
                          </div>
                          <div className="space-y-1 divide-y divide-border/40">
                            <div className="flex items-center justify-between gap-3 min-h-11 py-1.5">
                              <Label className="text-xs font-medium text-foreground cursor-pointer">Barangay area labels</Label>
                              <Switch
                                aria-label="Barangay area labels" checked={!isCleanTopographic && uiMapSettings.barangayLabels}
                                disabled={isCleanTopographic}
                                onCheckedChange={(v) => onMapSettingChange("barangayLabels", v)}
                              />
                            </div>
                            <div className="flex items-center justify-between gap-3 min-h-11 py-1.5">
                              <Label className="text-xs font-medium text-foreground cursor-pointer">City / municipality labels</Label>
                              <Switch
                                aria-label="City or municipality labels" checked={!isCleanTopographic && uiMapSettings.cityLabels}
                                disabled={isCleanTopographic}
                                onCheckedChange={(v) => onMapSettingChange("cityLabels", v)}
                              />
                            </div>
                            <div className="flex items-center justify-between gap-3 min-h-11 py-1.5">
                              <Label className="text-xs font-medium text-foreground cursor-pointer">GIS overlays</Label>
                              <Switch aria-label="GIS overlays" checked={uiMapSettings.overlays} onCheckedChange={(v) => onMapSettingChange("overlays", v)} />
                            </div>
                            <div className="flex items-center justify-between gap-3 min-h-11 py-1.5">
                              <Label className="text-xs font-medium text-foreground cursor-pointer">Program legend</Label>
                              <Switch aria-label="Program legend" checked={uiMapSettings.programLegend} onCheckedChange={(v) => onMapSettingChange("programLegend", v)} />
                            </div>
                          </div>
                        </div>
                      </div>
                    </PopoverContent>
                  </Popover>
                )}

                {onPresentationChange && (
                  <ControlTooltip label={isPresenting ? "Exit presentation" : "Presentation mode"} container={mapTooltipContainer}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="gis-map-tool-option"
                    aria-label={isPresenting ? "Exit presentation" : "Presentation mode"}
                    aria-pressed={isPresenting}
                    onClick={() => onPresentationChange(!isPresenting)}
                  >
                    <MonitorPlay aria-hidden />
                  </Button>
                  </ControlTooltip>
                )}

                {onDrawSettingChange && (
                  <ControlTooltip label={drawSettings.annotationVisibility ? "Hide annotations" : "Show annotations"} container={mapTooltipContainer}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="gis-map-tool-option"
                    aria-label="Show map annotations"
                    aria-pressed={drawSettings.annotationVisibility}
                    onClick={() => onDrawSettingChange("annotationVisibility", !drawSettings.annotationVisibility)}
                  >
                    {drawSettings.annotationVisibility ? (
                      <Eye aria-hidden />
                    ) : (
                      <EyeOff aria-hidden />
                    )}
                  </Button>
                  </ControlTooltip>
                )}

                <ControlTooltip label={isDrawingEnabled ? "Close drawing tools" : "Draw"} container={mapTooltipContainer}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="gis-map-tool-option"
                    disabled={drawSettings.lockDrawingMode && isDrawingEnabled}
                    onClick={() => {
                      setMapControlsOpen(false);
                      setDrawingEnabled(!isDrawingEnabled);
                    }}
                    aria-label="Toggle drawing tools"
                    aria-pressed={isDrawingEnabled}
                  >
                    <PencilLine aria-hidden />
                  </Button>
                </ControlTooltip>
              </motion.div>
            )}
          </AnimatePresence>
          <ControlTooltip label={mapControlsOpen ? "Close map tools" : "Map tools"} container={mapTooltipContainer}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="gis-map-action gis-map-tools-trigger pointer-events-auto"
            aria-controls={mapControlsId}
            aria-expanded={mapControlsOpen}
            aria-label={mapControlsOpen ? "Hide map tools" : "Show map tools"}
            onClick={() => setMapControlsOpen(open => !open)}
          >
            <Wrench aria-hidden />
          </Button>
          </ControlTooltip>
        </div>

        <AnimatePresence>
          {isDrawingEnabled && (
            <motion.div
              className="pointer-events-auto flex justify-end"
              data-gis-draw-occlude="right"
              initial={{ opacity: 0, y: reduceMapMotion ? 0 : -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: reduceMapMotion ? 0 : -4, pointerEvents: "none" }}
              transition={{ duration: reduceMapMotion ? 0 : 0.2, ease: [0.2, 0, 0, 1] }}
            >
              <DrawingToolbar
                mode={drawing.mode}
                onModeChange={(next) => {
                  drawing.cancelCurrentStroke();
                  drawing.setMode(next);
                  drawing.setSelectedAnnotationId(null);
                }}
                color={drawing.color}
                onColorChange={drawing.setColor}
                width={drawing.width}
                onWidthChange={drawing.setWidth}
                canUndo={drawing.canUndo}
                canRedo={drawing.canRedo}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onClear={handleClear}
                onDeleteSelected={handleDeleteSelected}
                hasSelection={Boolean(drawing.selectedAnnotationId)}
                onExit={() => setDrawingEnabled(false)}
                exitDisabled={drawSettings.lockDrawingMode}
                isStylusMode={drawing.isStylusMode}
                onStylusModeChange={drawing.setIsStylusMode}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

    </div>
  );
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
