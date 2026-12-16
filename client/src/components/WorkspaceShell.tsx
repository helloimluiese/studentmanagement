import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { BarChart3, Database, GraduationCap, LayoutDashboard, Map, Menu, PanelLeftClose, PanelLeftOpen, Search, Settings, UserPlus, Users, X } from "lucide-react";
import { AccountMenu } from "./AccountMenu";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "./ui/sheet";
import { Tooltip, TooltipContent, TooltipPortal, TooltipTrigger } from "./ui/tooltip";
import { PageLinks } from "./ui/workspace-page";
import { useAuth } from "@/hooks/use-auth";
import { canOpenDestination, workspaceDestinations, workspaceTitle, type WorkspaceArea } from "@/lib/workspaceNavigation";
import { cn } from "@/lib/utils";

const icons = {
  "/dashboard": LayoutDashboard, "/students": Users, "/scholars": GraduationCap, "/referrals": UserPlus,
  "/map": Map, "/analytics": BarChart3, "/data": Database, "/settings": Settings,
  "/settings/appearance": Settings,
};
const areas: WorkspaceArea[] = ["Operations", "Analysis", "Configuration"];
const collapseKey = "trimex-gis-core:workspace-nav-collapsed";
const dataGroups = [
  { label: "Imports", paths: ["/data/staging", "/data/imports", "/data/sync"] },
  { label: "Directories", paths: ["/data/schools", "/data/barangays", "/data/aliases"] },
  { label: "Record management", paths: ["/data/archives", "/data/maintenance"] },
];

function SidebarTooltip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipPortal>
        <TooltipContent side="right" sideOffset={12} className="text-xs motion-reduce:animate-none">{label}</TooltipContent>
      </TooltipPortal>
    </Tooltip>
  );
}

export function WorkspaceShell({ path, hideChrome = false, children }: {
  path: string; hideChrome?: boolean; children: ReactNode;
}) {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(collapseKey) === "true"; } catch { return false; }
  });
  const [searchText, setSearchText] = useState("");
  const [focusSearch, setFocusSearch] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const desktopSearchRef = useRef<HTMLInputElement>(null);
  const mobileSearchRef = useRef<HTMLInputElement>(null);
  const mobileTitleRef = useRef<HTMLHeadingElement>(null);
  const destinations = workspaceDestinations.filter(item => canOpenDestination(item, user ?? { role: "user" }));
  const searchTerms = searchText.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const searching = searchTerms.length > 0;
  const matchingDestinations = searching ? destinations.filter(item => {
    const searchable = `${item.label} ${item.area} ${item.path.replace(/[/-]/g, " ")}`.toLowerCase();
    return searchTerms.every(term => searchable.includes(term));
  }) : [];
  const settingsVisible = destinations.some(item => item.path === "/settings");
  const primary = destinations.filter(item => item.primary || (!settingsVisible && item.path === "/settings/appearance"));
  const active = primary.find(item => path === item.path || path.startsWith(item.path + "/"));
  const sectionLinks = active?.path === "/data" || active?.path === "/settings"
    ? destinations.filter(item => item.path === active.path || item.path.startsWith(active.path + "/"))
      .map(item => ({ path: item.path, label: item.path === "/data" ? "Sources" : item.path === "/settings" ? "Map" : item.label }))
    : [];
  const sectionGroups = active?.path === "/data" ? dataGroups.map(group => ({
    label: group.label,
    items: sectionLinks.filter(item => group.paths.includes(item.path))
      .sort((a, b) => group.paths.indexOf(a.path) - group.paths.indexOf(b.path)),
  })).filter(group => group.items.length > 0) : [];
  const directLinks = sectionLinks.filter(item => !sectionGroups.some(group => group.items.includes(item)));

  const updateCollapsed = useCallback((next: boolean) => {
    setCollapsed(next);
    try { localStorage.setItem(collapseKey, String(next)); } catch { /* current session still applies */ }
  }, []);

  const openSearch = useCallback(() => {
    if (window.matchMedia("(min-width: 768px)").matches) updateCollapsed(false);
    else setMobileNavOpen(true);
    setFocusSearch(true);
  }, [updateCollapsed]);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 768px)");
    const closeOnDesktop = () => {
      if (desktop.matches) setMobileNavOpen(false);
    };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  useEffect(() => {
    if (hideChrome) return;
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        openSearch();
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [hideChrome, openSearch]);

  useEffect(() => {
    if (!focusSearch || hideChrome) return;
    const input = window.matchMedia("(min-width: 768px)").matches ? desktopSearchRef.current : mobileSearchRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    setFocusSearch(false);
  }, [collapsed, focusSearch, hideChrome, mobileNavOpen]);

  const finishNavigation = () => {
    setSearchText("");
    setMobileNavOpen(false);
  };

  const renderSearch = (inputRef: typeof desktopSearchRef) => (
    <form role="search" className="relative shrink-0 px-2.5 py-1.5" onSubmit={event => {
      event.preventDefault();
      const firstMatch = matchingDestinations[0];
      if (firstMatch) {
        finishNavigation();
        navigate(firstMatch.path);
      }
    }}>
      <Search className="pointer-events-none absolute left-5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input ref={inputRef} type="search" aria-label="Search pages" placeholder="Search pages"
        value={searchText} onChange={event => setSearchText(event.target.value)}
        className="h-10 rounded-lg pl-9 pr-9 text-base [&::-webkit-search-cancel-button]:hidden md:text-sm" />
      {searchText && <Button type="button" variant="ghost" size="icon"
        className="absolute right-3.5 top-1/2 size-8 -translate-y-1/2 rounded-md" aria-label="Clear page search"
        onClick={() => { setSearchText(""); inputRef.current?.focus(); }}>
        <X aria-hidden />
      </Button>}
    </form>
  );

  const renderNavigation = (compact: boolean, mobile = false) => (
    <nav aria-label={!compact && searching ? "Page search results" : "Workspace navigation"} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-2.5 py-3">
      {!compact && searching && matchingDestinations.length === 0 && (
        <p role="status" className="px-3 text-sm text-muted-foreground">No matching pages</p>
      )}
      {areas.map(area => {
        const filtering = !compact && searching;
        const items = (filtering ? matchingDestinations : primary).filter(item => item.area === area);
        if (!items.length) return null;
        return (
          <div key={area} aria-label={area}>
            {!compact && <p className="mb-1.5 px-3 text-xs font-medium text-muted-foreground">{area}</p>}
            {items.map(item => {
              const Icon = icons[item.path as keyof typeof icons];
              const current = filtering ? path === item.path : active?.path === item.path;
              const link = (
                <Link href={item.path} aria-label={item.label}
                  aria-current={(mobile ? path === item.path : current) ? "page" : undefined}
                  onClick={finishNavigation}
                  className={cn("workspace-nav-link", current && "workspace-nav-link-active", compact && "justify-center px-0", mobile && "min-h-11")}>
                  {Icon && <Icon className="size-4 shrink-0" aria-hidden />}
                  {!compact && <span className="truncate">{item.label}</span>}
                </Link>
              );
              return mobile ? (
                <div key={item.path}>
                  {link}
                  {!filtering && current && sectionLinks.length > 1 && (
                    <div className="mb-2 ml-5 border-l pl-2">
                      {sectionLinks.filter(section => section.path !== item.path).map(section => (
                        <Link key={section.path} href={section.path} onClick={() => setMobileNavOpen(false)}
                          aria-current={section.path === path ? "page" : undefined}
                          className={cn("workspace-nav-link min-h-11", section.path === path && "bg-accent font-semibold text-accent-foreground")}>
                          {section.label}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              ) : <SidebarTooltip key={item.path} label={item.label}>{link}</SidebarTooltip>;
            })}
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className={cn("workspace-shell", hideChrome && "workspace-shell-fullscreen")}>
      {!hideChrome && (
        <>
          <a className="workspace-skip" href="#workspace-content">Skip to content</a>
          <aside aria-label={workspaceTitle} className={cn("workspace-sidebar", collapsed && "workspace-sidebar-collapsed")}>
            <div className={cn("flex h-16 shrink-0 items-center gap-2 px-3", collapsed && "justify-center")}>
              {!collapsed && (
                <>
                  <img className="workspace-brand-icon" src="/favicon.ico?v=original" alt="" width={28} height={28} />
                  <span className="min-w-0 flex-1 text-xs font-semibold leading-tight">{workspaceTitle}</span>
                </>
              )}
              <SidebarTooltip label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
                <Button size="icon" variant="ghost"
                  className={cn("relative shrink-0 rounded-md", collapsed ? "group size-10" : "size-7")}
                  aria-expanded={!collapsed} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                  onClick={() => updateCollapsed(!collapsed)}>
                  {collapsed ? (
                    <>
                      <img className="workspace-brand-icon transition-opacity group-hover:opacity-0 group-focus-visible:opacity-0 motion-reduce:transition-none"
                        src="/favicon.ico?v=original" alt="" width={28} height={28} />
                      <PanelLeftOpen className="absolute inset-0 m-auto opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none" aria-hidden />
                    </>
                  ) : <PanelLeftClose aria-hidden />}
                </Button>
              </SidebarTooltip>
            </div>
            {collapsed ? (
              <div className="flex shrink-0 justify-center p-2">
                <SidebarTooltip label="Search pages">
                  <Button size="icon" variant="ghost" aria-label="Search pages" onClick={openSearch}><Search aria-hidden /></Button>
                </SidebarTooltip>
              </div>
            ) : renderSearch(desktopSearchRef)}
            {renderNavigation(collapsed)}
            <div className="flex shrink-0 justify-center p-2"><AccountMenu showIdentity={!collapsed} side="top" /></div>
          </aside>
          <header className="workspace-mobile-header">
            <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="size-11 shrink-0 rounded-lg" aria-label="Open workspace navigation">
                  <Menu aria-hidden />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" onOpenAutoFocus={event => {
                event.preventDefault();
                if (focusSearch || document.activeElement === mobileSearchRef.current) mobileSearchRef.current?.focus();
                else mobileTitleRef.current?.focus();
              }} className="flex h-dvh w-[min(20rem,calc(100vw-3rem))] flex-col gap-0 overflow-hidden bg-card p-0 pb-[env(safe-area-inset-bottom)] motion-reduce:animate-none [&>button:last-child]:right-3 [&>button:last-child]:top-3 [&>button:last-child]:grid [&>button:last-child]:size-9 [&>button:last-child]:place-items-center">
                <div className="flex min-h-16 shrink-0 items-center gap-2.5 py-3 pl-4 pr-14">
                  <img className="workspace-brand-icon" src="/favicon.ico?v=original" alt="" width={28} height={28} />
                  <SheetTitle ref={mobileTitleRef} tabIndex={-1} className="text-xs leading-tight outline-none">{workspaceTitle}</SheetTitle>
                  <SheetDescription className="sr-only">Navigate to a workspace page.</SheetDescription>
                </div>
                {renderSearch(mobileSearchRef)}
                {renderNavigation(false, true)}
              </SheetContent>
            </Sheet>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{destinations.find(item => item.path === path)?.label ?? active?.label ?? workspaceTitle}</span>
            <AccountMenu />
          </header>
        </>
      )}
      <main id="workspace-content" tabIndex={-1} className="workspace-content">
        {sectionLinks.length > 0 && <div className="hidden shrink-0 md:block"><PageLinks label={active?.label + " pages"} items={directLinks} groups={sectionGroups} active={path} /></div>}
        {children}
      </main>
    </div>
  );
}
