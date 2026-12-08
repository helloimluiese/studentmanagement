import React, { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { PageSkeleton, PageState } from "@/components/ui/workspace-page";

export function AdminThemeSettings() {
  const { toast } = useToast();
  
  // Fetch settings from API
  const { data: settings, isLoading, isError, refetch } = useQuery<Record<string, string>>({
    queryKey: ["/api/settings"],
  });

  const [theme, setTheme] = useState("anek");

  useEffect(() => {
    if (settings && settings["login_theme"]) {
      setTheme(settings["login_theme"]);
    }
  }, [settings]);

  const updateThemeMutation = useMutation({
    mutationFn: async (newTheme: string) => {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ login_theme: newTheme }),
      });
      if (!res.ok) {
        throw new Error("Failed to save theme");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/settings"] });
      toast({ title: "Theme Saved", description: "The login page theme has been updated." });
    },
    onError: () => {
      toast({ title: "Error", description: "Could not save the theme.", variant: "destructive" });
    }
  });

  const handleSave = () => {
    updateThemeMutation.mutate(theme);
  };

  if (isLoading) return <PageSkeleton label="Loading sign-in appearance" />;
  if (isError) return <PageState title="Could not load sign-in styles" onRetry={() => void refetch()} />;

  return (
    <Card className="w-full">
      <CardHeader className="border-b">
        <CardTitle className="text-base">Sign-in appearance</CardTitle>
        <CardDescription>
          Applies to the sign-in page for everyone.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-6">
        <RadioGroup value={theme} onValueChange={setTheme} className="space-y-6">
          
          <div className="flex items-start space-x-3 border p-4 rounded-lg cursor-pointer hover:bg-muted/50 transition-colors" onClick={() => setTheme("anek")}>
            <div className="mt-1 flex shrink-0 items-center justify-center">
              <RadioGroupItem value="anek" id="theme-anek" checked={theme === "anek"} className="shrink-0" />
            </div>
            <div>
              <Label htmlFor="theme-anek" className="font-semibold text-base cursor-pointer">Institutional</Label>
              <p className="text-sm text-muted-foreground mt-1">
                Uses the standard workspace backdrop.
              </p>
            </div>
          </div>

          <div className="flex items-start space-x-3 border p-4 rounded-lg cursor-pointer hover:bg-muted/50 transition-colors" onClick={() => setTheme("antigravity")}>
            <div className="mt-1 flex shrink-0 items-center justify-center">
              <RadioGroupItem value="antigravity" id="theme-antigravity" checked={theme === "antigravity"} className="shrink-0" />
            </div>
            <div>
              <Label htmlFor="theme-antigravity" className="font-semibold text-base cursor-pointer">Slate</Label>
              <p className="text-sm text-muted-foreground mt-1">
                Adds a slate tint to the backdrop.
              </p>
            </div>
          </div>

          <div className="flex items-start space-x-3 border p-4 rounded-lg cursor-pointer hover:bg-muted/50 transition-colors" onClick={() => setTheme("mapping_network")}>
            <div className="mt-1 flex shrink-0 items-center justify-center">
              <RadioGroupItem value="mapping_network" id="theme-mapping" checked={theme === "mapping_network"} className="shrink-0" />
            </div>
            <div>
              <Label htmlFor="theme-mapping" className="font-semibold text-base cursor-pointer flex items-center gap-2">
                Map focus
              </Label>
              <p className="text-sm text-muted-foreground mt-1">
                Shifts the backdrop toward the water.
              </p>
            </div>
          </div>
          
        </RadioGroup>

        <div className="mt-8 flex justify-end">
          <Button 
            onClick={handleSave} 
            disabled={updateThemeMutation.isPending || (settings?.login_theme === theme) || (!settings?.login_theme && theme === 'anek')}
          >
            {updateThemeMutation.isPending ? "Saving..." : "Save Theme"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
