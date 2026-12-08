import type { ReactNode } from "react";
import { Link } from "wouter";
import { ChevronDown } from "lucide-react";
import { Button } from "./button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./dropdown-menu";
import { Skeleton } from "./skeleton";
import { cn } from "@/lib/utils";

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <header className="workspace-page-header workspace-reveal">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

type PageLink = { path: string; label: string };
type PageLinkGroup = { label: string; items: PageLink[] };

export function PageLinks({ label, items, groups = [], active }: {
  label: string; items: PageLink[]; groups?: PageLinkGroup[]; active: string;
}) {
  return (
    <nav aria-label={label} className="workspace-page-links">
      {items.map(item => (
        <Link key={item.path} href={item.path} aria-current={active === item.path ? "page" : undefined}
          className={cn("workspace-page-link", active === item.path && "workspace-page-link-active")}>
          {item.label}
        </Link>
      ))}
      {groups.map(group => {
        const current = group.items.find(item => item.path === active);
        return (
          <DropdownMenu key={group.label}>
            <DropdownMenuTrigger className={cn("workspace-page-link", current && "workspace-page-link-active")}
              aria-label={current ? `${group.label}, current page ${current.label}` : group.label}>
              {current?.label ?? group.label}<ChevronDown className="size-3.5" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {group.items.map(item => (
                <DropdownMenuItem key={item.path} asChild>
                  <Link href={item.path} aria-current={item.path === active ? "page" : undefined}>{item.label}</Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      })}
    </nav>
  );
}

type SkeletonLayout = "table" | "dashboard" | "analytics" | "map" | "settings";

export function PageSkeleton({ label = "Loading page", layout = "table" }: {
  label?: string; layout?: SkeletonLayout;
}) {
  if (layout === "map") {
    return (
      <div className="flex min-h-0 flex-1 gap-3 p-3" role="status" aria-label={label}>
        <Skeleton className="hidden w-56 shrink-0 rounded-xl lg:block" aria-hidden />
        <div className="relative min-h-52 flex-1 rounded-xl border bg-muted/60" aria-hidden>
          <Skeleton className="absolute left-3 top-3 h-10 w-28 bg-card" />
          <Skeleton className="absolute right-3 top-3 h-28 w-10 bg-card" />
          <Skeleton className="absolute bottom-3 left-3 h-9 w-32 bg-card" />
        </div>
      </div>
    );
  }

  return (
    <div className="workspace-scroll" role="status" aria-label={label}>
      <div className="workspace-page" aria-hidden>
        <div className="flex items-center justify-between gap-4">
          <Skeleton className="h-8 w-44" />
          <Skeleton className="h-9 w-24" />
        </div>
        {layout === "dashboard" || layout === "analytics" ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Skeleton className="h-32 rounded-xl" /><Skeleton className="h-32 rounded-xl" />
            </div>
            <div className="grid gap-3 lg:grid-cols-[1.5fr_1fr]">
              <Skeleton className="h-64 rounded-xl" /><Skeleton className="h-64 rounded-xl" />
            </div>
          </>
        ) : layout === "settings" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Skeleton className="h-48 rounded-xl" /><Skeleton className="h-48 rounded-xl" />
          </div>
        ) : (
          <>
            <Skeleton className="h-9 w-full max-w-md" />
            <div className="divide-y overflow-hidden rounded-xl border bg-card">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className={cn("grid grid-cols-3 gap-4 p-3", i === 0 && "bg-muted/40")}>
                  <Skeleton className="h-4 w-4/5" /><Skeleton className="h-4 w-3/5" /><Skeleton className="h-4 w-1/2 justify-self-end" />
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function PageState({ title, detail, onRetry }: { title: string; detail?: string; onRetry?: () => void }) {
  return (
    <div className="rounded-lg border bg-card p-6 text-center" role={onRetry ? "alert" : "status"}>
      <p className="font-medium">{title}</p>
      {detail && <p className="mt-1 text-sm text-muted-foreground">{detail}</p>}
      {onRetry && <Button className="mt-3" size="sm" variant="outline" onClick={onRetry}>Retry</Button>}
    </div>
  );
}
