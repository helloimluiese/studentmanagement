import { lazy, Suspense, useMemo, useState } from "react";
import { Compass, MapPin, Search } from "lucide-react";
import { PageHeader, PageSkeleton, PageState } from "@/components/ui/workspace-page";
import { hasCoordinates } from "@shared/schoolRegistry";
import { getProgramDistribution } from "@shared/programRecognition";
import { EnrollmentActivity } from "./EnrollmentActivity";
import { TablePagination } from "@/components/ui/table-pagination";

const PredictiveAnalyticsPanel = lazy(() => import("./PredictiveAnalyticsPanel").then(module => ({ default: module.PredictiveAnalyticsPanel })));
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import type { StudentProcessed } from "@shared/schema";
import { isStudentActiveForProgramGis, type ProgramAnalytics, type ProgramSchoolRegistry } from "@shared/programIntelligence";

interface ThesisIntelligenceWorkspaceProps {
  processedStudents: StudentProcessed[];
  loading: boolean;
  unavailable: boolean;
  retry: () => void;
  programSchools: ProgramSchoolRegistry[];
  programAnalytics?: ProgramAnalytics | null;
  onLaunchDefenseMode?: () => void;
  onSelectSchoolOnMap?: (schoolId: number) => void;
}

export function ThesisIntelligenceWorkspace({
  processedStudents,
  loading,
  unavailable,
  retry,
  programSchools,
  programAnalytics,
  onLaunchDefenseMode,
  onSelectSchoolOnMap,
}: ThesisIntelligenceWorkspaceProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const activeStudents = useMemo(
    () => processedStudents.filter(isStudentActiveForProgramGis),
    [processedStudents],
  );
  const totalEnrollees = activeStudents.length;

  // Municipal Breakdown
  const municipalStats = useMemo(() => {
    const map = new Map<string, { municipality: string; schoolsCount: number; studentCount: number }>();
    for (const school of programSchools) {
      if (school.totalStudentCount === 0) continue;
      const muni = school.municipality?.trim().toUpperCase() || "Unspecified";
      const existing = map.get(muni) || { municipality: muni, schoolsCount: 0, studentCount: 0 };
      existing.schoolsCount += 1;
      existing.studentCount += school.totalStudentCount || 0;
      map.set(muni, existing);
    }
    return Array.from(map.values()).sort((a, b) => b.studentCount - a.studentCount);
  }, [programSchools]);

  const lagunaStudents = useMemo(() => programSchools
    .filter(school => school.province?.trim().toLowerCase() === "laguna")
    .reduce((count, school) => count + school.totalStudentCount, 0), [programSchools]);

  // Ranked Feeder Schools
  const rankedFeeders = useMemo(() => {
    return [...programSchools]
      .filter((s) => (s.totalStudentCount || 0) > 0)
      .sort((a, b) => (b.totalStudentCount || 0) - (a.totalStudentCount || 0));
  }, [programSchools]);

  // Department pipelines
  const collegePipelines = useMemo(() => {
    if (!programAnalytics?.departmentDistribution) return [];
    return programAnalytics.departmentDistribution.map((dept) => {
      const feedingSchools = (programSchools || [])
        .filter((ps) => ps.dominantDepartment?.department === dept.department)
        .sort((a, b) => (b.filteredStudentCount || 0) - (a.filteredStudentCount || 0))
        .slice(0, 5);

      return {
        collegeCode: dept.department,
        collegeName: dept.departmentName,
        studentCount: dept.count,
        color: dept.color,
        topFeedingSchools: feedingSchools,
      };
    });
  }, [programAnalytics, programSchools]);

  // Demographics breakdown from real students data
  const demographics = useMemo(() => {
    let freshmen = 0;
    let transferees = 0;
    let otherEntry = 0;
    const yearLevels = new Map<string, number>();

    for (const student of activeStudents) {
      const entry = (student.admissionType || "").toLowerCase();
      if (entry.includes("fresh")) freshmen++;
      else if (entry.includes("trans")) transferees++;
      else otherEntry++;

      const yl = student.yearLevel?.trim() || "Unspecified";
      yearLevels.set(yl, (yearLevels.get(yl) || 0) + 1);
    }

    return {
      freshmen,
      transferees,
      otherEntry,
      yearLevels: Array.from(yearLevels.entries()).map(([level, count]) => ({ level, count })),
    };
  }, [activeStudents]);

  const programs = useMemo(() => getProgramDistribution(activeStudents), [activeStudents]);
  const feederSearch = searchQuery.trim().toLowerCase();
  const filteredFeeders = useMemo(() => rankedFeeders.filter(school =>
    !feederSearch || school.schoolName.toLowerCase().includes(feederSearch) ||
    (school.municipality ?? "").toLowerCase().includes(feederSearch),
  ), [rankedFeeders, feederSearch]);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filteredFeeders.length / pageSize)));
  const startIndex = (currentPage - 1) * pageSize;
  const visibleFeeders = filteredFeeders.slice(startIndex, startIndex + pageSize);

  if (loading) return <PageSkeleton label="Loading enrollment analytics" layout="analytics" />;
  if (unavailable || totalEnrollees === 0) {
    return (
      <div className="space-y-4">
        <PageHeader title="Analytics" />
        <PageState title={unavailable ? "Could not load analytics data" : "No active student records"}
          onRetry={unavailable ? retry : undefined} />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Analytics" actions={
        onLaunchDefenseMode && <Button size="sm" variant="outline" onClick={onLaunchDefenseMode}><Compass aria-hidden /> Map presentation</Button>
      } />
      <dl className="workspace-reveal grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["Active students", totalEnrollees],
          ["Feeder schools with pins", rankedFeeders.filter(hasCoordinates).length],
          ["Students from Laguna feeder schools", lagunaStudents],
          ["Feeder municipalities", municipalStats.filter(item => item.municipality !== "Unspecified").length],
        ].map(([label, count]) => (
          <div key={label} className="workspace-surface p-3 sm:p-4">
            <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{count.toLocaleString()}</dd>
          </div>
        ))}
      </dl>
      <Tabs defaultValue="feeders" className="min-w-0">
        <TabsList aria-label="Analytics views" className="flex h-auto flex-wrap justify-start gap-1">
          <TabsTrigger value="feeders">Feeder schools</TabsTrigger>
          <TabsTrigger value="municipalities">Municipalities</TabsTrigger>
          <TabsTrigger value="departments">Departments</TabsTrigger>
          <TabsTrigger value="demographics">Demographics</TabsTrigger>
          <TabsTrigger value="activity">Enrollment</TabsTrigger>
          <TabsTrigger value="ml_forecast">Forecasts</TabsTrigger>
        </TabsList>

        {/* TAB 1: Feeder School Ranking */}
        <TabsContent value="feeders" className="space-y-4 pt-3">
          <Card className="rounded-lg border-border bg-card shadow-sm">
            <CardHeader className="border-b border-border/40 pb-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <CardTitle className="text-base font-bold text-foreground">Feeder School Ranking</CardTitle>
                  <CardDescription className="text-xs text-muted-foreground">
                    High schools and institutions ranked by student admissions volume.
                  </CardDescription>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    aria-label="Search feeder schools"
                    placeholder="Search schools or municipality..."
                    value={searchQuery}
                    onChange={(event) => { setSearchQuery(event.target.value); setPage(1); }}
                    className="h-9 pl-9 rounded-xl bg-background/80 text-xs border-border/60 text-foreground placeholder:text-muted-foreground focus-visible:ring-primary"
                  />
                </div>
              </div>
            </CardHeader>

            <table aria-label="Feeder School Ranking" className="w-full table-fixed text-xs">
              <TableHeader className="sticky top-0 z-10 bg-card shadow-sm">
                <TableRow className="text-[10.5px] uppercase tracking-wider text-muted-foreground hover:bg-transparent border-b border-border/40">
                  <TableHead scope="col" className="h-10 w-8 px-1 text-center font-bold sm:w-12">#</TableHead>
                  <TableHead scope="col" className="h-10 px-2 font-bold sm:px-4">Feeder School</TableHead>
                  <TableHead scope="col" className="hidden h-10 w-[23%] font-bold sm:table-cell">Municipality</TableHead>
                  <TableHead scope="col" className="h-10 w-16 px-2 text-right font-bold sm:w-24 sm:px-4">Enrollees</TableHead>
                  <TableHead scope="col" className="h-10 w-12 px-2 text-right font-bold sm:w-16 sm:px-4">Share</TableHead>
                  {onSelectSchoolOnMap && <TableHead scope="col" className="h-10 w-12 px-1 text-center font-bold sm:w-24 sm:px-4">Action</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleFeeders.length === 0 ? (
                  <TableRow><TableCell colSpan={onSelectSchoolOnMap ? 6 : 5} className="h-24 text-center text-muted-foreground">No feeder schools found.</TableCell></TableRow>
                ) : visibleFeeders.map((school, index) => {
                    const count = school.totalStudentCount;
                    const pct = ((count / totalEnrollees) * 100).toFixed(1);
                    const municipality = school.municipality || "Unspecified";
                    const schoolType = school.schoolType || "";
                    return (
                      <TableRow key={school.id} className="h-14 border-b border-border/30 hover:bg-muted/40">
                        <TableCell className="px-1 py-2 text-center font-mono text-muted-foreground">
                          {startIndex + index + 1}
                        </TableCell>
                        <TableCell className="px-2 py-2 sm:px-4">
                          <span title={school.schoolName} className="block truncate font-semibold text-foreground">{school.schoolName}</span>
                          <span title={schoolType} className="hidden truncate text-[10px] text-muted-foreground sm:block">{schoolType}</span>
                          <span title={municipality} className="block truncate text-[10px] text-muted-foreground sm:hidden">{municipality}</span>
                        </TableCell>
                        <TableCell className="hidden py-2 font-medium text-muted-foreground sm:table-cell">
                          <span title={municipality} className="block truncate">{municipality}</span>
                        </TableCell>
                        <TableCell className="px-2 py-2 text-right font-bold text-foreground tabular-nums sm:px-4">
                          {count.toLocaleString()}
                        </TableCell>
                        <TableCell className="px-2 py-2 text-right font-semibold text-primary tabular-nums sm:px-4">
                          {pct}%
                        </TableCell>
                        {onSelectSchoolOnMap && <TableCell className="px-1 py-2 text-center sm:px-4">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2.5 text-[11px] font-semibold text-foreground/80 hover:text-primary hover:bg-muted/60 rounded-lg"
                            aria-label={`View ${school.schoolName} on the map`}
                            onClick={() => onSelectSchoolOnMap(school.id)}
                          >
                            <MapPin className="h-3 w-3 text-primary" />
                            <span className="hidden sm:inline">View</span>
                          </Button>
                        </TableCell>}
                      </TableRow>
                    );
                  })}
              </TableBody>
            </table>
            <TablePagination page={currentPage} pageSize={pageSize} total={filteredFeeders.length} label="schools" onPageChange={setPage} />
          </Card>
        </TabsContent>

        {/* TAB 2: Municipalities */}
        <TabsContent value="municipalities" className="space-y-4 pt-3">
          <Card className="rounded-lg border-border bg-card p-6 shadow-sm">
            <div className="border-b border-border/40 pb-4 mb-4">
              <CardTitle className="text-base font-bold text-foreground">Feeder school municipalities</CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                Grouped by the location of the feeder school.
              </CardDescription>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {municipalStats.map((muni) => {
                const maxStudents = municipalStats[0]?.studentCount || 1;
                const pctOfMax = Math.round((muni.studentCount / maxStudents) * 100);
                const pctOfTotal = ((muni.studentCount / totalEnrollees) * 100).toFixed(1);
                return (
                  <div key={muni.municipality} className="rounded-xl border border-border/60 bg-muted/20 p-3.5 shadow-2xs space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span className="text-foreground">{muni.municipality}</span>
                      <span className="font-mono text-muted-foreground">
                        {muni.studentCount.toLocaleString()} ({pctOfTotal}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted/60">
                      <div
                        className="workspace-chart-fill bg-[hsl(var(--chart-1))]"
                        style={{ width: `${pctOfMax}%` }}
                      />
                    </div>
                    <p className="text-xs text-muted-foreground">{muni.schoolsCount} feeder schools</p>
                  </div>
                );
              })}
            </div>
          </Card>
        </TabsContent>

        {/* TAB 3: Departments & Programs */}
        <TabsContent value="departments" className="space-y-4 pt-3">
          <Card>
            <CardHeader><CardTitle>Program enrollment</CardTitle></CardHeader>
            <Table aria-label="Enrollment by program">
              <TableHeader><TableRow><TableHead scope="col">Program</TableHead><TableHead scope="col">Department</TableHead>
                <TableHead scope="col" className="text-right">Students</TableHead></TableRow></TableHeader>
              <TableBody>{programs.map(program => (
                <TableRow key={program.code}><TableCell>{program.program}</TableCell><TableCell>{program.departmentName}</TableCell>
                  <TableCell className="text-right tabular-nums">{program.count.toLocaleString()}</TableCell></TableRow>
              ))}</TableBody>
            </Table>
          </Card>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {collegePipelines.map((college) => (
              <Card key={college.collegeCode} className="rounded-lg border-border bg-card shadow-sm flex flex-col justify-between overflow-hidden">
                <CardHeader className="pb-3 border-b border-border/40 bg-muted/20">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="h-3 w-3 rounded-full shrink-0 shadow-2xs" style={{ backgroundColor: college.color }} />
                      <div>
                        <Badge variant="outline" className="text-[10.5px] font-bold border-border/60 bg-background text-foreground">
                          {college.collegeCode}
                        </Badge>
                        <CardTitle className="mt-1 text-xs font-bold text-foreground leading-tight">
                          {college.collegeName}
                        </CardTitle>
                      </div>
                    </div>
                    <span className="rounded-lg bg-background border border-border/60 px-2 py-0.5 font-mono text-xs font-bold text-foreground">
                      {college.studentCount.toLocaleString()}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="pt-3 space-y-2 flex-1">
                  <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                    Top Feeding High Schools
                  </p>
                  <div className="space-y-1.5">
                    {college.topFeedingSchools.length === 0 ? (
                      <p className="text-xs text-muted-foreground italic">No feeder schools in this breakdown</p>
                    ) : (
                      college.topFeedingSchools.map((school: any, i: number) => (
                        <div key={school.id} className="flex items-center justify-between text-xs py-1 border-b border-border/30 last:border-0">
                          <span className="truncate pr-2 text-foreground/90 font-medium">
                            {i + 1}. {school.schoolName}
                          </span>
                          <span className="font-semibold text-foreground font-mono shrink-0">
                            {school.filteredStudentCount}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        {/* TAB 4: Demographics */}
        <TabsContent value="demographics" className="space-y-4 pt-3">
          <div className="grid gap-4 md:grid-cols-2">
            <Card className="rounded-lg border-border bg-card p-6 shadow-sm space-y-4">
              <div className="border-b border-border/40 pb-3">
                <CardTitle className="text-sm font-bold text-foreground">Entry Classification</CardTitle>
                <CardDescription className="text-xs text-muted-foreground">Admission type recorded on active student records</CardDescription>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-foreground/90">Freshmen</span>
                  <span className="font-mono font-bold text-foreground">
                    {demographics.freshmen.toLocaleString()} ({totalEnrollees > 0 ? Math.round((demographics.freshmen / totalEnrollees) * 100) : 0}%)
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted/60">
                  <div
                    className="workspace-chart-fill bg-[hsl(var(--chart-1))]"
                    style={{ width: `${totalEnrollees > 0 ? Math.round((demographics.freshmen / totalEnrollees) * 100) : 0}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-xs pt-2">
                  <span className="font-semibold text-foreground/90">Transferees</span>
                  <span className="font-mono font-bold text-foreground">
                    {demographics.transferees.toLocaleString()} ({totalEnrollees > 0 ? Math.round((demographics.transferees / totalEnrollees) * 100) : 0}%)
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted/60">
                  <div
                    className="workspace-chart-fill bg-[hsl(var(--chart-2))]"
                    style={{ width: `${totalEnrollees > 0 ? Math.round((demographics.transferees / totalEnrollees) * 100) : 0}%` }}
                  />
                </div>
                {demographics.otherEntry > 0 && <div className="flex items-center justify-between gap-2 border-t pt-2 text-xs">
                  <span>Other or unspecified</span>
                  <span className="tabular-nums">{demographics.otherEntry.toLocaleString()}</span>
                </div>}
              </div>
            </Card>

            <Card className="rounded-lg border-border bg-card p-6 shadow-sm space-y-4">
              <div className="border-b border-border/40 pb-3">
                <CardTitle className="text-sm font-bold text-foreground">Year Level Distribution</CardTitle>
              </div>

              <div className="space-y-3">
                {demographics.yearLevels.map(({ level, count }) => {
                  const pct = totalEnrollees > 0 ? Math.round((count / totalEnrollees) * 100) : 0;
                  return (
                    <div key={level} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-foreground/90">{level}</span>
                        <span className="font-mono font-bold text-foreground">{count.toLocaleString()} ({pct}%)</span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-muted/60">
                        <div className="workspace-chart-fill bg-[hsl(var(--chart-3))]" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="activity" className="pt-3"><EnrollmentActivity students={activeStudents} /></TabsContent>
        <TabsContent value="ml_forecast">
          <Suspense fallback={<PageSkeleton label="Loading forecasts" />}>
            <PredictiveAnalyticsPanel onSelectSchoolOnMap={onSelectSchoolOnMap} />
          </Suspense>
        </TabsContent>
      </Tabs>
    </div>
  );
}
