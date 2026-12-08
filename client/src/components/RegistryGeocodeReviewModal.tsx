import { useState, useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/hooks/use-toast";
import { Loader2, CheckCircle2, XCircle, MapPin, AlertCircle, Trash2, Edit2, RefreshCw, X, AlertTriangle } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { requestGeocodeSchoolOrThrow } from "@/lib/geocodeSchoolApi";
import { refreshRegistryMapping } from "@/lib/gisRegistry";
import { hasCoordinates } from "@shared/schoolRegistry";
import type { SchoolRegistry as School } from "@shared/schema";
import { inferSchoolType } from "@/lib/utils";
import { detectLocationMismatch } from "@shared/locationIntelligence";

interface RegistryGeocodeReviewModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schoolsToProcess: School[];
  onComplete: () => void;
  studentOriginsMap?: Map<number, string>;
  onEditSchool?: (school: School) => void;
}

interface GeocodeResult {
  schoolId: number;
  name: string;
  searchQuery: string;
  source?: string;
  status: "pending" | "processing" | "success" | "failed";
  foundAddress?: string;
  lat?: number;
  lng?: number;
  municipality?: string;
  province?: string;
  errorReason?: string;
  isDiscarded?: boolean;
  isEditingQuery?: boolean;
  editQueryDraft?: string;
  duplicateOf?: string;
  schoolType?: string;
  /** Location mismatch detection */
  mismatchStatus?: "ok" | "name-mismatch" | "multi-campus" | "retried" | "manually-edited";
  mismatchMessage?: string;
}

function findDuplicate(lat: number, lng: number, currentId: number, allSchools: School[]): string | undefined {
  for (const s of allSchools) {
    if (s.id !== currentId && s.latitude && s.longitude) {
      const dLat = s.latitude - lat;
      const dLng = s.longitude - lng;
      const dist = Math.sqrt(dLat * dLat + dLng * dLng);
      if (dist < 0.0005) { // Roughly 50 meters
        return s.schoolName;
      }
    }
  }
  return undefined;
}

async function geocodeSingle(searchQuery: string, school: School) {
  const [name, municipality, province] = searchQuery === school.schoolName
    ? [school.schoolName] : searchQuery.split(",").map(part => part.trim());
  const result = await requestGeocodeSchoolOrThrow({
    schoolName: name, municipality: municipality || school.municipality, province: province || school.province,
    registryId: searchQuery === school.schoolName ? school.id : undefined,
  });
  if (result.schoolId && result.schoolId !== school.id) {
    throw new Error("This pin belongs to a different school in the directory.");
  }
  return {
    lat: result.latitude, lng: result.longitude, foundAddress: result.displayName,
    municipality: result.municipality || school.municipality || "",
    province: result.province || school.province || "",
    source: result.source,
  };
}

export function RegistryGeocodeReviewModal({
  open,
  onOpenChange,
  schoolsToProcess,
  onComplete,
  studentOriginsMap,
  onEditSchool
}: RegistryGeocodeReviewModalProps) {
  const { toast } = useToast();
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const { data: allSchools = [] } = useQuery<School[]>({ queryKey: ["/api/schoolRegistry"] });

  const hasStartedRef = useRef(false);

  useEffect(() => {
    if (open && schoolsToProcess.length > 0 && !hasStartedRef.current) {
      hasStartedRef.current = true;
      startBatchGeocode();
    }
    if (!open) {
      hasStartedRef.current = false;
      setResults([]);
    }
  }, [open, schoolsToProcess]);

  // Keep results in sync with any manual edits done via SchoolFormDialog
  useEffect(() => {
    if (results.length === 0 || allSchools.length === 0) return;

    setResults(currentResults => {
      let hasChanges = false;
      const newResults = currentResults.map(r => {
        const dbSchool = allSchools.find(s => s.id === r.schoolId);
        if (dbSchool && hasCoordinates(dbSchool)) {
          // If the DB already has manual coordinates, but our result doesn't reflect this
          if (r.mismatchStatus !== "manually-edited") {
            hasChanges = true;
            return {
              ...r,
              status: "success",
              lat: dbSchool.latitude,
              lng: dbSchool.longitude,
              municipality: dbSchool.municipality || r.municipality,
              province: dbSchool.province || r.province,
              foundAddress: dbSchool.address || "Manually set via map",
              isDiscarded: true, // Auto-discard so we don't overwrite the manual edit on batch save
              mismatchStatus: "manually-edited",
              mismatchMessage: "Manually corrected. Skipped for batch save.",
            } as GeocodeResult;
          }
        }
        return r;
      });
      return hasChanges ? newResults : currentResults;
    });
  }, [allSchools]);

  const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const startBatchGeocode = async () => {
    setIsProcessing(true);
    const initial: GeocodeResult[] = schoolsToProcess.map((s) => ({
      schoolId: s.id,
      name: s.schoolName,
      searchQuery: s.schoolName,
      status: "pending",
      schoolType: inferSchoolType(s.schoolName) || s.schoolType || "Unknown",
    }));
    setResults([...initial]);

    for (let i = 0; i < schoolsToProcess.length; i++) {
      setResults((cur) => {
        const next = [...cur];
        next[i] = { ...next[i], status: "processing" };
        return next;
      });
      try {
        const geo = await geocodeSingle(initial[i].searchQuery, schoolsToProcess[i]);
        const dupName = findDuplicate(geo.lat, geo.lng, initial[i].schoolId, allSchools);
        
        // ── Location Mismatch Detection ──────────────────────────────────
        const studentHint = studentOriginsMap?.get(initial[i].schoolId);
        const mismatch = detectLocationMismatch(
          initial[i].name,
          geo.province || "",
          geo.municipality || "",
          studentHint,
        );
        
        let mismatchStatus: GeocodeResult["mismatchStatus"] = "ok";
        let mismatchMessage: string | undefined;
        
        if (mismatch.hasMismatch) {
          mismatchStatus = "name-mismatch";
          mismatchMessage = mismatch.message;
        } else if (mismatch.isAmbiguous) {
          mismatchStatus = "multi-campus";
          mismatchMessage = mismatch.message;
        }
        
        setResults((cur) => {
          const next = [...cur];
          next[i] = { 
            ...next[i], 
            status: "success", 
            ...geo,
            duplicateOf: dupName,
            mismatchStatus,
            mismatchMessage, 
          };
          return next;
        });
      } catch (err: any) {
        setResults((cur) => {
          const next = [...cur];
          next[i] = { ...next[i], status: "failed", errorReason: err.message || "Failed to find coordinates" };
          return next;
        });
      }
      if (i + 1 < schoolsToProcess.length) await delay(400);
    }
    setIsProcessing(false);
  };

  // Re-geocode a single row using its current searchQuery
  const retryRow = async (index: number, newQuery?: string) => {
    setResults((cur) => {
      const next = [...cur];
      next[index] = { ...next[index], status: "processing", errorReason: undefined };
      return next;
    });
    try {
      const query = newQuery ?? results[index].searchQuery;
      const originalSchool = schoolsToProcess.find(school => school.id === results[index].schoolId);
      if (!originalSchool) throw new Error("School record no longer exists.");
      const geo = await geocodeSingle(query, originalSchool);
      const dupName = findDuplicate(geo.lat, geo.lng, results[index].schoolId, allSchools);
      setResults((cur) => {
        const next = [...cur];
        next[index] = { 
          ...next[index], 
          status: "success", 
          ...geo,
          searchQuery: query,
          duplicateOf: dupName 
        };
        return next;
      });
    } catch (err: any) {
      setResults((cur) => {
        const next = [...cur];
        next[index] = { ...next[index], status: "failed", errorReason: err.message || "Failed" };
        return next;
      });
    }
  };

  const startEditQuery = (index: number) => {
    setResults((cur) => {
      const next = [...cur];
      next[index] = { ...next[index], isEditingQuery: true, editQueryDraft: next[index].searchQuery };
      return next;
    });
  };

  const cancelEditQuery = (index: number) => {
    setResults((cur) => {
      const next = [...cur];
      next[index] = { ...next[index], isEditingQuery: false, editQueryDraft: undefined };
      return next;
    });
  };

  const confirmEditAndRetry = async (index: number) => {
    const draft = results[index].editQueryDraft?.trim();
    if (!draft) return;
    setResults((cur) => {
      const next = [...cur];
      next[index] = { ...next[index], searchQuery: draft, isEditingQuery: false, editQueryDraft: undefined };
      return next;
    });
    await retryRow(index, draft);
  };

  const toggleDiscard = (index: number) => {
    setResults((cur) => {
      const next = [...cur];
      next[index] = { ...next[index], isDiscarded: !next[index].isDiscarded };
      return next;
    });
  };

  const handleSave = async () => {
    const toSave = results.filter(r => r.status === "success" && !r.isDiscarded && hasCoordinates({ latitude: r.lat, longitude: r.lng }));
    if (toSave.length === 0) {
      toast({ title: "Nothing to save", description: "No successfully geocoded schools selected." });
      return;
    }
    setIsSaving(true);
    try {
      const updates = await Promise.allSettled(
        toSave.map((r) => {
          let schoolType = r.schoolType;
          if (!schoolType || schoolType === "Unknown") {
            const original = schoolsToProcess.find((s) => s.id === r.schoolId);
            schoolType = original?.schoolType || undefined;
            if (!schoolType || schoolType === "Unknown") {
              schoolType = inferSchoolType(r.name) || "Unknown";
            }
          }

          return apiRequest("PUT", `/api/schoolRegistry/${r.schoolId}`, {
            latitude: r.lat,
            longitude: r.lng,
            source: r.source,
            schoolType: schoolType !== "Unknown" ? schoolType : undefined,
          });
        })
      );
      const savedIds = new Set(toSave.filter((_, index) => updates[index].status === "fulfilled").map(row => row.schoolId));
      const savedCount = savedIds.size;
      toast({ title: "Batch pin updates", description: savedCount + " of " + toSave.length + " pins saved.",
        variant: savedCount < toSave.length ? "destructive" : "default" });
      if (savedCount) await refreshRegistryMapping(queryClient, "school");

      // Clear the selected IDs on parent
      if (onComplete) {
        onComplete();
      }

      // Filter out successfully saved items from local results state
      setResults((prev) => {
        const remaining = prev.filter((r) => !savedIds.has(r.schoolId));
        // If everything is geocoded and saved, close the modal automatically
        if (remaining.length === 0) {
          onOpenChange(false);
        }
        return remaining;
      });
    } catch (err: any) {
      toast({ title: "Save Failed", description: err.message || "An error occurred.", variant: "destructive" });
    } finally {
      setIsSaving(false);
    }
  };

  const processedCount = results.filter((r) => r.status !== "pending" && r.status !== "processing").length;
  const successCount = results.filter((r) => r.status === "success").length;
  const toSaveCount = results.filter((r) => r.status === "success" && !r.isDiscarded).length;

  return (
    <Dialog open={open} onOpenChange={(val) => { if (isProcessing || isSaving) return; onOpenChange(val); }}>
      <DialogContent className="max-w-5xl max-h-[90vh] flex flex-col p-0 overflow-hidden">
        <DialogHeader className="px-6 py-4 border-b border-slate-100 bg-slate-50/50 shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <MapPin className="h-5 w-5 text-indigo-500" />
            Bulk Geocode Review
            {isProcessing && (
              <Badge variant="outline" className="ml-2 bg-indigo-50 text-indigo-700 border-indigo-200">
                {processedCount} / {schoolsToProcess.length} checked
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription>
            {isProcessing
              ? "Fetching coordinates… Click ✏️ on any row to edit the search query if a result looks wrong."
              : `Found ${successCount} of ${schoolsToProcess.length}. Edit queries and re-geocode as needed, then Save.`}
          </DialogDescription>
          {isProcessing && (
            <Progress aria-label="School locations checked" value={100 * processedCount / schoolsToProcess.length} className="h-2" />
          )}
        </DialogHeader>

        <div className="flex-1 overflow-y-auto bg-white relative">
            <div className="min-w-full divide-y divide-slate-100">
              {/* Header */}
              <div className="grid grid-cols-12 gap-3 px-4 py-2.5 bg-slate-50/80 text-[10px] font-semibold uppercase tracking-wide text-slate-500 sticky top-0 z-10 shadow-sm">
                <div className="col-span-2">School Name</div>
                <div className="col-span-2">Type</div>
                <div className="col-span-3">Search Query (editable)</div>
                <div className="col-span-3">Resolved Address / Municipality</div>
                <div className="col-span-2 text-right">Actions</div>
              </div>

              {results.map((result, index) => (
                <div
                  key={index}
                  className={`grid grid-cols-12 gap-3 px-4 py-3 text-sm transition-colors ${result.isDiscarded ? "bg-slate-50/50 opacity-50" : "hover:bg-slate-50/80"
                    }`}
                >
                  {/* School name + status */}
                  <div className="col-span-2 flex items-start gap-2 min-w-0">
                    <div className="mt-0.5 shrink-0">
                      {result.status === "pending" && <div className="h-4 w-4 rounded-full border-2 border-slate-200" />}
                      {result.status === "processing" && <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />}
                      {result.status === "success" && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
                      {result.status === "failed" && <XCircle className="h-4 w-4 text-rose-500" />}
                    </div>
                    <div className="min-w-0">
                      <p className={`text-xs font-semibold truncate ${result.isDiscarded ? "line-through text-slate-400" : "text-slate-900"}`}>
                        {result.name}
                      </p>
                      {studentOriginsMap?.has(result.schoolId) && (
                        <p className="text-[9px] text-primary/80 truncate mt-0.5" title={`Mostly from ${studentOriginsMap.get(result.schoolId)}`}>
                          From: {studentOriginsMap.get(result.schoolId)}
                        </p>
                      )}
                      {result.status === "failed" && (
                        <p className="text-[10px] text-rose-600 mt-0.5 flex items-center gap-0.5 truncate">
                          <AlertCircle className="h-2.5 w-2.5 shrink-0" />
                          {result.errorReason}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Institution Type Dropdown */}
                  <div className="col-span-2 flex items-center min-w-0">
                    <Select
                      value={result.schoolType || "Unknown"}
                      onValueChange={(val) => {
                        setResults((cur) => {
                          const next = [...cur];
                          next[index] = { ...next[index], schoolType: val };
                          return next;
                        });
                      }}
                      disabled={result.isDiscarded}
                    >
                      <SelectTrigger className="h-7 text-[10px] w-full px-2">
                        <SelectValue placeholder="Type" />
                      </SelectTrigger>
                      <SelectContent className="z-[9999] max-h-[300px]">
                        {["Unknown", "Elementary", "High School", "Senior High School", "College", "University", "Vocational", "Special Education"].map(t => (
                          <SelectItem key={t} value={t} className="text-xs">{t}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Search query — editable */}
                  <div className="col-span-3 flex items-center gap-1.5 min-w-0">
                    {result.isEditingQuery ? (
                      <div className="flex w-full items-center gap-1">
                        <Input
                          autoFocus
                          className="h-7 text-xs flex-1"
                          value={result.editQueryDraft ?? ""}
                          onChange={(e) =>
                            setResults((cur) => {
                              const next = [...cur];
                              next[index] = { ...next[index], editQueryDraft: e.target.value };
                              return next;
                            })
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void confirmEditAndRetry(index);
                            if (e.key === "Escape") cancelEditQuery(index);
                          }}
                          placeholder="School name, municipality, province"
                        />
                        <Button size="icon" className="h-7 w-7 shrink-0 bg-indigo-600 hover:bg-indigo-700" onClick={() => void confirmEditAndRetry(index)}>
                          <RefreshCw className="h-3 w-3 text-white" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={() => cancelEditQuery(index)}>
                          <X className="h-3 w-3" />
                        </Button>
                      </div>
                    ) : (
                      <div className="flex w-full items-center gap-1.5">
                        <span className="text-[11px] text-slate-500 flex-1 truncate font-mono">{result.searchQuery}</span>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 shrink-0 text-slate-400 hover:text-indigo-600"
                          onClick={() => startEditQuery(index)}
                          title="Edit search query and re-geocode"
                        >
                          <Edit2 className="h-3 w-3" />
                        </Button>
                        {(result.status === "failed" || result.status === "success") && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 shrink-0 text-slate-400 hover:text-emerald-600"
                            onClick={() => void retryRow(index)}
                            title="Re-geocode with same query"
                          >
                            <RefreshCw className="h-3 w-3" />
                          </Button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Resolved address */}
                  <div className="col-span-3 flex flex-col justify-center">
                    {result.status === "success" ? (
                      <>
                        <p className="text-[10px] text-slate-600 line-clamp-2 leading-relaxed">{result.foundAddress}</p>
                        <p className="text-[10px] text-indigo-600 font-medium mt-0.5">
                          {result.municipality || "—"}{result.province ? `, ${result.province}` : ""}
                        </p>
                        <p className="font-mono text-[9px] text-slate-400 mt-0.5">
                          {result.lat?.toFixed(5)}, {result.lng?.toFixed(5)}
                        </p>
                        {result.duplicateOf && (
                          <Badge variant="outline" className="mt-1 max-w-fit border-amber-200 bg-amber-50 text-[9px] text-amber-700">
                            Possible duplicate of: {result.duplicateOf}
                          </Badge>
                        )}
                        {/* Location mismatch badges */}
                        {result.mismatchStatus === "name-mismatch" && (
                          <Badge variant="outline" className="mt-1 max-w-fit border-rose-200 bg-rose-50 text-[9px] text-rose-700 flex items-center gap-0.5">
                            <AlertTriangle className="h-2.5 w-2.5" />
                            Name mismatch
                          </Badge>
                        )}
                        {result.mismatchStatus === "multi-campus" && (
                          <Badge variant="outline" className="mt-1 max-w-fit border-blue-200 bg-blue-50 text-[9px] text-blue-700">
                            Multi-campus — verify branch
                          </Badge>
                        )}
                        {result.mismatchStatus === "retried" && (
                          <Badge variant="outline" className="mt-1 max-w-fit border-emerald-200 bg-emerald-50 text-[9px] text-emerald-700">
                            ✓ Auto-located via student demographics
                          </Badge>
                        )}
                        {result.mismatchStatus === "manually-edited" && (
                          <Badge variant="outline" className="mt-1 max-w-fit border-purple-200 bg-purple-50 text-[9px] text-purple-700">
                            ✏️ Manually edited
                          </Badge>
                        )}
                        {result.mismatchMessage && result.mismatchStatus !== "ok" && (
                          <p className="text-[9px] text-slate-500 mt-0.5 line-clamp-2" title={result.mismatchMessage}>
                            {result.mismatchMessage}
                          </p>
                        )}
                      </>
                    ) : (
                      <span className="text-slate-400 text-xs">-</span>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="col-span-2 flex justify-end items-center gap-1">
                    {onEditSchool && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50"
                        onClick={() => {
                          const originalSchool = schoolsToProcess.find(s => s.id === result.schoolId);
                          if (originalSchool) onEditSchool(originalSchool);
                        }}
                        title="Edit School Details"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {result.status === "success" && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className={`h-7 w-7 ${result.isDiscarded ? "text-emerald-600 hover:bg-emerald-50" : "text-rose-500 hover:bg-rose-50"}`}
                        onClick={() => toggleDiscard(index)}
                        title={result.isDiscarded ? "Include in save" : "Discard this result"}
                      >
                        {result.isDiscarded ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
        </div>

        <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between shrink-0">
          <div className="text-sm text-slate-500">
            {!isProcessing && (
              <span>
                {successCount} found · {toSaveCount} selected to save
                {results.filter((r) => r.status === "failed").length > 0 && (
                  <span className="ml-2 text-rose-500">
                    · {results.filter((r) => r.status === "failed").length} failed (edit query to retry)
                  </span>
                )}
              </span>
            )}
          </div>
          <div className="flex gap-3">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isProcessing || isSaving}>
              Cancel
            </Button>
            <Button
              onClick={handleSave}
              disabled={isProcessing || isSaving || toSaveCount === 0}
              className="min-w-[130px] bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              {isSaving ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving…</> : `Save ${toSaveCount} Schools`}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
