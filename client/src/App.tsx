import { lazy, Suspense, useEffect } from "react";
import { Switch, Route, Redirect, useLocation, useSearch } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/components/theme-provider";
import { setDynamicCatalog, setDynamicDepartments } from "@shared/programIntelligence";
import { AuthProvider, useAuth } from "./hooks/use-auth";
import { PageSkeleton, PageState } from "@/components/ui/workspace-page";
import { canOpenDestination, findDestination, landingPath } from "@/lib/workspaceNavigation";
import { Button } from "@/components/ui/button";

// Route-level code splitting: keeps /referral and /auth ultra-light on mobile devices
const Dashboard = lazy(() => import("./pages/Dashboard"));
const ReferralClient = lazy(() => import("./pages/ReferralClient"));
const AuthPage = lazy(() => import("./pages/Auth"));
const NotFound = lazy(() => import("@/pages/not-found"));

function WorkspaceRoute() {
  const [path] = useLocation();
  const search = useSearch();
  const { user, isLoading, error, retry, logout } = useAuth();
  const destination = findDestination(path);
  const canonicalPath = destination && (destination.path + (search ? "?" + search : ""));
  if (path !== "/" && !destination) return <NotFound />;
  if (isLoading) return <PageSkeleton label="Checking session" />;
  if (error) return <div className="workspace-page"><PageState title="Could not check your session" onRetry={retry} /></div>;
  if (!user) return <Redirect to={canonicalPath ? "/auth?next=" + encodeURIComponent(canonicalPath) : "/auth"} replace />;
  if (!destination || !canOpenDestination(destination, user)) {
    const landing = landingPath(user);
    if (landing === "/") return <main className="workspace-public flex h-full items-center justify-center p-4">
      <div className="workspace-surface space-y-3 p-5">
        <h1 className="text-lg">No pages assigned</h1>
        <p className="text-sm text-muted-foreground">Ask an administrator to enable the pages you need.</p>
        <Button variant="outline" onClick={() => void logout().catch(() => undefined)}>Sign out</Button>
      </div>
    </main>;
    return <Redirect to={landing} replace />;
  }
  if (path !== destination.path && canonicalPath) return <Redirect to={canonicalPath} replace />;
  return <Dashboard destination={destination} />;
}

function AppRouter() {
  const { user } = useAuth();
  const { data: dynamicProgs } = useQuery({ queryKey: ["/api/programs"], enabled: Boolean(user) });
  const { data: dynamicDepts } = useQuery({ queryKey: ["/api/departments"], enabled: Boolean(user) });

  useEffect(() => {
    if (dynamicProgs) {
      setDynamicCatalog(dynamicProgs as any);
    }
  }, [dynamicProgs]);

  useEffect(() => {
    if (dynamicDepts) {
      setDynamicDepartments(dynamicDepts as any);
    }
  }, [dynamicDepts]);

  return (
    <Suspense fallback={<PageSkeleton />}>
      <Switch>
        <Route path="/auth" component={AuthPage} />
        <Route path="/referral" component={ReferralClient} />
        <Route path="/portal" component={ReferralClient} />
        <Route component={WorkspaceRoute} />
      </Switch>
    </Suspense>
  );
}

export default function App() {
  useEffect(() => {
    const scrollTimers = new Map<HTMLElement, number>();
    const showScrollbar = (event: Event) => {
      const scroller = event.target;
      if (!(scroller instanceof HTMLElement)) return;

      scroller.setAttribute("data-scrolling", "");
      window.clearTimeout(scrollTimers.get(scroller));
      scrollTimers.set(scroller, window.setTimeout(() => {
        scroller.removeAttribute("data-scrolling");
        scrollTimers.delete(scroller);
      }, 700));
    };

    document.addEventListener("scroll", showScrollbar, { capture: true, passive: true });
    return () => {
      document.removeEventListener("scroll", showScrollbar, true);
      for (const [scroller, timer] of scrollTimers) {
        window.clearTimeout(timer);
        scroller.removeAttribute("data-scrolling");
      }
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider>
          <Toaster />
          <AuthProvider>
            <AppRouter />
          </AuthProvider>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
