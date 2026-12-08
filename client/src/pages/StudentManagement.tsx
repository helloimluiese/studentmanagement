import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Layers, Loader2, Search } from "lucide-react";
import { api } from "@shared/routes";
import type { studentImports } from "@shared/schema";
import { normalizeGeography } from "@shared/entityResolution";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { resolutionReviewQueryKey } from "@/lib/gisRegistry";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TablePagination } from "@/components/ui/table-pagination";
import { PageHeader, PageSkeleton, PageState } from "@/components/ui/workspace-page";

type StagedStudent = typeof studentImports.$inferSelect;
const stagingKey = ["/api/imports/staging"] as const;
const pageSize = 25;

export default function StagedImports() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const staging = useQuery<StagedStudent[]>({ queryKey: stagingKey });
  const records = useMemo(() => (staging.data ?? []).filter(row => row.id > 0)
    .sort((a, b) => new Date(b.importedAt).getTime() - new Date(a.importedAt).getTime() || b.id - a.id), [staging.data]);
  const statuses = [...new Set(records.map(row => row.importStatus))].sort();
  const applicable = records.filter(row => row.importStatus === "Matched" || row.importStatus === "Unmatched").length;
  const terms = normalizeGeography(search).split(" ").filter(Boolean);
  const filtered = records.filter(row => {
    if (status !== "all" && row.importStatus !== status) return false;
    const text = normalizeGeography([row.fullName, row.studentNumber, row.previousSchool, row.program].join(" "));
    return terms.every(term => text.includes(term));
  });
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const rows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const apply = useMutation({
    mutationFn: async (): Promise<{ appliedCount: number }> => (await apiRequest("POST", "/api/imports/apply")).json(),
    onSuccess: async ({ appliedCount }) => {
      await Promise.all([stagingKey, [api.gis.processedStudents.path], [api.gis.mapData.path], [api.gis.overview.path], resolutionReviewQueryKey]
        .map(queryKey => queryClient.invalidateQueries({ queryKey })));
      toast({ title: "Imports applied", description: `${appliedCount.toLocaleString()} records added to student data.` });
    },
  });

  if (staging.isPending) return <PageSkeleton label="Loading staged imports" />;

  return (
    <div className="workspace-scroll">
      <div className="workspace-page">
        <PageHeader title="Staged imports" actions={
          <Button size="sm" disabled={apply.isPending || staging.isError || applicable === 0} onClick={() => apply.mutate()}>
            {apply.isPending ? <Loader2 className="motion-safe:animate-spin" aria-hidden /> : <Layers aria-hidden />}
            {apply.isPending ? "Applying imports…" : `Apply ${applicable.toLocaleString()} staged records`}
          </Button>
        } />
        {staging.isError ? <PageState title="Could not load staged imports" onRetry={() => void staging.refetch()} /> : (
          <section className="overflow-hidden rounded-lg border bg-card">
            <div className="flex flex-wrap items-center gap-2 border-b p-3 sm:p-4">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input className="pl-9" aria-label="Search staged records" placeholder="Search number, name, school, or program"
                  value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} />
              </div>
              <Select value={status} onValueChange={value => { setStatus(value); setPage(1); }}>
                <SelectTrigger className="w-36" aria-label="Import status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  {statuses.map(value => <SelectItem key={value} value={value}>{value}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {apply.isError && <p className="border-b p-3 text-sm text-destructive" role="alert">{apply.error.message}</p>}
            <Table aria-label="Staged student records" className="table-fixed">
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead scope="col" className="h-10 px-3">Student</TableHead>
                  <TableHead scope="col" className="hidden h-10 w-[35%] sm:table-cell">Reported school</TableHead>
                  <TableHead scope="col" className="hidden h-10 w-32 md:table-cell">Program</TableHead>
                  <TableHead scope="col" className="h-10 w-24 px-2 sm:w-32">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow><TableCell colSpan={4} className="h-28 text-center text-muted-foreground">
                    {records.length ? "No records match your filters." : "There are no staged records."}
                  </TableCell></TableRow>
                ) : rows.map(row => (
                  <TableRow key={row.id}>
                    <TableCell className="px-3 py-2.5 [overflow-wrap:anywhere]">
                      <p className="font-medium">{row.fullName}</p>
                      <p className="text-xs text-muted-foreground">{row.studentNumber}</p>
                      {row.previousSchool && <p className="text-xs text-muted-foreground sm:hidden">{row.previousSchool}</p>}
                    </TableCell>
                    <TableCell className="hidden break-words py-2.5 sm:table-cell">{row.previousSchool || "—"}</TableCell>
                    <TableCell className="hidden break-words py-2.5 md:table-cell">{row.program || "—"}</TableCell>
                    <TableCell className="px-2 py-2.5"><Badge variant="secondary" className="font-normal">{row.importStatus}</Badge></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePagination page={currentPage} pageSize={pageSize} total={filtered.length} label="staged records" onPageChange={setPage} />
          </section>
        )}
      </div>
    </div>
  );
}
