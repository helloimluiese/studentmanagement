import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { StudentProcessed } from "@shared/schema";
import { isStudentActiveForProgramGis } from "@shared/programIntelligence";
import { isBarangayScholar, normalizeBarangayName } from "@shared/scholarBarangayResolver";
import { normalizeGeography } from "@shared/entityResolution";
import { hasCoordinates } from "@shared/schoolRegistry";
import { barangayRegistryQueryKey, refreshRegistryMapping, saveVerifiedPin, type BarangayRecord } from "@/lib/gisRegistry";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TablePagination } from "@/components/ui/table-pagination";
import { useToast } from "@/hooks/use-toast";
import { Search, MapPin, Edit2, Trash2, Plus, MoreHorizontal } from "lucide-react";

const pageSize = 25;
type BarangayForm = {
  id?: number;
  province: string;
  municipality: string;
  barangayName: string;
  normalizedName: string;
  latitude: number | null;
  longitude: number | null;
};

export function AdminBarangayRegistry({ processedStudents = [], editId, onEditOpened }: {
  processedStudents?: Array<StudentProcessed & { resolvedBarangayRegistryId?: number | null }>; editId?: number; onEditOpened?: () => void;
}) {
  const { data: barangays = [], isLoading, isError, refetch } = useQuery<BarangayRecord[]>({
    queryKey: barangayRegistryQueryKey,
  });
  const queryClient = useQueryClient();
  const { toast } = useToast();
  
  const [search, setSearch] = useState("");
  const [municipality, setMunicipality] = useState("");
  const [pinStatus, setPinStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [editingBarangay, setEditingBarangay] = useState<BarangayRecord | null>(null);
  const [deletingBarangay, setDeletingBarangay] = useState<BarangayRecord | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  useEffect(() => {
    const barangay = editId ? barangays.find(row => row.id === editId) : undefined;
    if (!barangay) return;
    setEditingBarangay(barangay);
    setIsDialogOpen(true);
    onEditOpened?.();
  }, [barangays, editId, onEditOpened]);

  const pinMutation = useMutation({
    mutationFn: (id: number) => saveVerifiedPin("barangay", id),
    onSuccess: async () => {
      await refreshRegistryMapping(queryClient, "barangay");
      toast({ title: "Barangay pin saved" });
    },
    onError: (error) => toast({ title: "Barangay pin unavailable", description: error.message, variant: "destructive" }),
  });

  const saveMutation = useMutation({
    mutationFn: async (data: BarangayForm) => {
      if (data.id) {
        const res = await apiRequest("PATCH", `/api/barangay-registry/${data.id}`, data);
        return res.json();
      } else {
        const res = await apiRequest("POST", "/api/barangay-registry", data);
        return res.json();
      }
    },
    onSuccess: () => {
      void refreshRegistryMapping(queryClient, "barangay");
      toast({ title: "Barangay saved" });
      setIsDialogOpen(false);
      setEditingBarangay(null);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/barangay-registry/${id}`);
    },
    onSuccess: () => {
      void refreshRegistryMapping(queryClient, "barangay");
      setDeletingBarangay(null);
      toast({ title: "Barangay deleted" });
    }
  });

  const registry = Array.isArray(barangays) ? barangays : [];
  const lagunaBarangays = registry.filter(row => row.isActive && row.psgc?.startsWith("04034"));
  const lagunaWithPins = lagunaBarangays.filter(hasCoordinates).length;
  const counts = useMemo(() => {
    const totals = new Map<number, { active: number; dropped: number }>();
    for (const student of processedStudents) {
      if (!isBarangayScholar(student.iskolarNiKap)) continue;
      const id = student.resolvedBarangayRegistryId;
      if (id == null) continue;
      const current = totals.get(id) ?? { active: 0, dropped: 0 };
      if (student.enrollmentStatus?.toLowerCase() === "dropped") current.dropped++;
      else if (isStudentActiveForProgramGis(student)) current.active++;
      totals.set(id, current);
    }
    return totals;
  }, [processedStudents]);

  const municipalities = [...new Set(registry.map(row => row.municipality).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const terms = normalizeGeography(search).split(" ").filter(Boolean);
  const filteredBarangays = registry.filter(row => {
    if (municipality && municipality !== row.municipality) return false;
    const status = !row.isActive ? "inactive" : hasCoordinates(row) ? "pinned" : "missing";
    if (pinStatus !== "all" && pinStatus !== status) return false;
    const searchable = normalizeGeography([row.barangayName, row.municipality, row.province, row.psgc].join(" "));
    return terms.every(term => searchable.includes(term));
  }).sort((a, b) => a.municipality.localeCompare(b.municipality) || a.barangayName.localeCompare(b.barangayName, undefined, { numeric: true }));
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filteredBarangays.length / pageSize)));
  const pageRows = filteredBarangays.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const barangayName = String(formData.get("barangayName") ?? "").trim();
    const data: BarangayForm = {
      id: editingBarangay?.id,
      province: String(formData.get("province") ?? "").trim(),
      municipality: String(formData.get("municipality") ?? "").trim(),
      barangayName,
      normalizedName: normalizeBarangayName(barangayName),
      latitude: formData.get("latitude") ? Number(formData.get("latitude")) : null,
      longitude: formData.get("longitude") ? Number(formData.get("longitude")) : null,
    };
    saveMutation.mutate(data);
  };

  const openNew = () => {
    saveMutation.reset();
    setEditingBarangay(null);
    setIsDialogOpen(true);
  };

  const openEdit = (barangay: BarangayRecord) => {
    saveMutation.reset();
    setEditingBarangay(barangay);
    setIsDialogOpen(true);
  };

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3 sm:items-center">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Barangay Registry</h2>
          {!isLoading && !isError && (
            <p className="mt-1 text-sm text-muted-foreground">
              {lagunaWithPins.toLocaleString()} of {lagunaBarangays.length.toLocaleString()} registered Laguna barangays have map pins.
            </p>
          )}
        </div>
        <Button size="sm" onClick={openNew}>
          <Plus aria-hidden /> Add barangay
        </Button>
      </header>

      <section className="min-w-0 overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b p-3 sm:p-4">
          <div className="relative min-w-0 basis-full sm:max-w-sm sm:flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input aria-label="Search barangays" placeholder="Search barangay, municipality, or PSGC" value={search}
              className="h-9 pl-9" onChange={event => { setSearch(event.target.value); setPage(1); }} />
          </div>
          <Select value={municipality || "all"} onValueChange={value => { setMunicipality(value === "all" ? "" : value); setPage(1); }}>
            <SelectTrigger aria-label="Filter by municipality" className="h-9 w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All municipalities</SelectItem>
              {municipalities.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={pinStatus} onValueChange={value => { setPinStatus(value); setPage(1); }}>
            <SelectTrigger aria-label="Filter by pin status" className="h-9 w-32"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="pinned">Has pin</SelectItem>
              <SelectItem value="missing">Needs pin</SelectItem>
              <SelectItem value="inactive">Inactive</SelectItem>
            </SelectContent>
          </Select>
          {(search || municipality || pinStatus !== "all") && (
            <Button size="sm" variant="ghost" onClick={() => { setSearch(""); setMunicipality(""); setPinStatus("all"); setPage(1); }}>
              Clear filters
            </Button>
          )}
        </div>

        <Table aria-label="Barangay registry" aria-busy={isLoading} className="table-fixed">
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent">
              <TableHead scope="col" className="h-10 px-3 sm:px-4">Barangay</TableHead>
              <TableHead scope="col" className="hidden h-10 w-[23%] lg:table-cell">Municipality</TableHead>
              <TableHead scope="col" className="h-10 w-16 px-2 text-right sm:w-20">Active<span className="sr-only"> scholars</span></TableHead>
              <TableHead scope="col" className="hidden h-10 w-24 text-right sm:table-cell">Dropped</TableHead>
              <TableHead scope="col" className="hidden h-10 w-28 sm:table-cell">Map pin</TableHead>
              <TableHead scope="col" className="h-10 w-12 px-1 text-center sm:w-16"><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading || isError || pageRows.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={6} className="h-28 text-center text-muted-foreground">
                  {isLoading ? <span role="status">Loading barangays…</span> : isError ? (
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <span role="alert">Could not load the barangay registry.</span>
                      <Button variant="outline" size="sm" onClick={() => void refetch()}>Retry</Button>
                    </div>
                  ) : "No barangays match your filters."}
                </TableCell>
              </TableRow>
            ) : pageRows.map(row => {
              const total = counts.get(row.id);
              const hasPin = hasCoordinates(row);
              const findingPin = pinMutation.isPending && pinMutation.variables === row.id;
              const status = findingPin ? "Locating…" : !row.isActive ? "Inactive" : hasPin ? "Has pin" : "Needs pin";
              return (
                <TableRow key={row.id}>
                  <TableCell className="break-words px-3 py-2.5 sm:px-4">
                    <div className="font-medium">{row.barangayName}</div>
                    <div className="text-xs text-muted-foreground lg:hidden">{row.municipality}, {row.province}</div>
                    <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs tabular-nums text-muted-foreground">
                      {row.psgc && <span>{row.psgc}</span>}
                      <span className="sm:hidden">{status}</span>
                      {Boolean(total?.dropped) && <span className="sm:hidden">{total?.dropped} dropped</span>}
                    </div>
                  </TableCell>
                  <TableCell className="hidden break-words py-2.5 text-muted-foreground lg:table-cell">
                    {row.municipality}<span className="block text-xs">{row.province}</span>
                  </TableCell>
                  <TableCell className="px-2 py-2.5 text-right tabular-nums">{total?.active ?? 0}</TableCell>
                  <TableCell className="hidden py-2.5 text-right tabular-nums text-muted-foreground sm:table-cell">{total?.dropped ?? 0}</TableCell>
                  <TableCell className="hidden py-2.5 sm:table-cell">
                    <Badge variant={row.isActive && hasPin ? "secondary" : "outline"} className="whitespace-nowrap font-medium">
                      {status}
                    </Badge>
                  </TableCell>
                  <TableCell className="px-1 py-2 text-center">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-9" aria-label={`Actions for ${row.barangayName}, ${row.municipality}`}>
                          <MoreHorizontal aria-hidden />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {row.isActive && !hasPin && (
                          <DropdownMenuItem disabled={pinMutation.isPending} onSelect={() => pinMutation.mutate(row.id)}>
                            <MapPin aria-hidden /> Find pin
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onSelect={() => openEdit(row)}><Edit2 aria-hidden /> Edit barangay</DropdownMenuItem>
                        <DropdownMenuItem className="text-destructive" onSelect={() => { deleteMutation.reset(); setDeletingBarangay(row); }}>
                          <Trash2 aria-hidden /> Delete barangay
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {!isError && <TablePagination page={currentPage} pageSize={pageSize} total={filteredBarangays.length} label="barangays" onPageChange={setPage} />}
      </section>

      <Dialog open={isDialogOpen} onOpenChange={open => { if (!saveMutation.isPending) setIsDialogOpen(open); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingBarangay ? "Edit barangay" : "Add barangay"}</DialogTitle>
            <DialogDescription>Enter the official barangay name and municipality. Coordinates are optional.</DialogDescription>
          </DialogHeader>
          <form key={editingBarangay?.id ?? "new"} onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="barangay-name">Barangay name</Label>
              <Input id="barangay-name" name="barangayName" defaultValue={editingBarangay?.barangayName ?? ""} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="barangay-municipality">Municipality</Label>
                <Input id="barangay-municipality" name="municipality" defaultValue={editingBarangay?.municipality ?? ""} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="barangay-province">Province</Label>
                <Input id="barangay-province" name="province" defaultValue={editingBarangay?.province ?? "Laguna"} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="barangay-latitude">Latitude</Label>
                <Input id="barangay-latitude" name="latitude" type="number" step="any" min={-90} max={90} defaultValue={editingBarangay?.latitude ?? ""} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="barangay-longitude">Longitude</Label>
                <Input id="barangay-longitude" name="longitude" type="number" step="any" min={-180} max={180} defaultValue={editingBarangay?.longitude ?? ""} />
              </div>
            </div>
            {saveMutation.isError && <p role="alert" className="text-sm text-destructive">{saveMutation.error.message}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={saveMutation.isPending} onClick={() => setIsDialogOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saveMutation.isPending}>{saveMutation.isPending ? "Saving…" : "Save barangay"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deletingBarangay !== null} onOpenChange={open => {
        if (!open && !deleteMutation.isPending) setDeletingBarangay(null);
      }}>
        <AlertDialogContent className="w-[calc(100%-1.5rem)] rounded-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deletingBarangay?.barangayName}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the registry entry for {deletingBarangay?.municipality}, {deletingBarangay?.province} and may affect scholar matches.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteMutation.isError && <p role="alert" className="text-sm text-destructive">{deleteMutation.error.message}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>Cancel</AlertDialogCancel>
            <Button variant="destructive" disabled={deleteMutation.isPending}
              onClick={() => { if (deletingBarangay) deleteMutation.mutate(deletingBarangay.id); }}>
              {deleteMutation.isPending ? "Deleting…" : "Delete barangay"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
