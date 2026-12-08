import { useState, type FormEvent } from "react";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { Redirect, useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { canOpenDestination, findDestination, landingPath, workspaceTitle } from "@/lib/workspaceNavigation";

export default function AuthPage() {
  const { user, login } = useAuth();
  const query = useSearch();
  const requested = new URLSearchParams(query).get("next");
  const [requestedPath, requestedSearch] = (requested ?? "").split(/\?(.*)/s, 2);
  const destination = findDestination(requestedPath);
  const { data: settings } = useQuery<Record<string, string>>({ queryKey: ["/api/settings"] });
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  if (user) {
    const next = destination && canOpenDestination(destination, user)
      ? destination.path + (requestedSearch ? "?" + requestedSearch : "")
      : landingPath(user);
    return <Redirect to={next} replace />;
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      await login({ username, password });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign in. Try again.");
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="workspace-public workspace-public-form" data-sign-in-theme={settings?.login_theme}>
      <section className="workspace-public-panel workspace-reveal max-w-[25rem] space-y-7 p-6 sm:p-8" aria-labelledby="sign-in-title">
        <header className="flex flex-col items-center gap-2 text-center">
          <img className="workspace-brand-icon size-9" src="/favicon.ico?v=original" alt="" width={36} height={36} />
          <p className="text-sm font-medium text-muted-foreground">{workspaceTitle}</p>
          <h1 id="sign-in-title" className="text-2xl font-semibold tracking-tight">Sign in</h1>
        </header>
        <form onSubmit={submit} className="space-y-4" aria-busy={pending}>
          <div className="space-y-1.5">
            <Label htmlFor="username">Username</Label>
            <Input id="username" name="username" autoComplete="username" value={username}
              onChange={event => setUsername(event.target.value)} required disabled={pending} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password">Password</Label>
            <div className="relative">
              <Input id="password" name="password" autoComplete="current-password" type={visible ? "text" : "password"}
                value={password} onChange={event => setPassword(event.target.value)} required disabled={pending} className="pr-11" />
              <Button type="button" size="icon" variant="ghost" className="absolute inset-y-0 right-0"
                aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(value => !value)}>
                {visible ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
              </Button>
            </div>
          </div>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <Button type="submit" disabled={pending} className="w-full">
            {pending && <Loader2 className="motion-safe:animate-spin" aria-hidden />}
            {pending ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      </section>
    </main>
  );
}
