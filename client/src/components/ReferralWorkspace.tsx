import { useMemo, useState } from "react";
import { Copy, ExternalLink, KeyRound, MoreHorizontal, Plus, Search } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@shared/routes";
import type { Student, publicReferrals as publicReferralsTable } from "@shared/schema";
import { useCreateReferral, useDeleteReferral, useReferrals, useUpdateReferral } from "@/hooks/use-referrals";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TablePagination } from "@/components/ui/table-pagination";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader, PageState } from "@/components/ui/workspace-page";
import { Skeleton } from "@/components/ui/skeleton";

export default function ReferralWorkspace() {
  const referralsQuery = useReferrals();
  const { data: students = [] } = useQuery<Student[]>({ queryKey: [api.students.list.path] });
  const referrals = referralsQuery.data ?? [];
  const create = useCreateReferral();
  const update = useUpdateReferral();
  const remove = useDeleteReferral();
  const [formOpen, setFormOpen] = useState(false);
  const [page, setPage] = useState(1);
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState<"all" | "student" | "public">("all");
  const [selectedReferrerId, setSelectedReferrerId] = useState("");
  const [candidateName, setCandidateName] = useState("");
  const [relationship, setRelationship] = useState("");
  const [contactNumber, setContactNumber] = useState("");
  const [notes, setNotes] = useState("");
  const publicQuery = useQuery<Array<typeof publicReferralsTable.$inferSelect>>({ queryKey: ["/api/public-referrals"] });
  const publicReferrals = publicQuery.data ?? [];
  const studentsById = useMemo(() => new Map(students.map((student) => [student.id, student])), [students]);
  const publicReferralUrl = `${window.location.origin}/referral`;

  const updatePublicReferral = async (id: number, status: string) => {
    try {
      await apiRequest("PATCH", `/api/public-referrals/${id}`, { status });
      void queryClient.invalidateQueries({ queryKey: ["/api/public-referrals"] });
      toast({ title: "Updated", description: `Public referral marked as ${status}.` });
    } catch (err: any) {
      toast({ title: "Update failed", description: err?.message || "Could not update referral.", variant: "destructive" });
    }
  };

  const deletePublicReferral = async (id: number) => {
    try {
      await apiRequest("DELETE", `/api/public-referrals/${id}`);
      void queryClient.invalidateQueries({ queryKey: ["/api/public-referrals"] });
      toast({ title: "Deleted", description: "Public referral removed." });
    } catch (err: any) {
      toast({ title: "Delete failed", description: err?.message || "Could not delete referral.", variant: "destructive" });
    }
  };

  const combinedReferrals = useMemo(() => {
    const studentRows = referrals.map((r) => ({
      key: `student-${r.id}`,
      id: r.id,
      source: "student" as const,
      referrerId: r.referrerId,
      referrerName: null as string | null,
      referrerContact: null as string | null,
      referredName: r.referredName,
      relationship: r.relationship,
      contactNumber: r.contactNumber,
      notes: r.notes,
      status: r.status,
      createdAt: r.createdAt,
    }));
    const publicRows = publicReferrals.map(r => ({
      key: `public-${r.id}`,
      id: r.id as number,
      source: "public" as const,
      referrerId: null as number | null,
      referrerName: (r.referrerName || "Public Referrer") as string,
      referrerContact: (r.referrerContact || null) as string | null,
      referredName: r.referredName as string,
      relationship: r.relationship as string,
      contactNumber: (r.contactNumber || null) as string | null,
      notes: (r.notes || null) as string | null,
      status: (r.status || "pending") as string,
      createdAt: r.createdAt,
    }));
    return [...studentRows, ...publicRows];
  }, [referrals, publicReferrals]);

  const stats = useMemo(() => ({
    total: combinedReferrals.length,
    pending: combinedReferrals.filter((referral) => referral.status === "pending").length,
    approved: combinedReferrals.filter((referral) => referral.status === "approved").length,
    rejected: combinedReferrals.filter((referral) => referral.status === "rejected").length,
  }), [combinedReferrals]);

  const filteredReferrals = useMemo(() => {
    const query = search.trim().toLowerCase();
    return combinedReferrals
      .filter((referral) => sourceFilter === "all" || referral.source === sourceFilter)
      .filter((referral) => statusFilter === "all" || referral.status === statusFilter)
      .filter((referral) => {
        if (!query) return true;
        const referrer = referral.referrerId ? studentsById.get(referral.referrerId) : undefined;
        return [
          referral.referredName,
          referral.relationship,
          referral.contactNumber || "",
          referral.notes || "",
          referral.status,
          referral.referrerName || "",
          referral.referrerContact || "",
          referrer?.name || "",
          referrer?.studentNumber || "",
          referrer?.referralCode || "",
        ].some((value) => value.toLowerCase().includes(query));
      })
      .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  }, [combinedReferrals, search, statusFilter, sourceFilter, studentsById]);

  const resetForm = () => {
    setSelectedReferrerId("");
    setCandidateName("");
    setRelationship("");
    setContactNumber("");
    setNotes("");
  };

  const submitInternalReferral = async () => {
    if (!candidateName.trim() || !relationship.trim()) {
      toast({
        title: "Missing referral details",
        description: "Add the candidate name and relationship before saving.",
        variant: "destructive",
      });
      return;
    }

    try {
      await create.mutateAsync({
      referrerId: selectedReferrerId ? Number(selectedReferrerId) : undefined,
      referredName: candidateName.trim(),
      relationship: relationship.trim(),
      contactNumber: contactNumber.trim() || null,
      notes: notes.trim() || null,
      status: "pending",
    });
      resetForm();
      setFormOpen(false);
    } catch (error) {
      toast({ title: "Could not save referral", description: error instanceof Error ? error.message : undefined, variant: "destructive" });
    }
  };

  const copyPublicLink = async () => {
    try {
      await navigator.clipboard.writeText(publicReferralUrl);
      toast({ title: "Referral link copied" });
    } catch {
      toast({ title: "Could not copy link", description: "Open the referral portal to copy its URL.", variant: "destructive" });
    }
  };

  const pageSize = 20;
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filteredReferrals.length / pageSize)));
  const pageRows = filteredReferrals.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const loading = referralsQuery.isPending || publicQuery.isPending;
  const error = referralsQuery.isError || publicQuery.isError;

  return (
    <div className="workspace-page">
      <PageHeader title="Referrals" actions={<>
        <Button variant="outline" size="sm" onClick={() => void copyPublicLink()}><Copy aria-hidden /> Copy portal link</Button>
        <Button variant="outline" size="sm" asChild><a href={publicReferralUrl} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden /> Open portal</a></Button>
        <Button size="sm" onClick={() => setFormOpen(true)}><Plus aria-hidden /> Add referral</Button>
      </>} />

      {!error && <div className="workspace-reveal grid grid-cols-2 gap-3 sm:grid-cols-4" aria-busy={loading}>
        {[
          ["All referrals", stats.total, "all"], ["Pending", stats.pending, "pending"], ["Approved", stats.approved, "approved"], ["Rejected", stats.rejected, "rejected"],
        ].map(([label, value, filter]) => (
          <button key={filter} type="button" aria-pressed={statusFilter === filter} disabled={loading}
            className="workspace-surface referral-stat px-3 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-4"
            onClick={() => { setStatusFilter(String(filter)); setPage(1); }}>
            <span className="block text-xs text-muted-foreground">{label}</span>
            {loading ? <Skeleton className="mt-1 h-7 w-10" /> : (
              <span className="mt-1 block text-xl font-semibold tabular-nums">{Number(value).toLocaleString()}</span>
            )}
          </button>
        ))}
      </div>}

      <Dialog open={formOpen} onOpenChange={open => { if (!create.isPending) setFormOpen(open); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add referral</DialogTitle><DialogDescription>Candidate name and relationship are required.</DialogDescription></DialogHeader>
          <form className="space-y-3" onSubmit={event => { event.preventDefault(); void submitInternalReferral(); }}>
            <Select value={selectedReferrerId || "none"} onValueChange={(value) => setSelectedReferrerId(value === "none" ? "" : value)}>
              <SelectTrigger className="h-10 border-border/60 bg-muted/30 text-foreground">
                <SelectValue placeholder="Optional referrer" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No linked referrer</SelectItem>
                {students.map((student) => (
                  <SelectItem key={student.id} value={String(student.id)}>
                    {student.name} - {student.referralCode}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              name="candidateFullName"
              aria-label="Candidate full name"
              className="h-10 border-border/60 bg-muted/30 text-foreground placeholder:text-muted-foreground"
              placeholder="Candidate full name"
              value={candidateName}
              onChange={(event) => setCandidateName(event.target.value)}
            />
            <Input
              name="candidateRelationship"
              aria-label="Relationship to referrer"
              className="h-10 border-border/60 bg-muted/30 text-foreground placeholder:text-muted-foreground"
              placeholder="Relationship to referrer"
              value={relationship}
              onChange={(event) => setRelationship(event.target.value)}
            />
            <Input
              name="candidateContactNumber"
              aria-label="Contact number"
              className="h-10 border-border/60 bg-muted/30 text-foreground placeholder:text-muted-foreground"
              placeholder="Contact number"
              value={contactNumber}
              onChange={(event) => setContactNumber(event.target.value)}
            />
            <Textarea
              name="admissionsNotes"
              aria-label="Notes for admissions follow-up"
              className="min-h-24 border-border/60 bg-muted/30 text-foreground placeholder:text-muted-foreground"
              placeholder="Notes for admissions follow-up"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={create.isPending} onClick={() => setFormOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={create.isPending}>{create.isPending ? "Saving…" : "Save referral"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

        <Card className="workspace-reveal overflow-hidden">
          <CardHeader className="border-b border-border/40 bg-muted/20 pb-3">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <CardTitle className="text-base">Review queue</CardTitle>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    name="referralSearch"
                    aria-label="Search referrals"
                    className="h-10 w-full border-border/60 bg-muted/30 pl-9 text-foreground placeholder:text-muted-foreground sm:w-72"
                    placeholder="Search referrals..."
                    value={search}
                    onChange={(event) => { setSearch(event.target.value); setPage(1); }}
                  />
                </div>
                <Select value={sourceFilter} onValueChange={(v) => { setSourceFilter(v as "all" | "student" | "public"); setPage(1); }}>
                  <SelectTrigger aria-label="Referral source" className="h-10 border-border/60 bg-muted/30 text-foreground sm:w-44"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Sources</SelectItem>
                    <SelectItem value="student">Verified Student</SelectItem>
                    <SelectItem value="public">Non-Student / Public</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={statusFilter} onValueChange={value => { setStatusFilter(value); setPage(1); }}>
                  <SelectTrigger aria-label="Referral status" className="h-10 border-border/60 bg-muted/30 text-foreground sm:w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value="pending">Pending</SelectItem>
                    <SelectItem value="approved">Approved</SelectItem>
                    <SelectItem value="rejected">Rejected</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardHeader>
          <div>
            <Table aria-label="Referral records" className="table-fixed" aria-busy={loading}>
              <TableHeader>
                <TableRow>
                  <TableHead>Candidate</TableHead>
                  <TableHead className="hidden w-[26%] md:table-cell">Referrer</TableHead>
                  <TableHead className="hidden w-36 lg:table-cell">Contact</TableHead>
                  <TableHead className="w-24 px-1 sm:w-28">Status</TableHead>
                  <TableHead className="w-12 px-1 text-center"><span className="sr-only">Actions</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? Array.from({ length: 4 }, (_, index) => (
                  <TableRow key={index} aria-hidden>
                    <TableCell><Skeleton className="mb-2 h-4 w-3/4" /><Skeleton className="h-3 w-1/3" /></TableCell>
                    <TableCell className="hidden md:table-cell"><Skeleton className="h-4 w-2/3" /></TableCell>
                    <TableCell className="hidden lg:table-cell"><Skeleton className="h-4 w-3/4" /></TableCell>
                    <TableCell><Skeleton className="h-5 w-full rounded-full" /></TableCell>
                    <TableCell><Skeleton className="h-5 w-4" /></TableCell>
                  </TableRow>
                )) : error || pageRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                      {error ? (
                        <PageState title="Could not load referrals" onRetry={() => void Promise.all([publicQuery.refetch(), referralsQuery.refetch()])} />
                      ) : "No referrals match your filters."}
                    </TableCell>
                  </TableRow>
                ) : pageRows.map((referral) => {
                  const referrer = referral.referrerId ? studentsById.get(referral.referrerId) : undefined;
                  const isPublic = referral.source === "public";
                  return (
                    <TableRow key={referral.key}>
                      <TableCell>
                        <p className="font-medium [overflow-wrap:anywhere]">{referral.referredName}</p>
                        {referral.contactNumber && <p className="text-xs text-muted-foreground lg:hidden">{referral.contactNumber}</p>}
                        {(referrer?.name || referral.referrerName) && <p className="text-xs text-muted-foreground md:hidden">{referrer?.name || referral.referrerName}</p>}
                        <p className="text-xs text-muted-foreground">{referral.relationship}</p>
                        {referral.notes ? <p className="mt-1 break-words text-xs text-muted-foreground">{referral.notes}</p> : null}
                      </TableCell>
                      <TableCell className="hidden break-words md:table-cell">
                        {isPublic ? (
                          <div>
                            <div className="flex items-center gap-1.5">
                              <p className="font-medium">{referral.referrerName}</p>
                              <Badge variant="outline" className="text-[10px] border-indigo-500/30 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">Non-Student</Badge>
                            </div>
                            {referral.referrerContact ? (
                              <p className="text-xs text-muted-foreground">{referral.referrerContact}</p>
                            ) : null}
                          </div>
                        ) : referrer ? (
                          <div>
                            <div className="flex items-center gap-1.5">
                              <p className="font-medium">{referrer.name}</p>
                              <Badge variant="outline" className="text-[10px] border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">Student</Badge>
                            </div>
                            <p className="flex items-center gap-1 text-xs text-muted-foreground">
                              <KeyRound className="h-3 w-3" />
                              {referrer.referralCode}
                            </p>
                          </div>
                        ) : (
                          <span className="text-sm text-muted-foreground">Unlinked lead</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        <span className="text-sm">{referral.contactNumber || "No contact"}</span>
                      </TableCell>

                      <TableCell className="px-1">
                        <ReferralStatusBadge status={referral.status} />
                      </TableCell>
                      <TableCell className="px-1 text-center">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button size="icon" variant="ghost" aria-label={`Actions for ${referral.referredName}`}><MoreHorizontal aria-hidden /></Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {(["approved", "rejected", "pending"] as const).map(status => (
                              <DropdownMenuItem key={status} disabled={referral.status === status || update.isPending}
                                onSelect={() => isPublic ? void updatePublicReferral(referral.id, status) : update.mutate({ id: referral.id, updates: { status } })}>
                                {status === "approved" ? "Approve" : status === "rejected" ? "Reject" : "Return to pending"}
                              </DropdownMenuItem>
                            ))}
                            <DropdownMenuItem className="text-destructive" onSelect={() => {
                              if (confirm(`Delete referral for ${referral.referredName}?`)) {
                                if (isPublic) void deletePublicReferral(referral.id);
                                else remove.mutate(referral.id);
                              }
                            }}>Delete referral</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          {!loading && !error && <TablePagination page={currentPage} pageSize={pageSize} total={filteredReferrals.length} label="referrals" onPageChange={setPage} />}
        </Card>
    </div>
  );
}

function ReferralStatusBadge({ status }: { status: string }) {
  const tone = status === "approved"
    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
    : status === "rejected"
      ? "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400"
      : "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400";

  const label = status === "approved" ? "Approved" : status === "rejected" ? "Rejected" : "Pending";

  return <Badge variant="outline" className={cn("font-semibold text-xs", tone)}>{label}</Badge>;
}
