import { Button } from "@/components/ui/button";

export function TablePagination({ page, pageSize, total, label, onPageChange }: {
  page: number;
  pageSize: number;
  total: number;
  label: string;
  onPageChange: (page: number) => void;
}) {
  if (total === 0) return null;

  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  const pageCount = Math.ceil(total / pageSize);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2.5 sm:px-4">
      <p className="text-xs tabular-nums text-muted-foreground" role="status">
        {first.toLocaleString()}–{last.toLocaleString()} of {total.toLocaleString()} {label}
      </p>
      {pageCount > 1 && (
        <nav aria-label={`${label} pages`} className="flex gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>Previous</Button>
          <Button variant="outline" size="sm" disabled={page >= pageCount} onClick={() => onPageChange(page + 1)}>Next</Button>
        </nav>
      )}
    </div>
  );
}
