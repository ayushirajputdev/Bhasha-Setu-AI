"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Download,
  FileUp,
  HardDrive,
  Loader2,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  ApiClientError,
  fetchChapterAudioBlob,
  fetchPresets,
  ingestChapterPdf,
} from "@/lib/api";
import {
  formatBytes,
  removeCachedChapter,
  saveCachedChapter,
  type CachedChapterRecord,
} from "@/lib/offlineStore";
import {
  OFFLINE_BUDGET_BYTES,
  type ChapterBundle,
  type ReadingLevel,
  type SubjectType,
} from "@/types/contract";

const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MiB

const READING_LEVEL_OPTIONS: ReadonlyArray<{
  value: ReadingLevel;
  label: string;
}> = [
  { value: "beginner", label: "Beginner" },
  { value: "intermediate", label: "Intermediate" },
  { value: "exam_ready", label: "Exam Ready" },
];

const SUBJECT_OPTIONS: ReadonlyArray<{ value: SubjectType; label: string }> = [
  { value: "Physics", label: "Physics" },
  { value: "CS", label: "Computer Science (CS)" },
];

export interface PresetAndIngestPanelProps {
  /** Currently selected chapter ID rendered in the Study Reader. */
  activeChapterId: string | null;
  /** Currently cached chapters loaded from IndexedDB. */
  cachedChapters: CachedChapterRecord[];
  /** Browser online connectivity state. */
  isOnline: boolean;
  /** Remaining HTTP 429 cooldown seconds (0 when ready). */
  cooldownRemaining: number;
  /** User's preferred Zero-PII reading level (used as default for uploads). */
  defaultReadingLevel: ReadingLevel;
  /** Select a chapter bundle to open in the Study Reader. */
  onSelectChapter: (bundle: ChapterBundle) => void;
  /** Reload IndexedDB cached chapter list after save or delete. */
  onCachedChaptersChange: () => Promise<void>;
  /** Surface API errors up to the ConnectionBanner. */
  onApiError: (error: ApiClientError | null) => void;
  /** Triggered whenever the parent wants to show the freshly downloaded/ingested chapter. */
  onPresetListLoaded?: (bundles: ChapterBundle[]) => void;
  /** Optional chapterId currently being saved offline from outside this panel. */
  externalSavingId?: string | null;
  /** Optional controlled tab state ("library" | "upload"). */
  activeTab?: "library" | "upload";
  /** Callback fired when switching between "library" and "upload" tabs. */
  onTabChange?: (tab: "library" | "upload") => void;
}

function formatDuration(durationSec: number): string {
  const safe = Math.max(0, Math.round(durationSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function formatLevelLabel(level: ReadingLevel): string {
  switch (level) {
    case "beginner":
      return "Beginner";
    case "intermediate":
      return "Intermediate";
    case "exam_ready":
      return "Exam Ready";
  }
}

export function PresetAndIngestPanel({
  activeChapterId,
  cachedChapters,
  isOnline,
  cooldownRemaining,
  defaultReadingLevel,
  onSelectChapter,
  onCachedChaptersChange,
  onApiError,
  onPresetListLoaded,
  externalSavingId = null,
  activeTab,
  onTabChange,
}: PresetAndIngestPanelProps) {
  const [internalTab, setInternalTab] = useState<"library" | "upload">(
    "library"
  );
  const panelTab = activeTab ?? internalTab;
  const setPanelTab = (next: "library" | "upload") => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  const [levelFilter, setLevelFilter] = useState<ReadingLevel | "all">("all");
  const [presets, setPresets] = useState<ChapterBundle[]>([]);
  const [isLoadingPresets, setIsLoadingPresets] = useState(false);
  const [presetLoadNotice, setPresetLoadNotice] = useState<string | null>(null);
  const [savingChapterId, setSavingChapterId] = useState<string | null>(null);
  const [removingChapterId, setRemovingChapterId] = useState<string | null>(
    null
  );

  // PDF ingestion form state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [subject, setSubject] = useState<SubjectType>("Physics");
  const [uploadLevelOverride, setUploadLevelOverride] =
    useState<ReadingLevel | null>(null);
  const uploadLevel = uploadLevelOverride ?? defaultReadingLevel;
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [isIngesting, setIsIngesting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const cachedMap = useMemo(() => {
    const map = new Map<string, CachedChapterRecord>();
    for (const record of cachedChapters) {
      map.set(record.bundle.chapterId, record);
    }
    return map;
  }, [cachedChapters]);

  const loadPresets = useCallback(
    async (filter: ReadingLevel | "all", signal?: AbortSignal) => {
      if (!isOnline) {
        setPresetLoadNotice("Showing offline saved chapters only.");
        return;
      }

      setIsLoadingPresets(true);
      setPresetLoadNotice(null);

      try {
        const list = await fetchPresets(
          filter === "all" ? undefined : filter,
          { signal }
        );
        if (signal?.aborted) return;
        setPresets(list);
        onPresetListLoaded?.(list);
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof ApiClientError) {
          onApiError(err);
        }
        setPresetLoadNotice(
          "Could not refresh live presets. Showing chapters saved on this device."
        );
      } finally {
        if (!signal?.aborted) {
          setIsLoadingPresets(false);
        }
      }
    },
    [isOnline, onApiError, onPresetListLoaded]
  );

  useEffect(() => {
    if (!isOnline) {
      return;
    }

    const controller = new AbortController();
    void fetchPresets(levelFilter === "all" ? undefined : levelFilter, {
      signal: controller.signal,
    })
      .then((list) => {
        if (controller.signal.aborted) return;
        setPresets(list);
        setPresetLoadNotice(null);
        onPresetListLoaded?.(list);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiClientError) {
          onApiError(err);
        }
        setPresetLoadNotice(
          "Could not refresh live presets. Showing chapters saved on this device."
        );
      });

    return () => controller.abort();
  }, [isOnline, levelFilter, onApiError, onPresetListLoaded]);

  // Combine online presets with any custom/cached chapters not in the remote list.
  const displayedBundles = useMemo(() => {
    const byId = new Map<string, ChapterBundle>();

    for (const cached of cachedChapters) {
      if (
        levelFilter === "all" ||
        cached.bundle.readingLevel === levelFilter
      ) {
        byId.set(cached.bundle.chapterId, cached.bundle);
      }
    }

    for (const preset of presets) {
      if (!byId.has(preset.chapterId)) {
        byId.set(preset.chapterId, preset);
      }
    }

    const merged = Array.from(byId.values());
    merged.sort((a, b) => {
      const aCached = cachedMap.has(a.chapterId) ? 0 : 1;
      const bCached = cachedMap.has(b.chapterId) ? 0 : 1;
      if (aCached !== bCached) return aCached - bCached;
      if (a.subject !== b.subject) return a.subject.localeCompare(b.subject);
      const titleCmp = a.title
        .toLowerCase()
        .localeCompare(b.title.toLowerCase());
      if (titleCmp !== 0) return titleCmp;
      return a.readingLevel.localeCompare(b.readingLevel);
    });
    return merged;
  }, [cachedChapters, cachedMap, levelFilter, presets]);

  const totalCachedBytes = useMemo(() => {
    return cachedChapters.reduce(
      (sum, record) => sum + record.usage.totalBytes,
      0
    );
  }, [cachedChapters]);

  const handleSaveOffline = async (bundle: ChapterBundle) => {
    if (!isOnline) {
      setPresetLoadNotice("Reconnect to download audio for offline saving.");
      return;
    }

    setSavingChapterId(bundle.chapterId);
    setPresetLoadNotice(null);
    onApiError(null);

    try {
      const audioBlob = await fetchChapterAudioBlob(bundle.chapterId);
      await saveCachedChapter(bundle, audioBlob);
      await onCachedChaptersChange();
    } catch (err) {
      if (err instanceof ApiClientError) {
        onApiError(err);
      } else {
        setPresetLoadNotice("Failed to save chapter offline. Please try again.");
      }
    } finally {
      setSavingChapterId(null);
    }
  };

  const handleRemoveOffline = async (chapterId: string) => {
    setRemovingChapterId(chapterId);
    try {
      await removeCachedChapter(chapterId);
      await onCachedChaptersChange();
    } finally {
      setRemovingChapterId(null);
    }
  };

  const handleFileChange = (file: File | null) => {
    setUploadError(null);
    setUploadStatus(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const isPdf =
      file.type === "application/pdf" ||
      file.name.toLowerCase().endsWith(".pdf");
    if (!isPdf) {
      setSelectedFile(null);
      setUploadError("Please choose a valid .pdf textbook chapter file.");
      return;
    }
    if (file.size === 0) {
      setSelectedFile(null);
      setUploadError("Selected PDF file is empty.");
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setSelectedFile(null);
      setUploadError(
        `File is ${formatBytes(file.size)}, exceeding the 10.00 MB limit. Please upload a smaller chapter excerpt.`
      );
      return;
    }
    setSelectedFile(file);
  };

  const handleIngestSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setUploadError(null);
    setUploadStatus(null);

    if (!isOnline) {
      setUploadError("PDF ingestion requires an active internet connection.");
      return;
    }
    if (cooldownRemaining > 0) {
      setUploadError(
        `Rate limit cooldown active. Please retry in ${cooldownRemaining}s.`
      );
      return;
    }
    if (!selectedFile) {
      setUploadError("Please select a PDF file (max 10 MB) first.");
      return;
    }
    if (selectedFile.size > MAX_PDF_BYTES) {
      setUploadError("PDF exceeds the 10 MB upload limit.");
      return;
    }

    setIsIngesting(true);
    setUploadStatus("Generating bilingual bundle from PDF...");
    onApiError(null);

    try {
      const bundle = await ingestChapterPdf({
        pdf: selectedFile,
        subject,
        readingLevel: uploadLevel,
      });

      setUploadStatus("Downloading offline Opus audio...");
      try {
        const audioBlob = await fetchChapterAudioBlob(bundle.chapterId);
        await saveCachedChapter(bundle, audioBlob);
        setUploadStatus(
          `Saved "${bundle.title}" with audio offline (${formatBytes(bundle.totalBundleBytes)}).`
        );
      } catch {
        // Still persist JSON bundle if audio download encounters a transient issue.
        await saveCachedChapter(bundle);
        setUploadStatus(
          `Saved "${bundle.title}" offline (audio could not be cached yet).`
        );
      }

      await onCachedChaptersChange();
      onSelectChapter(bundle);
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setPanelTab("library");
    } catch (err) {
      setUploadStatus(null);
      if (err instanceof ApiClientError) {
        onApiError(err);
        setUploadError(err.message);
      } else {
        setUploadError(
          "Could not process this PDF right now. Please try again."
        );
      }
    } finally {
      setIsIngesting(false);
    }
  };

  return (
    <aside
      aria-label="Chapter Library and PDF Ingestion"
      className="flex flex-col rounded-xl border border-border bg-surface shadow-xs"
    >
      {/* Top tab bar */}
      <div className="flex border-b border-border p-1.5">
        <button
          type="button"
          id="panel-tab-library"
          onClick={() => setPanelTab("library")}
          aria-pressed={panelTab === "library"}
          className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
            panelTab === "library"
              ? "bg-surface-muted text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          Chapters ({displayedBundles.length})
        </button>
        <button
          type="button"
          id="panel-tab-upload"
          onClick={() => setPanelTab("upload")}
          aria-pressed={panelTab === "upload"}
          className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
            panelTab === "upload"
              ? "bg-surface-muted text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
          Upload PDF
        </button>
      </div>

      {panelTab === "library" ? (
        <div className="flex flex-col gap-3 p-3.5">
          {/* Level filter + refresh */}
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="preset-level-filter" className="sr-only">
              Filter chapters by reading level
            </label>
            <select
              id="preset-level-filter"
              value={levelFilter}
              onChange={(e) =>
                setLevelFilter(e.target.value as ReadingLevel | "all")
              }
              className="flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground focus:border-accent focus:outline-none"
            >
              <option value="all">All reading levels</option>
              {READING_LEVEL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void loadPresets(levelFilter)}
              disabled={isLoadingPresets || !isOnline}
              aria-label="Refresh chapter presets"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoadingPresets ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
            </button>
          </div>

          {/* Device offline summary */}
          <div className="flex items-center justify-between rounded-lg bg-surface-muted px-3 py-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <HardDrive className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              Saved offline: {cachedChapters.length}
            </span>
            <span className="font-mono text-foreground">
              {formatBytes(totalCachedBytes)}
            </span>
          </div>

          {presetLoadNotice && (
            <p className="rounded-lg border border-border bg-surface-muted/60 px-3 py-2 text-xs leading-[1.6] text-muted-foreground">
              {presetLoadNotice}
            </p>
          )}

          {/* Bundle list */}
          <div className="flex flex-col gap-2.5">
            {isLoadingPresets && displayedBundles.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin text-accent" />
                Loading verified presets...
              </div>
            ) : displayedBundles.length === 0 ? (
              <p className="py-8 text-center text-sm leading-[1.65] text-muted-foreground">
                No chapters found for this filter. Try switching reading level
                or uploading a PDF.
              </p>
            ) : (
              displayedBundles.map((bundle) => {
                const cached = cachedMap.get(bundle.chapterId);
                const isActive = activeChapterId === bundle.chapterId;
                const isSaving =
                  savingChapterId === bundle.chapterId ||
                  externalSavingId === bundle.chapterId;
                const isRemoving = removingChapterId === bundle.chapterId;
                const displayBytes =
                  cached?.hasAudio
                    ? cached.usage.totalBytes
                    : bundle.totalBundleBytes;
                const budgetPct = Math.min(
                  100,
                  Math.round((displayBytes / OFFLINE_BUDGET_BYTES) * 1000) / 10
                );

                return (
                  <article
                    key={bundle.chapterId}
                    className={`rounded-lg border p-3 transition-colors ${
                      isActive
                        ? "border-accent bg-accent-soft/45"
                        : "border-border bg-background hover:border-muted-foreground/40"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectChapter(bundle)}
                      className="w-full text-left"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold leading-[1.45] text-foreground">
                          {bundle.title}
                        </h3>
                        {cached && (
                          <span
                            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 font-mono text-[10px] font-medium text-accent"
                            title={
                              cached.hasAudio
                                ? "JSON bundle and Opus audio saved offline"
                                : "JSON bundle saved offline (audio pending)"
                            }
                          >
                            <CheckCircle2
                              className="h-3 w-3"
                              aria-hidden="true"
                            />
                            Offline
                          </span>
                        )}
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono font-medium text-foreground">
                          {bundle.subject}
                        </span>
                        <span className="rounded bg-surface-muted px-1.5 py-0.5">
                          {formatLevelLabel(bundle.readingLevel)}
                        </span>
                        <span className="font-mono">
                          {formatDuration(bundle.audioMeta.durationSec)} audio
                        </span>
                      </div>
                    </button>

                    {/* Offline budget bar */}
                    <div className="mt-2.5 space-y-1">
                      <div className="flex items-center justify-between font-mono text-[10px] text-muted-foreground">
                        <span>
                          {formatBytes(displayBytes)} /{" "}
                          {formatBytes(OFFLINE_BUDGET_BYTES)}
                        </span>
                        <span>{budgetPct}% budget</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                        <div
                          className={`h-full rounded-full transition-all ${
                            displayBytes < OFFLINE_BUDGET_BYTES
                              ? "bg-accent"
                              : "bg-amber-600"
                          }`}
                          style={{ width: `${budgetPct}%` }}
                        />
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      {cached?.hasAudio ? (
                        <button
                          type="button"
                          onClick={() => void handleRemoveOffline(bundle.chapterId)}
                          disabled={isRemoving}
                          className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-red-300 hover:text-red-700 disabled:opacity-50 dark:hover:border-red-800 dark:hover:text-red-300"
                        >
                          {isRemoving ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                          )}
                          Remove Offline
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleSaveOffline(bundle)}
                          disabled={isSaving || !isOnline}
                          className="inline-flex items-center gap-1.5 rounded-md border border-accent/40 bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent transition-colors hover:bg-accent hover:text-white disabled:opacity-50 dark:hover:text-zinc-950"
                        >
                          {isSaving ? (
                            <>
                              <Loader2
                                className="h-3 w-3 animate-spin"
                                aria-hidden="true"
                              />
                              Saving...
                            </>
                          ) : (
                            <>
                              <Download
                                className="h-3 w-3"
                                aria-hidden="true"
                              />
                              Save Offline
                            </>
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onSelectChapter(bundle)}
                        className="rounded-md px-2 py-1 text-xs font-medium text-foreground transition-colors hover:bg-surface-muted"
                      >
                        {isActive ? "Reading" : "Open"}
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => void handleIngestSubmit(e)}
          className="flex flex-col gap-4 p-4"
        >
          <p className="text-xs leading-[1.65] text-muted-foreground">
            Upload a Physics or CS textbook chapter PDF (max{" "}
            <span className="font-mono font-medium text-foreground">10 MB</span>
            ) to build a code-mixed study bundle and cache its Opus audio
            offline automatically.
          </p>

          <div className="space-y-1.5">
            <label
              htmlFor="ingest-pdf-input"
              className="block text-xs font-medium text-foreground"
            >
              Chapter PDF
            </label>
            <input
              ref={fileInputRef}
              id="ingest-pdf-input"
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) =>
                handleFileChange(e.target.files?.[0] ?? null)
              }
              disabled={isIngesting}
              className="block w-full cursor-pointer rounded-lg border border-dashed border-border bg-background p-2.5 text-xs text-foreground file:mr-3 file:rounded-md file:border-0 file:bg-accent-soft file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-accent hover:border-accent/60 disabled:cursor-not-allowed disabled:opacity-50"
            />
            {selectedFile && (
              <p className="font-mono text-[11px] text-muted-foreground">
                Selected: {selectedFile.name} ({formatBytes(selectedFile.size)})
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
            <div className="space-y-1.5">
              <label
                htmlFor="ingest-subject-select"
                className="block text-xs font-medium text-foreground"
              >
                Subject
              </label>
              <select
                id="ingest-subject-select"
                value={subject}
                onChange={(e) => setSubject(e.target.value as SubjectType)}
                disabled={isIngesting}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-accent focus:outline-none disabled:opacity-50"
              >
                {SUBJECT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="ingest-level-select"
                className="block text-xs font-medium text-foreground"
              >
                Reading level
              </label>
              <select
                id="ingest-level-select"
                value={uploadLevel}
                onChange={(e) =>
                  setUploadLevelOverride(e.target.value as ReadingLevel)
                }
                disabled={isIngesting}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-accent focus:outline-none disabled:opacity-50"
              >
                {READING_LEVEL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {uploadError && (
            <p
              role="alert"
              className="rounded-lg border border-red-300/80 bg-red-50 px-3 py-2 text-xs leading-[1.6] text-red-900 dark:border-red-800/70 dark:bg-red-950/45 dark:text-red-100"
            >
              {uploadError}
            </p>
          )}

          {uploadStatus && (
            <p
              role="status"
              className="flex items-center gap-2 rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-xs leading-[1.6] text-accent"
            >
              {isIngesting && (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              )}
              {uploadStatus}
            </p>
          )}

          <button
            type="submit"
            disabled={
              isIngesting ||
              !selectedFile ||
              !isOnline ||
              cooldownRemaining > 0
            }
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 dark:text-zinc-950"
          >
            {isIngesting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Processing PDF...
              </>
            ) : cooldownRemaining > 0 ? (
              `Retry in ${cooldownRemaining}s`
            ) : (
              <>
                <FileUp className="h-4 w-4" aria-hidden="true" />
                Generate & Save Offline
              </>
            )}
          </button>

          <p className="text-[11px] leading-[1.55] text-muted-foreground">
            Zero-PII: PDFs are processed without storing student names, emails,
            or personal identifiers.
          </p>
        </form>
      )}
    </aside>
  );
}
