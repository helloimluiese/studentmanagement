import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { PageState } from "@/components/ui/workspace-page";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { resolutionReviewQueryKey } from "@/lib/gisRegistry";

type SyncBatch = {
  batchId: string;
  totalRecords: number;
  fetchedAt: string;
  appliedAt: string | null;
  status: "staged" | "applied";
};
type ImportProgress = { isProcessing: boolean; processed: number; total: number; errors: number; percentage: number };
type SyncJob = { status: "pending" | "processing" | "completed" | "failed"; error?: string };
const batchKey = ["/api/integrations/last-batch"];

export function ApiSettingsCenter({ view }: { view: "sources" | "maintenance" }) {
  return view === "sources" ? <GoogleSheetsSource /> : <DataMaintenance />;
}

function GoogleSheetsSource() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const settings = useQuery<Record<string, string>>({ queryKey: ["/api/settings"] });
  const batchQuery = useQuery<SyncBatch>({ queryKey: batchKey, staleTime: 20_000 });
  const [sourceUrl, setSourceUrl] = useState("");
  const [token, setToken] = useState("");
  const [mode, setMode] = useState("staging");
  const [jobId, setJobId] = useState<string>();
  const jobQuery = useQuery<SyncJob>({
    queryKey: ["/api/jobs", jobId],
    enabled: Boolean(jobId),
    refetchInterval: (query) => query.state.error || query.state.data?.status === "completed" || query.state.data?.status === "failed" ? false : 800,
  });
  const jobStatus = jobQuery.data?.status;
  const progressQuery = useQuery<ImportProgress>({
    queryKey: ["/api/imports/progress"],
    staleTime: 0,
    refetchInterval: (query) => {
      if (jobStatus === "failed" || jobStatus === "completed") return false;
      return query.state.data?.isProcessing || jobStatus === "processing" || jobStatus === "pending" ? 800 : false;
    },
  });

  useEffect(() => {
    if (settings.data) {
      setSourceUrl(settings.data.sheetsUrl ?? "");
      setToken(settings.data.sheetsToken ?? "");
    }
  }, [settings.data]);

  useEffect(() => {
    if (jobStatus !== "completed" && jobStatus !== "failed") return;
    for (const key of ["/api/imports/progress", "/api/students/processed", "/api/gis/overview", "/api/imports/logs", "/api/imports/staging", resolutionReviewQueryKey[0], "/api/schoolRegistry"]) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  }, [jobStatus, queryClient]);

  const sync = useMutation({
    mutationFn: async () => {
      const source = { sheetsUrl: sourceUrl.trim(), sheetsToken: token.trim() };
      await apiRequest("POST", "/api/settings", source);
      const result = await apiRequest("POST", "/api/integrations/sync-google-sheets", { ...source, syncMode: mode });
      return result.json() as Promise<{ jobId: string; batchMemory: SyncBatch }>;
    },
    onSuccess: (result) => {
      setJobId(result.jobId);
      queryClient.setQueryData(batchKey, result.batchMemory);
      void progressQuery.refetch();
      toast({ title: "Sheet import queued" });
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["/api/settings"] }),
  });
  const apply = useMutation({
    mutationFn: () => apiRequest("POST", "/api/integrations/apply-batch"),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: batchKey });
      void queryClient.invalidateQueries({ queryKey: ["/api/students/processed"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/gis/overview"] });
      toast({ title: "Batch marked as applied" });
    },
  });
  const batch = batchQuery.data?.batchId === "BATCH-INITIAL" ? undefined : batchQuery.data;
  const progress = progressQuery.data;
  const processing = jobStatus === "failed" || jobStatus === "completed"
    ? false
    : Boolean(progress?.isProcessing || (jobId && !jobQuery.isError));
  const busy = sync.isPending || processing;

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[1.4fr_1fr]">
      <Card>
        <CardHeader><CardTitle>Google Sheets</CardTitle></CardHeader>
        <CardContent>
          {settings.isError ? <PageState title="Could not load source settings" onRetry={() => void settings.refetch()} /> : (
            <form className="space-y-4" onSubmit={event => { event.preventDefault(); sync.mutate(); }}>
              <div className="space-y-2">
                <Label htmlFor="sheets-url">Spreadsheet URL</Label>
                <Input id="sheets-url" type="url" required value={sourceUrl} onChange={event => setSourceUrl(event.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/…" disabled={settings.isPending || busy} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="sheets-token">Access token <span className="text-muted-foreground">(optional)</span></Label>
                <Input id="sheets-token" type="password" autoComplete="off" value={token}
                  onChange={event => setToken(event.target.value)} disabled={settings.isPending || busy} />
              </div>
              <fieldset className="space-y-2" disabled={busy}>
                <legend className="text-sm font-medium">Batch approval</legend>
                <RadioGroup value={mode} onValueChange={setMode} className="flex flex-wrap gap-x-5 gap-y-2">
                  <Label className="flex items-center gap-2"><RadioGroupItem value="staging" disabled={busy} /> Manual approval</Label>
                  <Label className="flex items-center gap-2"><RadioGroupItem value="live" disabled={busy} /> Record as applied</Label>
                </RadioGroup>
                <p className="text-xs text-muted-foreground">Both options import into the active roster. Manual approval leaves the batch open for review.</p>
              </fieldset>
              <Button type="submit" disabled={settings.isPending || busy || !sourceUrl.trim()}>
                {sync.isPending ? "Connecting…" : processing ? "Importing…" : "Sync spreadsheet"}
              </Button>
              {sync.isError && <p role="alert" className="text-sm text-destructive">{sync.error.message}</p>}
              {processing && <div className="space-y-2" role="status">
                <p className="text-sm">{progress?.isProcessing && progress.total > 0
                  ? `${progress.processed.toLocaleString()} of ${progress.total.toLocaleString()} rows processed`
                  : "Waiting for the import worker…"}</p>
                {progress?.isProcessing && <Progress value={progress.percentage} aria-label="Import progress" />}
              </div>}
              {jobQuery.isError && <PageState title="Could not check import status" onRetry={() => void jobQuery.refetch()} />}
              {jobStatus === "failed" && <p role="alert" className="text-sm text-destructive">Import failed. Check the source and try again.</p>}
              {jobStatus === "completed" && <p role="status" className="text-sm">
                {progress?.errors ? `Import finished with ${progress.errors.toLocaleString()} row errors.` : "Import finished."}
              </p>}
            </form>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Latest Sheets batch</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {batchQuery.isError ? <PageState title="Could not load the latest batch" onRetry={() => void batchQuery.refetch()} /> : batchQuery.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">Loading latest batch…</p>
          ) : batch ? (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">Batch</dt><dd className="break-all">{batch.batchId}</dd>
                <dt className="text-muted-foreground">Rows queued</dt><dd>{batch.totalRecords.toLocaleString()}</dd>
                <dt className="text-muted-foreground">Fetched</dt><dd>{new Date(batch.fetchedAt).toLocaleString()}</dd>
                <dt className="text-muted-foreground">Approval</dt><dd>{batch.status === "applied" ? "Applied" : "Awaiting approval"}</dd>
              </dl>
              {batch.status === "staged" && <Button variant="outline" disabled={busy || apply.isPending || jobStatus === "failed"}
                onClick={() => {
                  if (window.confirm("Apply this batch? This also marks all current student records with a pending map review as mapped.")) apply.mutate();
                }}>
                {apply.isPending ? "Applying…" : "Apply batch"}
              </Button>}
              {apply.isError && <p role="alert" className="text-sm text-destructive">{apply.error.message}</p>}
            </>
          ) : <p className="text-sm text-muted-foreground">No recorded Sheets batches.</p>}
          <div className="flex flex-wrap gap-2 border-t pt-3">
            <Button size="sm" variant="outline" asChild><Link href="/data/staging">Staged imports</Link></Button>
            <Button size="sm" variant="outline" asChild><Link href="/data/review">Location review</Link></Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function DataMaintenance() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const action = useMutation({
    mutationFn: (operation: "archive-data" | "clear-data") => apiRequest("POST", `/api/admin/${operation}`),
    onSuccess: (_data, operation) => {
      void queryClient.invalidateQueries();
      toast({ title: operation === "archive-data" ? "Student data archived" : "Import data reset" });
    },
  });

  return (
    <div className="max-w-3xl space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Archive current dataset</CardTitle>
          <CardDescription>Move active student records to Archives and clear the staging area.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={action.isPending} onClick={() => {
            if (window.confirm("Archive active student records and clear the staging area?")) action.mutate("archive-data");
          }}>{action.variables === "archive-data" && action.isPending ? "Archiving…" : "Archive student data"}</Button>
          <Button variant="ghost" asChild><Link href="/data/archives">Open archives</Link></Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Reset imported data</CardTitle>
          <CardDescription>Permanently deletes imported student records, staging data, and import logs.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="destructive" disabled={action.isPending} onClick={() => {
            if (window.confirm("Permanently delete all imported student records, staging data, and import logs?")) action.mutate("clear-data");
          }}>{action.variables === "clear-data" && action.isPending ? "Resetting…" : "Reset imported data"}</Button>
        </CardContent>
      </Card>
      {action.isError && <p role="alert" className="text-sm text-destructive">{action.error.message}</p>}
    </div>
  );
}
