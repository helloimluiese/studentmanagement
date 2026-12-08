import { Link } from "wouter";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="workspace-public flex h-full items-center justify-center p-4">
      <section className="w-full max-w-sm space-y-3 rounded-xl border bg-card p-6">
        <h1 className="text-xl font-semibold">Page not found</h1>
        <Button asChild><Link href="/">Back to workspace</Link></Button>
      </section>
    </main>
  );
}
