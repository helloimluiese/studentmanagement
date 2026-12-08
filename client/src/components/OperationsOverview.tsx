import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { canOpenDestination, findDestination } from "@/lib/workspaceNavigation";
import { ArrowRight, ArrowUpRight, Database, MapPin, Users } from "lucide-react";
import { Link } from "wouter";
import type { Import } from "@shared/schema";
import { resolutionReviewQueryKey } from "@/lib/gisRegistry";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "./ui/button";
import { PageHeader, PageState } from "./ui/workspace-page";
import { Skeleton } from "./ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

type Coverage = { eligible: number; resolved: number; missingCoordinates: number };
const countFormat = new Intl.NumberFormat();
const percentFormat = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const reducedMotion = "(prefers-reduced-motion: reduce)";

function AnimatedCount({ value }: { value: number }) {
  const [display, setDisplay] = useState(() => window.matchMedia(reducedMotion).matches ? value : 0);
  const displayedCount = useRef(display);
  useEffect(() => {
    const preference = window.matchMedia(reducedMotion);
    const from = displayedCount.current;
    if (from === value) return;
    const update = (count: number) => {
      displayedCount.current = count;
      setDisplay(count);
    };
    if (preference.matches) {
      update(value);
      return;
    }
    const start = performance.now();
    let frame = 0;
    const render = (now: number) => {
      const progress = preference.matches ? 1 : Math.min(1, (now - start) / 480);
      update(Math.round(from + (value - from) * (1 - (1 - progress) ** 3)));
      if (progress < 1) frame = requestAnimationFrame(render);
    };
    frame = requestAnimationFrame(render);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <><span aria-hidden>{countFormat.format(display)}</span><span className="sr-only">{countFormat.format(value)}</span></>;
}

function CoverageBar({ label, coverage }: { label: string; coverage?: Coverage }) {
  const ratio = coverage?.eligible ? coverage.resolved / coverage.eligible : 0;
  const percentage = Math.min(1, Math.max(0, ratio));
  return (
    <div>
      <div className="mb-2 flex justify-between gap-2 text-sm">
        <span className="font-medium">{label}</span>
        {coverage ? (
          <span className="tabular-nums text-muted-foreground">
            {coverage.eligible ? percentFormat.format(percentage) : "No eligible records"}
          </span>
        ) : <Skeleton className="h-5 w-12" />}
      </div>
      {coverage ? (
        <>
          <span className="sr-only">{countFormat.format(coverage.resolved)} of {countFormat.format(coverage.eligible)} records matched</span>
          <div className="overview-chart-track" aria-hidden>
            <div className="workspace-chart-fill bg-[var(--workspace-accent-ink)]" style={{ width: `${percentage * 100}%` }} />
          </div>
        </>
      ) : <Skeleton className="h-3 w-full" />}
    </div>
  );
}

export function OperationsOverview({ overview, unavailable, retry, imports, importsLoading, retryImports }: {
  overview?: { totalStudentsSynced: number; verifiedSchools: number; freshmenCount: number; transfereeCount: number } | null;
  unavailable?: boolean;
  retry?: () => void;
  imports: Import[];
  importsLoading?: boolean;
  retryImports?: () => void;
}) {
  const { user } = useAuth();
  const canVisit = (path: string) => Boolean(user && canOpenDestination(findDestination(path)!, user));
  const isAdmin = user?.role === "admin";
  const locations = useQuery<{ summary: Record<"school" | "barangay", Coverage> }>({
    queryKey: [...resolutionReviewQueryKey, "dashboard"],
    queryFn: async () => (await apiRequest("GET", resolutionReviewQueryKey[0] + "?view=summary")).json(),
    staleTime: 60_000,
  });
  const latest = imports[0];
  const school = locations.data?.summary.school;
  const barangay = locations.data?.summary.barangay;
  const entryCounts = overview && [
    { label: "Freshmen", value: overview.freshmenCount },
    { label: "Transferees", value: overview.transfereeCount },
  ];
  const entryMax = entryCounts ? Math.max(1, ...entryCounts.map(item => item.value)) : 1;

  return (
    <div className="workspace-scroll">
      <div className="workspace-page">
        <PageHeader title="Enrollment overview" actions={isAdmin && <Button asChild><Link href="/data"><Database aria-hidden /> Data sources</Link></Button>} />
        <div className="overview-layout">
          {unavailable ? (
            <div className="overview-totals"><PageState title="Could not load enrollment totals" onRetry={retry} /></div>
          ) : (
            <div className="overview-totals overview-reveal grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:gap-4">
              {[
                { label: "Active students", value: overview?.totalStudentsSynced, href: "/students", icon: Users },
                { label: "Schools with pins", value: overview?.verifiedSchools, href: "/data/schools", icon: MapPin },
              ].map(({ icon: Icon, ...item }) => {
                const linked = canVisit(item.href);
                const content = <>
                  <span className="flex items-start justify-between gap-3">
                    <span className="overview-stat-icon"><Icon className="size-4" aria-hidden /></span>
                    {linked && <ArrowUpRight className="size-4 shrink-0" aria-hidden />}
                  </span>
                  <span className="mt-3 block text-sm font-medium">{item.label}</span>
                  {item.value === undefined
                    ? <Skeleton className="mt-1 h-9 w-24" aria-label={`Loading ${item.label.toLowerCase()}`} role="status" />
                    : <span className="mt-1 block text-3xl font-semibold leading-9 tracking-tight tabular-nums"><AnimatedCount value={item.value} /></span>}
                </>;
                const className = "overview-stat workspace-surface";
                return linked ? <Link key={item.label} href={item.href} className={className}>{content}</Link>
                  : <div key={item.label} className={className}>{content}</div>;
              })}
            </div>
          )}
          <section className="overview-entry overview-reveal workspace-surface p-5" aria-labelledby="entry-title">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 id="entry-title" className="text-base font-semibold">Enrollment by entry type</h2>
              {canVisit("/analytics") && <Button variant="outline" size="sm" asChild><Link href="/analytics">Analytics <ArrowRight aria-hidden /></Link></Button>}
            </div>
            {unavailable ? <p className="text-sm text-muted-foreground">Enrollment counts are unavailable.</p> : entryCounts ? (
              <ul className="grid grid-cols-2 gap-2 rounded-xl bg-muted/55 px-3 py-3 sm:gap-4 sm:px-5">
                {entryCounts.map(({ label, value }) => (
                  <li key={label} className="min-w-0">
                    <div className="overview-entry-plot" aria-hidden>
                      <div className="overview-entry-bar" style={{ height: `${value / entryMax * 100}%` }} />
                    </div>
                    <span className="mt-2 block text-sm font-medium">{label}</span>
                    <span className="text-sm tabular-nums text-muted-foreground">{countFormat.format(value)}</span>
                  </li>
                ))}
              </ul>
            ) : <Skeleton className="h-[9.5rem] w-full rounded-xl" role="status" aria-label="Loading entry counts" />}
          </section>
          <section className="overview-coverage overview-reveal workspace-surface flex flex-col gap-5 p-5" aria-labelledby="coverage-title">
            <div className="flex items-center justify-between gap-3">
              <h2 id="coverage-title" className="text-base font-semibold">Location match coverage</h2>
              <MapPin className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </div>
            {locations.isError ? <PageState title="Could not load coverage" onRetry={() => void locations.refetch()} /> : (
              <div className="space-y-5" aria-busy={locations.isPending}>
                <CoverageBar label="School of origin" coverage={school} />
                <CoverageBar label="Barangay of residence" coverage={barangay} />
              </div>
            )}
            {canVisit("/map") && <Button size="sm" variant="outline" className="mt-auto self-start" asChild><Link href="/map">Explore map <ArrowRight aria-hidden /></Link></Button>}
          </section>
          <section className="overview-review overview-reveal workspace-surface overflow-hidden" aria-labelledby="location-review-title">
            <div className="flex items-center justify-between gap-3 border-b px-5 py-4">
              <h2 id="location-review-title" className="text-base font-semibold">Location review queue</h2>
              {isAdmin && <Button size="sm" variant="outline" asChild><Link href="/data/review">Open queue</Link></Button>}
            </div>
            {locations.isError ? (
              <div className="p-4"><PageState title="Could not load match counts" onRetry={() => void locations.refetch()} /></div>
            ) : (
              <Table aria-label="Location review counts" aria-busy={locations.isPending}>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead scope="col">Student records</TableHead>
                    <TableHead scope="col" className="text-right">Need a match</TableHead>
                    <TableHead scope="col" className="text-right">Need a pin</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[{ dimension: "school", label: "School", data: school }, { dimension: "barangay", label: "Barangay", data: barangay }].map(item => (
                    <TableRow key={item.dimension}>
                      <TableCell>{item.label}</TableCell>
                      {[
                        { issue: "match", count: item.data && item.data.eligible - item.data.resolved },
                        { issue: "pin", count: item.data?.missingCoordinates },
                      ].map(cell => (
                        <TableCell key={cell.issue} className="text-right tabular-nums">
                          {cell.count === undefined ? <Skeleton className="ml-auto h-4 w-8" /> : !isAdmin || cell.count === 0 ? countFormat.format(cell.count) : (
                            <Link className="font-medium text-primary underline-offset-4 hover:underline focus-visible:underline"
                              href={`/data/review?location=${item.dimension}&issue=${cell.issue}`}
                              aria-label={`${countFormat.format(cell.count)} ${item.dimension} records need a ${cell.issue}`}>
                              {countFormat.format(cell.count)}
                            </Link>
                          )}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </section>
          {isAdmin && <section className="overview-import overview-reveal workspace-surface flex flex-col gap-4 p-5" aria-labelledby="recent-import-title">
            <div className="flex items-center justify-between gap-2">
              <h2 id="recent-import-title" className="text-base font-semibold">Latest import</h2>
              <Button size="sm" variant="outline" asChild><Link href="/data/imports">History</Link></Button>
            </div>
            {retryImports ? <PageState title="Could not load recent imports" onRetry={retryImports} /> : importsLoading ? (
              <div className="space-y-2" role="status" aria-label="Loading latest import">
                <Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-1/2" />
              </div>
            ) : latest ? (
              <div className="space-y-2 rounded-lg bg-muted/55 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2"><strong className="break-all font-semibold">{latest.source}</strong><span className="capitalize text-muted-foreground">{latest.status}</span></div>
                <p className="text-muted-foreground">{new Date(latest.startedAt).toLocaleString()}</p>
                <p className="tabular-nums">{countFormat.format(latest.importedCount)} imported · {countFormat.format(latest.failedCount)} failed</p>
              </div>
            ) : <p className="text-sm text-muted-foreground">No import history.</p>}
            <Button size="sm" variant="outline" className="mt-auto self-start" asChild><Link href="/data/staging">Review staged imports <ArrowRight aria-hidden /></Link></Button>
          </section>}
        </div>
      </div>
    </div>
  );
}
