import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { BarChart3, Database, GraduationCap, LayoutDashboard, Map, Menu, PanelLeftClose, PanelLeftOpen, Search, Settings, UserPlus, Users } from "lucide-react";
import { AccountMenu } from "./AccountMenu";
import { Button } from "./ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "./ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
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
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const destinations = workspaceDestinations.filter(item => canOpenDestination(item, user ?? { role: "user" }));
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
        setSearchOpen(open => !open);
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [hideChrome]);

  const toggleSidebar = () => {
    const next = !collapsed;
    setCollapsed(next);
    try { localStorage.setItem(collapseKey, String(next)); } catch { /* current session still applies */ }
  };

  const renderNavigation = (compact: boolean, mobile = false) => (
    <nav aria-label="Workspace navigation" className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-2.5 py-3">
      {areas.map(area => {
        const items = primary.filter(item => item.area === area);
        if (!items.length) return null;
        return (
          <div key={area} aria-label={area}>
            {!compact && <p className="mb-1.5 px-3 text-xs font-medium text-muted-foreground">{area}</p>}
            {items.map(item => {
              const Icon = icons[item.path as keyof typeof icons];
              const current = active?.path === item.path;
              const link = (
                <Link href={item.path} aria-label={item.label}
                  aria-current={(mobile ? path === item.path : current) ? "page" : undefined}
                  onClick={mobile ? () => setMobileNavOpen(false) : undefined}
                  className={cn("workspace-nav-link", current && "workspace-nav-link-active", compact && "justify-center px-0", mobile && "min-h-11")}>
                  {Icon && <Icon className="size-4 shrink-0" aria-hidden />}
                  {!compact && <span className="truncate">{item.label}</span>}
                </Link>
              );
              return mobile ? (
                <div key={item.path}>
                  {link}
                  {current && sectionLinks.length > 1 && (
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
            <div className={cn("flex h-16 shrink-0 items-center gap-2 px-4", collapsed && "justify-center px-0")}>
              <img className="workspace-brand-icon" src="/favicon.ico?v=original" alt="" width={28} height={28} />
              {!collapsed && <span className="min-w-0 text-sm font-semibold leading-tight">{workspaceTitle}</span>}
            </div>
            <div className={cn("flex items-center justify-between gap-1 px-2 py-2", collapsed && "flex-col")}>
              {!collapsed && <Button size="sm" variant="outline" className="min-w-0 flex-1 justify-start rounded-lg" onClick={() => setSearchOpen(true)}>
                <Search aria-hidden /><span className="truncate">Search</span><kbd className="ml-auto text-[10px] text-muted-foreground">Ctrl K</kbd>
              </Button>}
              {collapsed && <SidebarTooltip label="Search">
                <Button size="icon" variant="ghost" aria-label="Search" onClick={() => setSearchOpen(true)}><Search aria-hidden /></Button>
              </SidebarTooltip>}
              <SidebarTooltip label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
                <Button size="icon" variant="ghost" aria-expanded={!collapsed} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                  onClick={toggleSidebar}>{collapsed ? <PanelLeftOpen aria-hidden /> : <PanelLeftClose aria-hidden />}</Button>
              </SidebarTooltip>
            </div>
            {renderNavigation(collapsed)}
            <div className="flex justify-center border-t p-2"><AccountMenu showIdentity={!collapsed} side="top" /></div>
          </aside>
          <header className="workspace-mobile-header">
            <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="size-11 shrink-0 rounded-lg" aria-label="Open workspace navigation">
                  <Menu aria-hidden />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="flex h-dvh w-[min(20rem,calc(100vw-3rem))] flex-col gap-0 overflow-hidden bg-card p-0 pb-[env(safe-area-inset-bottom)] motion-reduce:animate-none [&>button:last-child]:right-2 [&>button:last-child]:top-2 [&>button:last-child]:grid [&>button:last-child]:size-11 [&>button:last-child]:place-items-center">
                <div className="flex min-h-16 shrink-0 items-center gap-2.5 border-b py-3 pl-4 pr-14">
                  <img className="workspace-brand-icon" src="/favicon.ico?v=original" alt="" width={28} height={28} />
                  <SheetTitle className="text-sm leading-tight">{workspaceTitle}</SheetTitle>
                  <SheetDescription className="sr-only">Navigate to a workspace page.</SheetDescription>
                </div>
                {renderNavigation(false, true)}
              </SheetContent>
            </Sheet>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{destinations.find(item => item.path === path)?.label ?? active?.label ?? workspaceTitle}</span>
            <Button variant="ghost" size="icon" className="size-11 shrink-0" aria-label="Search" onClick={() => setSearchOpen(true)}><Search aria-hidden /></Button>
            <AccountMenu />
          </header>
          <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
            <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-md">
              <DialogTitle className="sr-only">Search</DialogTitle>
              <DialogDescription className="sr-only">Search the pages available in this workspace.</DialogDescription>
              <Command>
                <CommandInput placeholder="Search…" aria-label="Search pages" />
                <CommandList>
                  <CommandEmpty>No pages found.</CommandEmpty>
                  {areas.map(area => (
                    <CommandGroup key={area} heading={area}>
                      {destinations.filter(item => item.area === area).map(item => (
                        <CommandItem key={item.path} value={item.label} onSelect={() => { setSearchOpen(false); navigate(item.path); }}>
                          {item.label}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  ))}
                </CommandList>
              </Command>
            </DialogContent>
          </Dialog>
        </>
      )}
      <main id="workspace-content" tabIndex={-1} className="workspace-content">
        {sectionLinks.length > 0 && <div className="hidden shrink-0 md:block"><PageLinks label={active?.label + " pages"} items={directLinks} groups={sectionGroups} active={path} /></div>}
        {children}
      </main>
    </div>
  );
}
