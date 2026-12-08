import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock3, Loader2, MapPin, Pencil, ScanSearch, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TablePagination } from "@/components/ui/table-pagination";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import {
  barangayRegistryQueryKey, refreshRegistryMapping, resolutionReviewQueryKey,
  type BarangayRecord, type RegistryDimension,
} from "@/lib/gisRegistry";
import type { SchoolRegistry, StudentProcessed } from "@shared/schema";
import { api, PIN_SCAN_BATCH_SIZE } from "@shared/routes";
import { normalizeGeography } from "@shared/entityResolution";
import { cleanBarangayText, normalizeBarangayName } from "@shared/scholarBarangayResolver";

type Place = { id: number; name: string; municipality: string | null; province: string | null };
export type UnmappedFilter = "all" | "match" | "pin" | "confirmation";
type ReviewGroup = {
  key: string;
  originalInput: string | null;
  normalizedInput?: string;
  reason: string;
  count: number;
  student?: Pick<StudentProcessed, "id" | "fullName" | "studentNumber" | "course"> & {
    municipality: string | null; province: string | null; code: string | null;
  };
  candidates: Array<Omit<Place, "id"> & { id: number | null; score: number }>;
  awaitingConfirmation?: boolean;
  place: Place | null;
};
const pageSize = 20;
const locationLabel = (place: Omit<Place, "id">) => [place.name, place.municipality, place.province].filter(Boolean).join(", ");
const similarityLabel = (score: number) => `${Math.round(100 * score)}% match score`;
type PinSuggestion = { latitude: number; longitude: number; source: string; displayName: string };
const pinSource = (source: string) => source === "registry" ? "Saved registry pin" : source === "master-directory" ? "Directory coordinates" : source;
const pinEndpoint = (dimension: RegistryDimension, id: number) => `/api/admin/gis/pin-suggestions/${dimension}/${id}`;
async function findPin(dimension: RegistryDimension, id: number): Promise<PinSuggestion | null> {
  return (await apiRequest("POST", pinEndpoint(dimension, id))).json();
}
const reportedValue = (value?: string | null) => {
  const entered = value?.trim() ?? "";
  const normalized = normalizeGeography(entered);
  return normalized && !/^(not applicable|no previous school|unspecified)$/.test(normalized) ? entered : "";
};
const caseName = (group: ReviewGroup, dimension: RegistryDimension) =>
  group.place?.name || reportedValue(group.originalInput) || (dimension === "school" ? "School name missing" : "Barangay name missing");
const reasons: Record<string, string> = {
  multiple_canonical_candidates: "More than one location matches",
  competing_similarity_scores: "More than one location matches",
  conflicting_geography: "Location details disagree",
  geography_conflicts_with_candidate: "City or province differs from the directory",
  geography_outside_directory: "City or province could not be verified",
  missing_or_invalid_barangay: "Barangay name is missing",
  missing_or_invalid_school: "School name could not be used",
  conflicting_school_geography: "School municipality or province differs from the directory",
  unknown_identifier: "Location code could not be verified",
  identifier_conflicts_with_name: "The reported code and verified location name point to different places",
  barangay_repeated_in_municipality: "Municipality is missing",
  similarity_below_assignment_policy: "Suggested match needs verification",
  no_candidate: "No match found in the directory",
};
function matchReason(group: ReviewGroup, dimension: RegistryDimension) {
  if (dimension === "barangay" && group.reason === "multiple_canonical_candidates" &&
      new Set(group.candidates.map(candidate => normalizeBarangayName(candidate.name))).size === 1 &&
      new Set(group.candidates.map(candidate => candidate.municipality)).size > 1) {
    return "Same barangay name in multiple municipalities. Confirm the municipality.";
  }
  return reasons[group.reason];
}

type ReviewResponse = {
  groups: ReviewGroup[];
  groupCount: number;
  summary: Record<RegistryDimension, { eligible: number; resolved: number; missingCoordinates: number; missingPinLocations?: number; awaitingConfirmation?: number }>;
};

async function fetchReview(dimension: RegistryDimension, issue: UnmappedFilter, search: string, limit: number, offset: number, signal?: AbortSignal): Promise<ReviewResponse> {
  const params = new URLSearchParams({ dimension, search, limit: String(limit), offset: String(offset), view: "records" });
  if (issue !== "all") params.set("issue", issue);
  const response = await fetch(resolutionReviewQueryKey[0] + "?" + params, { signal, credentials: "include" });
  if (!response.ok) throw new Error("Could not load mapping cases.");
  return response.json();
}

export function EntityResolutionReview({ initialDimension, initialSearch, initialIssue, schools, onOpenRegistry, onEditPin, onSmartMapping }: {
  initialDimension: RegistryDimension;
  initialSearch: string;
  initialIssue: UnmappedFilter;
  schools: SchoolRegistry[];
  onOpenRegistry: (dimension: RegistryDimension) => void;
  onEditPin: (dimension: RegistryDimension, id: number) => void;
  onSmartMapping: () => void;
}) {
  const [dimension, setDimension] = useState(initialDimension);
  const [issue, setIssue] = useState(initialIssue);
  const [search, setSearch] = useState(initialSearch);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<ReviewGroup | null>(null);
  const [pinProgress, setPinProgress] = useState({ checked: 0, total: 0 });
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: barangays = [] } = useQuery<BarangayRecord[]>({ queryKey: barangayRegistryQueryKey });
  const directory = useMemo<Place[]>(() => dimension === "school"
    ? schools.filter(school => school.isActive && !school.deletedAt && school.schoolType?.toLowerCase() !== "barangay")
      .map(school => ({ ...school, name: school.schoolName }))
    : barangays.filter(barangay => barangay.isActive).map(barangay => ({ ...barangay, name: barangay.barangayName })),
  [dimension, schools, barangays]);
  const review = useQuery<ReviewResponse>({
    queryKey: [...resolutionReviewQueryKey, dimension, issue, search.trim(), offset],
    queryFn: ({ signal }) => fetchReview(dimension, issue, search.trim(), pageSize, offset, signal),
  });
  const pinScan = useMutation({
    mutationFn: async () => {
      setPinProgress({ checked: 0, total: 0 });
      const targets = new Set<number>();
      const readLimit = 200;
      let pageOffset = 0;
      do {
        const page = await fetchReview(dimension, "pin", search.trim(), readLimit, pageOffset);
        for (const group of page.groups) if (group.place) targets.add(group.place.id);
        pageOffset += readLimit;
        if (pageOffset >= page.groupCount) break;
      } while (true);

      const ids = [...targets];
      const outcome = { total: ids.length, saved: 0, unavailable: 0, errors: 0 };
      setPinProgress({ checked: 0, total: ids.length });
      for (let index = 0; index < ids.length; index += PIN_SCAN_BATCH_SIZE) {
        const batch = ids.slice(index, index + PIN_SCAN_BATCH_SIZE);
        const response = await apiRequest(api.gis.scanPins.method, api.gis.scanPins.path, { dimension, ids: batch });
        const results = api.gis.scanPins.responses[200].parse(await response.json());
        for (const { status } of results) {
          if (status === "saved") outcome.saved++;
          if (status === "unavailable") outcome.unavailable++;
          if (status === "error") outcome.errors++;
        }
        setPinProgress({ checked: index + batch.length, total: ids.length });
      }
      return outcome;
    },
    onSettled: () => refreshRegistryMapping(queryClient, dimension),
  });
  const groupCount = review.data?.groupCount;
  const counts = review.data?.summary[dimension];
  const awaitingConfirmation = counts?.awaitingConfirmation ?? 0;
  const needsMatch = counts ? counts.eligible - counts.resolved - awaitingConfirmation : 0;
  useEffect(() => {
    if (groupCount !== undefined && offset > 0 && offset >= groupCount) {
      setOffset(Math.max(0, Math.ceil(groupCount / pageSize) - 1) * pageSize);
    }
  }, [groupCount, offset]);

  const changeIssue = (value: UnmappedFilter) => {
    pinScan.reset();
    setIssue(value);
    setOffset(0);
  };

  const recheckBarangays = async () => {
    const result = await review.refetch();
    if (result.isError) {
      toast({ title: "Could not recheck barangay matches", variant: "destructive" });
      return;
    }
    const tally = result.data?.summary.barangay;
    const remaining = tally ? tally.eligible - tally.resolved - (tally.awaitingConfirmation ?? 0) : 0;
    toast({ title: "Barangay matches checked", description: `${remaining.toLocaleString()} student records need a barangay match.` });
  };

  return (
    <>
      <Tabs value={dimension} onValueChange={(value) => {
        setDimension(value as RegistryDimension);
        changeIssue("match");
        setSearch("");
        setOffset(0);
      }} className="space-y-4">
        <TabsList aria-label="Location type">
          <TabsTrigger value="school" disabled={pinScan.isPending}>Schools</TabsTrigger>
          <TabsTrigger value="barangay" disabled={pinScan.isPending}>Barangays</TabsTrigger>
        </TabsList>
        <TabsContent value={dimension}>
          {counts && <div className="mb-3 grid grid-cols-3 gap-2" role="group" aria-label="Location review queues">
            {([
              ["match", "Needs match", needsMatch],
              ["pin", "Locations without pins", counts.missingPinLocations ?? counts.missingCoordinates],
              ["confirmation", "Awaiting student", awaitingConfirmation],
            ] as const).map(([value, label, count]) => (
              <button key={value} type="button" aria-pressed={issue === value} disabled={pinScan.isPending}
                onClick={() => changeIssue(value)}
                className="workspace-surface flex flex-col items-start gap-1.5 px-2.5 py-2.5 text-left text-xs text-muted-foreground hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary/55 aria-pressed:text-foreground sm:flex-row sm:items-center sm:justify-between sm:px-3 sm:text-sm">
                <span className="font-medium">{label}</span><span className="text-lg font-semibold tabular-nums text-foreground">{count.toLocaleString()}</span>
              </button>
            ))}
          </div>}
          <div className="min-w-0 overflow-hidden rounded-xl border bg-card">
            <div className="flex flex-wrap items-center gap-2 border-b p-3 sm:p-4">
              <div className="relative min-w-0 basis-full sm:max-w-sm sm:flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input aria-label="Search unmapped records" placeholder={issue === "pin" ? "Search location or municipality" : "Search student, number, or location"} value={search}
                  disabled={pinScan.isPending} maxLength={120}
                  onChange={event => { pinScan.reset(); setSearch(event.target.value); setOffset(0); }} className="h-9 pl-9" />
              </div>
              <Button size="sm" variant={issue === "all" ? "secondary" : "ghost"} disabled={pinScan.isPending}
                aria-pressed={issue === "all"} onClick={() => changeIssue("all")}>All cases</Button>
              <div className="flex flex-wrap gap-2 sm:ml-auto">
                <Button size="sm" variant="outline" disabled={pinScan.isPending} onClick={() => onOpenRegistry(dimension)}>
                  {dimension === "school" ? "School Directory" : "Barangay Registry"}
                </Button>
                {issue === "pin" ? (
                  <Button size="sm" disabled={pinScan.isPending} onClick={() => pinScan.mutate()}>
                    {pinScan.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <MapPin className="size-4" aria-hidden />}
                    {pinScan.isPending ? "Checking directory…" : "Auto-fill verified pins"}
                  </Button>
                ) : issue !== "confirmation" && (
                  <Button size="sm" disabled={dimension === "barangay" && review.isFetching}
                    onClick={dimension === "school" ? onSmartMapping : () => void recheckBarangays()}>
                    <ScanSearch className="size-4" aria-hidden />
                    {dimension === "school" ? "Scan school matches" : review.isFetching ? "Checking matches…" : "Recheck barangay matches"}
                  </Button>
                )}
              </div>
            </div>
            {pinScan.isPending && (
              <div className="space-y-2 border-b px-3 py-2 text-sm text-muted-foreground sm:px-4" role="status">
                {pinProgress.total > 0 ? (
                  <>
                    <p>{pinProgress.checked} of {pinProgress.total} locations checked against the directory</p>
                    <Progress aria-label="Pin scan progress" className="h-2" value={100 * pinProgress.checked / pinProgress.total} />
                  </>
                ) : <p>Checking for locations that need a pin…</p>}
              </div>
            )}
            {pinScan.isSuccess && (
              <p className="border-b px-3 py-2 text-sm text-muted-foreground sm:px-4" role="status">
                {pinScan.data.total === 0 ? "No matched locations need a pin." : (
                  <>{pinScan.data.total} checked · {pinScan.data.saved} {pinScan.data.saved === 1 ? "pin" : "pins"} saved · {pinScan.data.unavailable} need manual review
                    {pinScan.data.errors > 0 && ` · ${pinScan.data.errors} lookups need a retry`}</>
                )}
              </p>
            )}
            {pinScan.isError && (
              <p className="border-b px-3 py-2 text-sm text-destructive sm:px-4" role="alert">
                Pin scan stopped after {pinProgress.checked} checks. {pinScan.error.message} Select Auto-fill verified pins to retry.
              </p>
            )}
            <Table className="table-fixed" aria-label={dimension === "school" ? "Unmapped school locations" : "Unmapped barangay locations"} aria-busy={review.isPending}>
              <TableHeader className="bg-muted/40">
                <TableRow className="hover:bg-transparent">
                  <TableHead scope="col" className="h-10 px-3 sm:px-4">{issue === "pin" ? "Location" : "Student"}</TableHead>
                  {issue !== "pin" && (
                    <TableHead scope="col" className="h-10 w-[39%] px-2 md:w-[33%] lg:w-[29%]">
                      {dimension === "school" ? "Reported school" : "Reported barangay"}
                    </TableHead>
                  )}
                  {issue !== "pin" && <TableHead scope="col" className="hidden h-10 w-[27%] lg:table-cell">Suggested matches</TableHead>}
                  <TableHead scope="col" className="h-10 w-20 px-2 text-right sm:w-32 sm:px-4">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {review.isPending || review.isError || groupCount === 0 ? (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={issue === "pin" ? 2 : 4} className="h-24 text-center text-muted-foreground">
                      {review.isPending ? <span role="status">Loading unmapped records…</span> : review.isError ? (
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          <span role="alert">Could not load unmapped records.</span>
                          <Button variant="outline" size="sm" onClick={() => void review.refetch()}>Retry</Button>
                        </div>
                      ) : search.trim() ? "No records match your search." : issue === "match" ? "No records need a match."
                        : issue === "pin" ? "No locations need a pin." : issue === "confirmation" ? "No cases await student confirmation." : "No unmapped records."}
                    </TableCell>
                  </TableRow>
                ) : review.data?.groups.map(group => {
                  const title = caseName(group, dimension);
                  const { place, student } = group;
                  if (place) {
                    return (
                      <TableRow key={group.key}>
                        <TableCell colSpan={issue === "pin" ? 1 : 2} className="px-3 py-3 sm:px-4">
                          <p className="font-medium [overflow-wrap:anywhere]">{title}</p>
                          <p className="text-xs text-muted-foreground">{[place.municipality, place.province].map(reportedValue).filter(Boolean).join(", ")}</p>
                          <p className="text-xs text-muted-foreground">{group.count.toLocaleString()} {group.count === 1 ? "student record" : "student records"}</p>
                        </TableCell>
                        {issue !== "pin" && <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">Needs pin</TableCell>}
                        <TableCell className="px-2 py-3 text-right sm:px-4">
                          <Button size="sm" variant="outline" disabled={pinScan.isPending} aria-label={`Edit pin for ${title}`} onClick={() => setSelected(group)}>
                            <span className="hidden sm:inline">Review pin</span><span className="sm:hidden">Pin</span>
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  }
                  if (!student) return null;

                  const studentName = reportedValue(student.fullName) || "Student name missing";
                  const studentDetails = [student.studentNumber, student.course].map(reportedValue).filter(Boolean).join(" · ");
                  const locality = [student.municipality, student.province].map(reportedValue).filter(Boolean).join(", ");
                  const code = reportedValue(student.code);
                  const repeatsTitle = !reportedValue(group.originalInput) &&
                    (group.reason === "missing_or_invalid_school" || group.reason === "missing_or_invalid_barangay");
                  const reason = repeatsTitle ? undefined : matchReason(group, dimension);
                  const candidates = group.candidates.filter(candidate => candidate.id != null);
                  return (
                    <TableRow key={group.key}>
                      <TableCell className="px-3 py-2.5 align-top sm:px-4">
                        <p className="font-medium [overflow-wrap:anywhere]">{studentName}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{studentDetails || `Record #${student.id}`}</p>
                      </TableCell>
                      <TableCell className="space-y-0.5 px-2 py-2.5 align-top [overflow-wrap:anywhere]">
                        <p className="font-medium">{title}</p>
                        {locality && <p className="text-xs text-muted-foreground">{locality}</p>}
                        {code && <p className="text-xs text-muted-foreground">{dimension === "school" ? "School code" : "PSGC"} {code}</p>}
                        {reason && <p className="text-xs text-muted-foreground">{reason}</p>}
                        {group.awaitingConfirmation && <p className="flex items-center gap-1 text-xs font-medium text-primary"><Clock3 className="size-3" aria-hidden /> Awaiting student</p>}
                        {candidates.slice(0, 2).map(candidate => (
                          <p key={candidate.id} className="text-xs text-muted-foreground lg:hidden">{locationLabel(candidate)}</p>
                        ))}
                      </TableCell>
                      <TableCell className="hidden space-y-0.5 py-2.5 align-top text-xs text-muted-foreground lg:table-cell">
                        {candidates.length === 0 ? "—" : candidates.slice(0, 2).map(candidate => (
                          <p key={candidate.id}>{locationLabel(candidate)} <span className="whitespace-nowrap tabular-nums">({similarityLabel(candidate.score)})</span></p>
                        ))}
                        {candidates.length > 2 && <p>+{candidates.length - 2} more</p>}
                      </TableCell>
                      <TableCell className="px-2 py-2.5 text-right align-top sm:px-4">
                        <Button size="sm" variant="outline" className="px-2" aria-label={`Edit match for ${studentName}`} onClick={() => setSelected(group)}>
                          <Pencil className="hidden sm:block" aria-hidden />
                          <span>Edit<span className="hidden sm:inline"> match</span></span>
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {groupCount !== undefined && offset < groupCount && (
              <TablePagination page={offset / pageSize + 1} pageSize={pageSize} total={groupCount} label={issue === "pin" ? "locations" : "results"}
                onPageChange={page => setOffset((page - 1) * pageSize)} />
            )}
          </div>
        </TabsContent>
      </Tabs>
      <Dialog open={selected !== null} onOpenChange={open => { if (!open) setSelected(null); }}>
        {selected && (
          <DialogContent className="sm:max-w-xl">
            <DialogHeader>
              <DialogTitle className="break-words pr-6">{selected.place ? "Edit map pin" : dimension === "school" ? "Edit school match" : "Edit barangay match"}</DialogTitle>
              <DialogDescription className="break-words">
                {selected.place ? locationLabel(selected.place) : [selected.student?.fullName, selected.student?.studentNumber].map(reportedValue).filter(Boolean).join(" · ")}
              </DialogDescription>
            </DialogHeader>
            {selected.place ? (
              <PinReview dimension={dimension} place={selected.place} onClose={() => setSelected(null)} onEditPin={onEditPin} />
            ) : selected.student && (
              <MatchReview dimension={dimension} group={selected} recordId={selected.student.id}
                directory={directory} onClose={() => setSelected(null)} />
            )}
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

function PinReview({ dimension, place, onClose, onEditPin }: {
  dimension: RegistryDimension; place: Place; onClose: () => void;
  onEditPin: (dimension: RegistryDimension, id: number) => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const endpoint = pinEndpoint(dimension, place.id);
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const lat = Number(latitude);
  const lng = Number(longitude);
  const valid = Boolean(latitude.trim() && longitude.trim()) && Number.isFinite(lat) && Number.isFinite(lng)
    && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0);
  const lookup = useMutation({
    mutationFn: () => findPin(dimension, place.id),
    onSuccess: suggestion => {
      if (!suggestion) return;
      setLatitude(String(suggestion.latitude));
      setLongitude(String(suggestion.longitude));
    },
  });
  const pin = useMutation({
    mutationFn: () => apiRequest("PATCH", endpoint, { latitude: lat, longitude: lng }),
    onSuccess: async () => {
      await refreshRegistryMapping(queryClient, dimension);
      toast({ title: "Pin saved" });
      onClose();
    },
  });
  return (
    <div className="grid gap-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/45 p-3">
        <p className="text-muted-foreground">{lookup.data
          ? <strong className="text-foreground">{pinSource(lookup.data.source)}</strong>
          : lookup.isSuccess ? "No verified suggestion. Enter coordinates manually." : "Find a pin using the directory and geocoder."}</p>
        <Button size="sm" variant="outline" disabled={lookup.isPending || pin.isPending} onClick={() => lookup.mutate()}>
          {lookup.isPending ? <Loader2 className="motion-safe:animate-spin" aria-hidden /> : <ScanSearch aria-hidden />}
          {lookup.isPending ? "Finding pin…" : "Geolocate"}
        </Button>
      </div>
      {lookup.data && <p className="text-muted-foreground">{lookup.data.displayName}</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="grid gap-1 font-medium">Latitude
          <Input type="number" step="any" min={-90} max={90} inputMode="decimal" value={latitude}
            disabled={lookup.isPending || pin.isPending} onChange={event => setLatitude(event.target.value)} />
        </label>
        <label className="grid gap-1 font-medium">Longitude
          <Input type="number" step="any" min={-180} max={180} inputMode="decimal" value={longitude}
            disabled={lookup.isPending || pin.isPending} onChange={event => setLongitude(event.target.value)} />
        </label>
      </div>
      {lookup.isError && <p role="alert" className="text-destructive">{lookup.error.message}</p>}
      {pin.isError && <p role="alert" className="text-sm text-destructive">{pin.error.message}</p>}
      <DialogFooter>
        <Button size="sm" variant="outline" disabled={pin.isPending || lookup.isPending} onClick={() => { onClose(); onEditPin(dimension, place.id); }}>Open registry editor</Button>
        <Button size="sm" disabled={!valid || pin.isPending || lookup.isPending} onClick={() => pin.mutate()}>{pin.isPending ? "Saving…" : "Apply pin"}</Button>
      </DialogFooter>
    </div>
  );
}

function MatchReview({ dimension, group, recordId, directory, onClose }: {
  dimension: RegistryDimension; group: ReviewGroup; directory: Place[];
  recordId: number; onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [target, setTarget] = useState<Place | null>(null);
  const pinLookup = useMutation({ mutationFn: (id: number) => findPin(dimension, id) });
  const showPinResult = target != null && pinLookup.variables === target.id;
  const [directorySearch, setDirectorySearch] = useState("");
  const rawSpelling = reportedValue(group.originalInput);
  const [rememberSpelling, setRememberSpelling] = useState(false);
  const [aliasName, setAliasName] = useState(dimension === "barangay" && group.normalizedInput &&
    normalizeBarangayName(rawSpelling) !== group.normalizedInput ? group.normalizedInput : rawSpelling);
  const [evidence, setEvidence] = useState("");
  const normalizeSearch = dimension === "barangay" ? cleanBarangayText : normalizeGeography;
  const terms = normalizeSearch(directorySearch).split(" ").filter(Boolean);
  const choices: Array<Place & { score?: number }> = terms.length
    ? directory.filter(place => terms.every(term => normalizeSearch(locationLabel(place)).includes(term))).slice(0, 12)
    : group.candidates.flatMap(place => place.id == null ? [] : [{ ...place, id: place.id }]);
  const recordDetails = useQuery<{ original: {
    school: string | null; schoolMunicipality: string | null; schoolProvince: string | null; schoolId: string | null;
    barangay: string | null; municipality: string | null; province: string | null; address: string | null; barangayCode: string | null;
  } }>({
    queryKey: [...resolutionReviewQueryKey, "record", recordId],
    queryFn: async () => (await apiRequest("GET", resolutionReviewQueryKey[0] + "/" + recordId)).json(),
  });
  const mutation = useMutation({
    mutationFn: async (action: "assign" | "confirmation") => {
      if (action === "confirmation") {
        await apiRequest("PATCH", "/api/admin/gis/confirmations/" + recordId, { dimension, pending: !group.awaitingConfirmation });
        return;
      }
      if (!target) throw new Error("Choose a directory entry first.");
      await apiRequest("PATCH", "/api/admin/gis/assignments/" + recordId, {
        dimension, canonicalId: target.id,
        ...(rememberSpelling ? { alias: { aliasName, evidence } } : {}),
      });
    },
    onSuccess: async (_data, action) => {
      await refreshRegistryMapping(queryClient, dimension);
      if (action === "assign" && rememberSpelling) await queryClient.invalidateQueries({ queryKey: ["/api/admin/gis/aliases"] });
      toast({ title: action === "confirmation" ? (group.awaitingConfirmation ? "Returned to match review" : "Marked as awaiting student confirmation")
        : rememberSpelling ? "Match and verified spelling saved" : "Match saved" });
      onClose();
    },
  });
  const original = recordDetails.data?.original;
  const fields = original && (dimension === "school"
    ? [["School", original.school], ["School municipality", original.schoolMunicipality], ["School province", original.schoolProvince], ["School code", original.schoolId]]
    : [["Barangay", original.barangay], ["Imported municipality", original.municipality], ["Province", original.province], ["Address", original.address], ["PSGC code", original.barangayCode]]);
  return (
      <div className="grid gap-4 text-sm">
        {recordDetails.isPending && <p role="status">Loading saved details…</p>}
        {recordDetails.isError && <p role="alert">Could not load saved details.</p>}
        {fields && (
          <dl className="grid gap-2 rounded-lg border bg-muted/30 p-3 sm:grid-cols-2">
            {fields.map(([field, value]) => (
              <div key={field}><dt className="font-medium">{field}</dt><dd className="break-words text-muted-foreground">{reportedValue(value) || "Not entered"}</dd></div>
            ))}
          </dl>
        )}
        <div className="space-y-2">
          {!terms.length && choices.length > 0 && (
            <p className="text-muted-foreground">{matchReason(group, dimension) ?? "Check the reported details before applying a suggestion."} Match scores measure name similarity.</p>
          )}
          <label className="grid gap-1 font-medium">
            Search the {dimension} registry
            <Input value={directorySearch} placeholder="Search name and municipality…" onChange={event => setDirectorySearch(event.target.value)} />
          </label>
          {choices.length > 0 && <div className="grid max-h-48 gap-1 overflow-auto" aria-label="Matching registry entries">
            {choices.map(place => (
              <Button key={place.id} size="sm" variant={target?.id === place.id ? "secondary" : "outline"}
                className="h-auto min-h-9 justify-start whitespace-normal text-left"
                aria-pressed={target?.id === place.id} onClick={() => setTarget(place)}>
                <span className="min-w-0 flex-1">{locationLabel(place)}</span>
                {place.score !== undefined && <span className="shrink-0 tabular-nums text-muted-foreground">{similarityLabel(place.score)}</span>}
              </Button>
            ))}
          </div>}
          {terms.length > 0 && choices.length === 0 && <p className="text-muted-foreground">No directory entry matches your search.</p>}
        </div>
        {target && <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-muted-foreground">Selected <strong className="text-foreground">{locationLabel(target)}</strong></p>
            {dimension === "barangay" && <Button size="sm" variant="outline" disabled={pinLookup.isPending || mutation.isPending} onClick={() => pinLookup.mutate(target.id)}>
              <MapPin aria-hidden /> {pinLookup.isPending ? "Finding pin…" : "Geolocate"}
            </Button>}
          </div>
          {showPinResult && pinLookup.isSuccess && <p role="status" className="text-muted-foreground">
            {pinLookup.data ? `${pinSource(pinLookup.data.source)} · ${pinLookup.data.latitude.toFixed(5)}, ${pinLookup.data.longitude.toFixed(5)}` : "No verified pin found for this location."}
          </p>}
          {showPinResult && pinLookup.isError && <p role="alert" className="text-destructive">{pinLookup.error.message}</p>}
        </div>}
        {target && <div className="grid gap-2 rounded-xl border bg-muted/30 p-3">
          <label className="flex items-center gap-2 font-medium">
            <Checkbox checked={rememberSpelling} disabled={mutation.isPending} onCheckedChange={checked => setRememberSpelling(checked === true)} />
            Remember this spelling
          </label>
          {rememberSpelling && <>
            <p className="text-xs text-muted-foreground">Save a verified location alias so future imports can reuse this correction.</p>
            <label className="grid gap-1">Reported spelling<Input maxLength={255} value={aliasName} onChange={event => setAliasName(event.target.value)} /></label>
            <label className="grid gap-1">How was it verified?<Input maxLength={100} value={evidence} placeholder="e.g. Student confirmed"
              onChange={event => setEvidence(event.target.value)} /></label>
          </>}
        </div>}
        {mutation.isError && <p role="alert" className="text-destructive">{mutation.error.message}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={mutation.isPending} onClick={() => mutation.mutate("confirmation")}>
            {group.awaitingConfirmation ? "Return to review" : "Await student confirmation"}
          </Button>
          <Button disabled={!target || mutation.isPending || (rememberSpelling && (!aliasName.trim() || !evidence.trim()))} onClick={() => mutation.mutate("assign")}>
            {mutation.isPending ? "Saving…" : "Save match"}
          </Button>
        </DialogFooter>
      </div>
  );
}
