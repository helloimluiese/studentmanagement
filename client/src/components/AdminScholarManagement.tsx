import { useMemo, useState } from "react";
import { Download, MapPin, MapPinOff, Search } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useProcessedStudents } from "@/hooks/use-gis-admin";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TablePagination } from "@/components/ui/table-pagination";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { barangayRegistryQueryKey, refreshRegistryMapping, saveVerifiedPin, type BarangayRecord } from "@/lib/gisRegistry";
import { normalizeGeography } from "@shared/entityResolution";
import { isBarangayScholar } from "@shared/scholarBarangayResolver";
import { reconcileStudents } from "@shared/studentIdentity";
import { hasCoordinates } from "@shared/schoolRegistry";

const pageSize = 20;
const unmatched = "unmatched";

export function AdminScholarManagement({ onReviewUnmapped }: { onReviewUnmapped: () => void }) {
  const { user } = useAuth();
  const canManagePins = user?.role === "admin";
  const { data: students = [], isPending: studentsLoading, isError: studentError, refetch: refetchStudents } = useProcessedStudents(true, "scholars");
  const { data: barangays = [], isPending: registryLoading, isError: registryError, refetch: refetchRegistry } = useQuery<BarangayRecord[]>({
    queryKey: barangayRegistryQueryKey,
  });
  const loading = studentsLoading || registryLoading;
  const error = studentError || registryError;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [tab, setTab] = useState("tally");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [municipality, setMunicipality] = useState("all");
  const [barangay, setBarangay] = useState("all");
  const [course, setCourse] = useState("all");

  const pin = useMutation({
    mutationFn: (id: number) => saveVerifiedPin("barangay", id),
    onSuccess: async () => {
      await refreshRegistryMapping(queryClient, "barangay");
      toast({ title: "Barangay pin saved" });
    },
    onError: error => toast({ title: "Barangay pin unavailable", description: error.message, variant: "destructive" }),
  });

  const directory = useMemo(() => new Map(barangays.filter(row => row.isActive).map(row => [row.id, row])), [barangays]);
  const scholars = useMemo(() => reconcileStudents(students).rows.filter(student => isBarangayScholar(student.iskolarNiKap)).map(student => {
    const location = student.resolvedBarangayRegistryId == null ? undefined : directory.get(student.resolvedBarangayRegistryId);
    return {
      ...student,
      cleanBarangay: location?.barangayName ?? "Unmatched",
      cleanMunicipality: location?.municipality ?? (student.municipality?.trim() || "Unknown"),
      latitude: location?.latitude ?? null,
      longitude: location?.longitude ?? null,
    };
  }), [students, directory]);

  const matchedIds = new Set(scholars.flatMap(student =>
    student.resolvedBarangayRegistryId != null && directory.has(student.resolvedBarangayRegistryId) ? [student.resolvedBarangayRegistryId] : [],
  ));
  const needsMatch = scholars.filter(student =>
    student.resolvedBarangayRegistryId == null || !matchedIds.has(student.resolvedBarangayRegistryId),
  ).length;

  const municipalities = [...new Set(scholars.map(student => student.cleanMunicipality))].sort((a, b) => a.localeCompare(b));
  const courses = [...new Set(scholars.map(student => student.course).filter((name): name is string => Boolean(name)))].sort((a, b) => a.localeCompare(b));
  const barangayOptions = [...matchedIds].map(id => directory.get(id)!)
    .filter(row => municipality === "all" || municipality === row.municipality)
    .sort((a, b) => a.barangayName.localeCompare(b.barangayName, undefined, { numeric: true }) || a.municipality.localeCompare(b.municipality));

  const visibleScholars = useMemo(() => {
    const terms = normalizeGeography(search).split(" ").filter(Boolean);
    return scholars.filter(student => {
      if (municipality !== "all" && student.cleanMunicipality !== municipality) return false;
      if (course !== "all" && student.course !== course) return false;
      const id = student.resolvedBarangayRegistryId;
      const location = id != null && directory.has(id) ? String(id) : unmatched;
      if (barangay !== "all" && location !== barangay) return false;
      const fields: (string | null)[] = [student.cleanBarangay, student.cleanMunicipality];
      if (tab === "students") fields.push(student.fullName, student.studentNumber, student.previousSchool, student.course);
      const text = normalizeGeography(fields.join(" "));
      return terms.every(term => text.includes(term));
    });
  }, [scholars, directory, search, municipality, barangay, course, tab]);

  const tallies = useMemo(() => {
    const data = new Map<number | null, { count: number; courses: Map<string, number> }>();
    for (const student of visibleScholars) {
      const id = student.resolvedBarangayRegistryId != null && directory.has(student.resolvedBarangayRegistryId) ? student.resolvedBarangayRegistryId : null;
      const tally = data.get(id) ?? { count: 0, courses: new Map() };
      tally.count++;
      if (student.course) tally.courses.set(student.course, (tally.courses.get(student.course) ?? 0) + 1);
      data.set(id, tally);
    }
    return [...data.entries()].map(([id, tally]) => ({
      ...tally,
      location: id == null ? undefined : directory.get(id),
      topCourse: [...tally.courses.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "—",
    })).sort((a, b) => b.count - a.count || (a.location?.barangayName ?? "").localeCompare(b.location?.barangayName ?? ""));
  }, [visibleScholars, directory]);

  const sortedScholars = useMemo(() => [...visibleScholars].sort((a, b) => a.fullName.localeCompare(b.fullName)), [visibleScholars]);
  const total = tab === "tally" ? tallies.length : visibleScholars.length;
  const currentPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
  const start = (currentPage - 1) * pageSize;
  const shownTallies = tallies.slice(start, start + pageSize);
  const shownScholars = sortedScholars.slice(start, start + pageSize);

  const changeTab = (nextTab: string) => {
    setTab(nextTab);
    setSearch("");
    setPage(1);
  };

  const viewScholars = (id: number | undefined) => {
    setBarangay(id == null ? unmatched : String(id));
    setTab("students");
    setPage(1);
  };

  const clearFilters = () => {
    setSearch("");
    setMunicipality("all");
    setBarangay("all");
    setCourse("all");
    setPage(1);
  };

  const exportScholars = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(sortedScholars, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "scholars_export.json";
    link.click();
    URL.revokeObjectURL(url);
  };

  const emptyMessage = loading ? <span role="status">Loading scholar records…</span> : error ? (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <span role="alert">Could not load scholar records.</span>
      <Button variant="outline" size="sm" onClick={() => void Promise.all([refetchStudents(), refetchRegistry()])}>Retry</Button>
    </div>
  ) : "No scholars match your filters.";

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3 sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Scholars</h1>
          <p className="mt-1 text-sm text-muted-foreground">Barangay counts and individual scholar records.</p>
        </div>
        {canManagePins && <Button onClick={onReviewUnmapped}>
          <MapPinOff aria-hidden /> Review barangay matches{loading || error ? "" : ` (${needsMatch.toLocaleString()})`}
        </Button>}
      </header>

      <dl className="grid grid-cols-2 overflow-hidden rounded-xl border bg-card sm:grid-cols-4">
        {([
          ["Total scholars", scholars.length],
          ["Scholars with map pins", scholars.filter(hasCoordinates).length],
          ["Barangays represented", matchedIds.size],
          ["Needs a match", needsMatch],
        ] as const).map(([label, value]) => (
          <div key={label} className="border-b border-r px-3 py-3 even:border-r-0 [&:nth-last-child(-n+2)]:border-b-0 sm:even:border-r sm:border-b-0 sm:last:border-r-0 sm:px-4">
            <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{loading || error ? "—" : value.toLocaleString()}</dd>
          </div>
        ))}
      </dl>

      <Tabs value={tab} onValueChange={changeTab} className="space-y-3">
        <TabsList aria-label="Scholar views">
          <TabsTrigger value="tally">Barangay tally</TabsTrigger>
          <TabsTrigger value="students">Scholar directory</TabsTrigger>
        </TabsList>
        <div className="overflow-hidden rounded-xl border bg-card">
          <div className="grid grid-cols-2 items-center gap-2 border-b p-3 sm:flex sm:flex-wrap sm:p-4">
            <div className="relative col-span-2 min-w-0 sm:max-w-sm sm:flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input aria-label="Search scholars" placeholder={tab === "tally" ? "Search barangay or municipality" : "Search name, student number, or location"}
                value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} className="h-9 pl-9" />
            </div>
            <Select value={municipality} onValueChange={value => { setMunicipality(value); setBarangay("all"); setPage(1); }}>
              <SelectTrigger aria-label="Filter by municipality" className="h-9 w-full sm:w-40 [&>span]:truncate"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All municipalities</SelectItem>
                {municipalities.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={barangay} onValueChange={value => { setBarangay(value); setPage(1); }}>
              <SelectTrigger aria-label="Filter by barangay" className="h-9 w-full sm:w-40 [&>span]:truncate"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All barangays</SelectItem>
                <SelectItem value={unmatched}>Unmatched</SelectItem>
                {barangayOptions.map(row => (
                  <SelectItem key={row.id} value={String(row.id)}>
                    {row.barangayName}{municipality === "all" ? `, ${row.municipality}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={course} onValueChange={value => { setCourse(value); setPage(1); }}>
              <SelectTrigger aria-label="Filter by course" className="h-9 w-full sm:w-36 [&>span]:truncate"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All courses</SelectItem>
                {courses.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
            {(search || municipality !== "all" || barangay !== "all" || course !== "all") && (
              <Button size="sm" variant="ghost" onClick={clearFilters}>Clear filters</Button>
            )}
            <Button size="sm" variant="outline" className="sm:ml-auto" disabled={loading || error || !visibleScholars.length} onClick={exportScholars}>
              <Download aria-hidden /> Export results
            </Button>
          </div>

          <TabsContent value="tally" className="mt-0">
            <Table aria-label="Scholars by barangay" aria-busy={loading} className="table-fixed">
              <TableHeader className="bg-muted/40">
                <TableRow className="hover:bg-transparent">
                  <TableHead scope="col" className="h-10 px-3 sm:px-4">Barangay</TableHead>
                  <TableHead scope="col" className="h-10 w-20 px-2 text-right sm:w-24">Scholars</TableHead>
                  <TableHead scope="col" className="hidden h-10 w-1/4 lg:table-cell">Top course</TableHead>
                  <TableHead scope="col" className="hidden h-10 w-28 md:table-cell">Map status</TableHead>
                  <TableHead scope="col" className="h-10 w-[6.75rem] px-2 text-right sm:w-36 sm:px-4">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading || error || shownTallies.length === 0 ? (
                  <TableRow className="hover:bg-transparent"><TableCell colSpan={5} className="h-28 text-center text-muted-foreground">{emptyMessage}</TableCell></TableRow>
                ) : shownTallies.map(tally => {
                  const { location } = tally;
                  const status = !location ? "Needs match" : hasCoordinates(location) ? "Has pin" : "Needs pin";
                  return (
                    <TableRow key={location?.id ?? unmatched}>
                      <TableCell className="break-words px-3 py-2.5 sm:px-4">
                        <div className="font-medium">{location?.barangayName ?? "Unmatched scholars"}</div>
                        {location && <div className="text-xs text-muted-foreground">{location.municipality}, {location.province}</div>}
                        <div className="text-xs text-muted-foreground md:hidden">{status}</div>
                      </TableCell>
                      <TableCell className="px-2 py-2.5 text-right tabular-nums">{tally.count.toLocaleString()}</TableCell>
                      <TableCell className="hidden break-words py-2.5 text-muted-foreground lg:table-cell">{tally.topCourse}</TableCell>
                      <TableCell className="hidden px-3 py-2.5 md:table-cell">
                        <Badge variant={status === "Has pin" ? "secondary" : "outline"} className="whitespace-nowrap">{status}</Badge>
                      </TableCell>
                      <TableCell className="px-2 py-2 text-right sm:px-4">
                        <div className="flex flex-col items-end gap-1">
                          {canManagePins && status === "Needs match" && <Button size="sm" variant="outline" className="max-w-full px-2"
                            aria-label="Review unmatched barangay records" onClick={onReviewUnmapped}>Review</Button>}
                          {canManagePins && location && status === "Needs pin" && (
                            <Button size="sm" variant="outline" className="max-w-full px-2" disabled={pin.isPending} onClick={() => pin.mutate(location.id)}>
                              <MapPin className="hidden sm:block" aria-hidden /> {pin.isPending && pin.variables === location.id ? "Locating…" : "Find pin"}
                            </Button>
                          )}
                          <Button size="sm" variant="ghost" className="max-w-full px-2"
                            aria-label={location ? `View scholars in ${location.barangayName}, ${location.municipality}` : "View unmatched scholars"}
                            onClick={() => viewScholars(location?.id)}>View scholars</Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TabsContent>

          <TabsContent value="students" className="mt-0">
            <Table aria-label="Scholar directory" aria-busy={loading} className="table-fixed">
              <TableHeader className="bg-muted/40">
                <TableRow className="hover:bg-transparent">
                  <TableHead scope="col" className="h-10 px-3 sm:px-4">Student</TableHead>
                  <TableHead scope="col" className="hidden h-10 w-1/5 md:table-cell">Course</TableHead>
                  <TableHead scope="col" className="h-10 w-[47%] px-3 sm:w-1/3">Barangay</TableHead>
                  <TableHead scope="col" className="hidden h-10 w-1/5 sm:table-cell">Scholar type</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading || error || shownScholars.length === 0 ? (
                  <TableRow className="hover:bg-transparent"><TableCell colSpan={4} className="h-28 text-center text-muted-foreground">{emptyMessage}</TableCell></TableRow>
                ) : shownScholars.map(student => (
                  <TableRow key={student.id}>
                    <TableCell className="break-words px-3 py-2.5 sm:px-4">
                      <div className="font-medium">{student.fullName}</div>
                      <div className="text-xs tabular-nums text-muted-foreground">{student.studentNumber}</div>
                      {student.course && <div className="text-xs text-muted-foreground md:hidden">{student.course}</div>}
                      <div className="text-xs text-muted-foreground sm:hidden">{student.iskolarNiKap}</div>
                    </TableCell>
                    <TableCell className="hidden break-words py-2.5 text-muted-foreground md:table-cell">{student.course || "—"}</TableCell>
                    <TableCell className="break-words px-3 py-2.5">
                      <div>{student.cleanBarangay}</div>
                      <div className="text-xs text-muted-foreground">{student.cleanMunicipality}</div>
                    </TableCell>
                    <TableCell className="hidden break-words py-2.5 text-muted-foreground sm:table-cell">{student.iskolarNiKap}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TabsContent>

          {!loading && !error && <TablePagination page={currentPage} pageSize={pageSize} total={total} label={tab === "tally" ? "locations" : "scholars"} onPageChange={setPage} />}
        </div>
      </Tabs>
    </div>
  );
}
