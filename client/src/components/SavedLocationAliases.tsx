import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { normalizeGeography } from "@shared/entityResolution";
import { Input } from "./ui/input";
import { Badge } from "./ui/badge";
import { Tabs, TabsList, TabsTrigger } from "./ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";
import { TablePagination } from "./ui/table-pagination";
import { PageHeader, PageSkeleton, PageState } from "./ui/workspace-page";

type SavedAlias = {
  id: number;
  alias: string;
  name: string;
  municipality: string | null;
  province: string | null;
  evidence: string;
  status: string;
};

const pageSize = 20;

export function SavedLocationAliases() {
  const [dimension, setDimension] = useState<"schools" | "barangays">("schools");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const aliases = useQuery<Record<typeof dimension, SavedAlias[]>>({
    queryKey: ["/api/admin/gis/aliases"],
    queryFn: async () => (await apiRequest("GET", "/api/admin/gis/aliases")).json(),
  });
  const terms = normalizeGeography(search).split(" ").filter(Boolean);
  const filtered = (aliases.data?.[dimension] ?? []).filter(row => {
    const searchable = normalizeGeography([row.alias, row.name, row.municipality, row.province, row.evidence, row.status].filter(Boolean).join(" "));
    return terms.every(term => searchable.includes(term));
  }).sort((first, second) => first.alias.localeCompare(second.alias) || first.id - second.id);
  const visiblePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const offset = (visiblePage - 1) * pageSize;

  return (
    <div className="workspace-scroll">
      <div className="workspace-page">
        <PageHeader title="Saved spellings" description="The matcher reuses spellings marked Verified." />
        <div className="flex flex-wrap items-center gap-3">
          <Tabs value={dimension} onValueChange={value => { setDimension(value as typeof dimension); setPage(1); }}>
            <TabsList aria-label="Location type">
              <TabsTrigger value="schools">Schools</TabsTrigger>
              <TabsTrigger value="barangays">Barangays</TabsTrigger>
            </TabsList>
          </Tabs>
          <Input aria-label="Search saved spellings" placeholder="Search spelling or location" className="max-w-xs"
            value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} />
        </div>
        {aliases.isPending ? <PageSkeleton label="Loading saved spellings" /> : aliases.isError ? (
          <PageState title="Could not load saved spellings" onRetry={() => void aliases.refetch()} />
        ) : (
          <div className="workspace-surface overflow-hidden">
            <Table aria-label="Saved spellings" className="min-w-[22rem]">
              <TableHeader><TableRow>
                <TableHead scope="col">Saved spelling</TableHead>
                <TableHead scope="col">Matches to</TableHead>
                <TableHead scope="col">Evidence</TableHead>
                <TableHead scope="col">Status</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {filtered.slice(offset, offset + pageSize).map(row => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium [overflow-wrap:anywhere]">{row.alias}</TableCell>
                    <TableCell className="[overflow-wrap:anywhere]">
                      {row.name}
                      <p className="text-xs text-muted-foreground">{[row.municipality, row.province].filter(Boolean).join(", ")}</p>
                    </TableCell>
                    <TableCell className="text-muted-foreground [overflow-wrap:anywhere]">{row.evidence}</TableCell>
                    <TableCell><Badge variant={row.status === "verified" ? "secondary" : "outline"} className="capitalize">{row.status}</Badge></TableCell>
                  </TableRow>
                ))}
                {!filtered.length && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">
                  {search.trim() ? "No spellings match your search." : "No spellings saved yet."}
                </TableCell></TableRow>}
              </TableBody>
            </Table>
            <TablePagination page={visiblePage} total={filtered.length} pageSize={pageSize} label="saved spellings" onPageChange={setPage} />
          </div>
        )}
      </div>
    </div>
  );
}
