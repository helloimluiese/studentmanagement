import { useMemo, useState } from "react";
import type { StudentProcessed } from "@shared/schema";
import { Card, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";
import { TablePagination } from "./ui/table-pagination";

const monthFormat = new Intl.DateTimeFormat("en-PH", { year: "numeric", month: "long", timeZone: "UTC" });

export function EnrollmentActivity({ students }: { students: StudentProcessed[] }) {
  const { months, municipalities, missingDates } = useMemo(() => {
    const byMonth = new Map<string, number>();
    const byResidence = new Map<string, { name: string; count: number }>();
    let missingDates = 0;
    for (const student of students) {
      const date = new Date(student.enrollmentDate);
      if (Number.isFinite(date.getTime())) {
        const month = date.toISOString().slice(0, 7);
        byMonth.set(month, (byMonth.get(month) ?? 0) + 1);
      } else missingDates += 1;

      const name = [student.municipality?.trim(), student.province?.trim()].filter(Boolean).join(", ") || "Unspecified";
      const key = name.toLowerCase();
      const residence = byResidence.get(key) ?? { name, count: 0 };
      residence.count += 1;
      byResidence.set(key, residence);
    }
    return {
      months: [...byMonth.entries()].sort(([a], [b]) => b.localeCompare(a))
        .map(([month, count]) => ({ name: monthFormat.format(new Date(month + "-01T00:00:00Z")), count })),
      municipalities: [...byResidence.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      missingDates,
    };
  }, [students]);

  return (
    <div className="grid items-start gap-4 md:grid-cols-2">
      <CountTable title="Enrollment by month" group="Recorded month" rows={months} detail={
        missingDates ? `${missingDates.toLocaleString()} active records have no usable enrollment date.` : "Based on enrollment dates stored on active student records."
      } />
      <CountTable title="Student residence" group="Municipality and province" rows={municipalities} />
    </div>
  );
}

function CountTable({ title, group, detail, rows }: {
  title: string; group: string; detail?: string; rows: { name: string; count: number }[];
}) {
  const [page, setPage] = useState(1);
  const pageSize = 12;
  const currentPage = Math.min(page, Math.max(1, Math.ceil(rows.length / pageSize)));
  const offset = (currentPage - 1) * pageSize;
  return (
    <Card className="overflow-hidden">
      <CardHeader><CardTitle>{title}</CardTitle>{detail && <CardDescription>{detail}</CardDescription>}</CardHeader>
      <Table aria-label={title}>
        <TableHeader className="bg-muted/40"><TableRow>
          <TableHead scope="col">{group}</TableHead><TableHead scope="col" className="text-right">Students</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {rows.slice(offset, offset + pageSize).map(row => <TableRow key={row.name}>
            <TableCell>{row.name}</TableCell><TableCell className="text-right tabular-nums">{row.count.toLocaleString()}</TableCell>
          </TableRow>)}
          {rows.length === 0 && <TableRow><TableCell colSpan={2} className="py-8 text-center text-muted-foreground">No records to summarize.</TableCell></TableRow>}
        </TableBody>
      </Table>
      <TablePagination page={currentPage} pageSize={pageSize} total={rows.length} label="groups" onPageChange={setPage} />
    </Card>
  );
}
