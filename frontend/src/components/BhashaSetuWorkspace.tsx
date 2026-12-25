"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen, Library, PanelLeftClose, Sparkles } from "lucide-react";
import { ChapterReader } from "@/components/ChapterReader";
import { ConnectionBanner } from "@/components/ConnectionBanner";
import { OfflineAudioPlayer } from "@/components/OfflineAudioPlayer";
import { PresetAndIngestPanel } from "@/components/PresetAndIngestPanel";
import { TutorPanel } from "@/components/TutorPanel";
import { ApiClientError, fetchChapterAudioBlob } from "@/lib/api";
import {
  getSavedReadingLevel,
  listCachedChapters,
  saveCachedChapter,
  saveReadingLevel,
  type CachedChapterRecord,
} from "@/lib/offlineStore";
import type { ChapterBundle, ReadingLevel } from "@/types/contract";

const LEVEL_CHOICES: ReadonlyArray<{ value: ReadingLevel; label: string }> = [
  { value: "beginner", label: "Beginner" },
  { value: "intermediate", label: "Intermediate" },
  { value: "exam_ready", label: "Exam Ready" },
];

export function BhashaSetuWorkspace() {
  const [cachedChapters, setCachedChapters] = useState<CachedChapterRecord[]>(
    []
  );
  const [cacheVersion, setCacheVersion] = useState(0);
  const [activeBundle, setActiveBundle] = useState<ChapterBundle | null>(null);
  const [readingLevel, setReadingLevel] =
    useState<ReadingLevel>("intermediate");
  const [isOnline, setIsOnline] = useState(true);
  const [apiError, setApiError] = useState<ApiClientError | null>(null);
  const [cooldownRemaining, setCooldownRemaining] = useState(0);
  const [savingChapterId, setSavingChapterId] = useState<string | null>(null);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [libraryTab, setLibraryTab] = useState<"library" | "upload">("library");

  const refreshCachedChapters = useCallback(async () => {
    try {
      const records = await listCachedChapters();
      setCachedChapters(records);
      setCacheVersion((v) => v + 1);
      setActiveBundle((current) => current ?? records[0]?.bundle ?? null);
    } catch {
      // Ignore IndexedDB unavailability in restricted private contexts.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const [records, savedLevel] = await Promise.all([
          listCachedChapters(),
          getSavedReadingLevel(),
        ]);
        if (cancelled) return;
        setCachedChapters(records);
        if (savedLevel) {
          setReadingLevel(savedLevel);
        }
        if (records.length > 0) {
          setActiveBundle((current) => current ?? records[0].bundle);
        }
      } catch {
        // Proceed with online presets if IndexedDB is blocked.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Register the offline app-shell service worker in production builds.
  useEffect(() => {
    if (
      process.env.NODE_ENV !== "production" ||
      typeof window === "undefined" ||
      !("serviceWorker" in navigator)
    ) {
      return;
    }

    const register = () => {
      void navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .catch(() => {
          // Non-fatal: IndexedDB offline caching still functions without SW.
        });
    };

    if (document.readyState === "complete") {
      register();
      return;
    }

    window.addEventListener("load", register, { once: true });
    return () => window.removeEventListener("load", register);
  }, []);

  const handleReadingLevelChange = (next: ReadingLevel) => {
    setReadingLevel(next);
    void saveReadingLevel(next).catch(() => {});
  };

  const handleSelectChapter = useCallback((bundle: ChapterBundle) => {
    setActiveBundle(bundle);
    setMobilePanelOpen(false);
  }, []);

  const handlePresetListLoaded = useCallback((bundles: ChapterBundle[]) => {
    if (bundles.length === 0) return;
    setActiveBundle((current) => current ?? bundles[0]);
  }, []);

  const handleSaveOfflineFromReader = useCallback(
    async (bundle: ChapterBundle) => {
      if (!isOnline) return;
      setSavingChapterId(bundle.chapterId);
      setApiError(null);

      try {
        const audioBlob = await fetchChapterAudioBlob(bundle.chapterId);
        await saveCachedChapter(bundle, audioBlob);
        await refreshCachedChapters();
      } catch (err) {
        if (err instanceof ApiClientError) {
          setApiError(err);
        }
      } finally {
        setSavingChapterId(null);
      }
    },
    [isOnline, refreshCachedChapters]
  );

  const handleRequestReupload = useCallback(() => {
    setLibraryTab("upload");
    setMobilePanelOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const handleJumpToTutor = () => {
    const el = document.getElementById("tutor-panel");
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const handleDismissError = useCallback(() => setApiError(null), []);

  const activeCachedRecord = useMemo(() => {
    if (!activeBundle) return null;
    return (
      cachedChapters.find(
        (record) => record.bundle.chapterId === activeBundle.chapterId
      ) ?? null
    );
  }, [activeBundle, cachedChapters]);

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      {/* Top application bar */}
      <header className="sticky top-0 z-20 border-b border-border bg-surface/95 backdrop-blur-xs">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent text-white dark:text-zinc-950">
              <BookOpen className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-baseline gap-2">
                <span className="heading-devanagari text-base font-semibold tracking-tight text-foreground sm:text-lg">
                  भाषासेतु AI
                </span>
                <span className="hidden font-mono text-[11px] text-muted-foreground sm:inline">
                  Bilingual STEM Companion
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {activeBundle && (
              <button
                type="button"
                onClick={handleJumpToTutor}
                className="inline-flex items-center gap-1.5 rounded-lg border border-accent/40 bg-accent-soft px-3 py-1.5 text-xs font-medium text-accent transition-colors hover:bg-accent hover:text-white dark:hover:text-zinc-950"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Ask Tutor</span>
              </button>
            )}

            <div className="flex items-center gap-1.5">
              <label
                htmlFor="global-reading-level"
                className="hidden text-xs text-muted-foreground md:inline"
              >
                Level
              </label>
              <select
                id="global-reading-level"
                value={readingLevel}
                onChange={(e) =>
                  handleReadingLevelChange(e.target.value as ReadingLevel)
                }
                aria-label="Preferred reading level (stored locally)"
                className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground focus:border-accent focus:outline-none"
              >
                {LEVEL_CHOICES.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => setMobilePanelOpen((prev) => !prev)}
              aria-expanded={mobilePanelOpen}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-accent/50 lg:hidden"
            >
              {mobilePanelOpen ? (
                <>
                  <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
                  Hide Library
                </>
              ) : (
                <>
                  <Library className="h-3.5 w-3.5" aria-hidden="true" />
                  Library
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Network, Render cold-start warmup, 429 cooldown & error banner */}
      <ConnectionBanner
        apiError={apiError}
        onDismissError={handleDismissError}
        onOnlineChange={setIsOnline}
        onCooldownChange={setCooldownRemaining}
      />

      {/* Main two-column workspace */}
      <main className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[360px_minmax(0,1fr)] lg:items-start">
        <div
          className={`${mobilePanelOpen ? "block" : "hidden"} lg:sticky lg:top-[76px] lg:block`}
        >
          <PresetAndIngestPanel
            activeChapterId={activeBundle?.chapterId ?? null}
            cachedChapters={cachedChapters}
            isOnline={isOnline}
            cooldownRemaining={cooldownRemaining}
            defaultReadingLevel={readingLevel}
            onSelectChapter={handleSelectChapter}
            onCachedChaptersChange={refreshCachedChapters}
            onApiError={setApiError}
            onPresetListLoaded={handlePresetListLoaded}
            externalSavingId={savingChapterId}
            activeTab={libraryTab}
            onTabChange={setLibraryTab}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          {activeBundle ? (
            <>
              <OfflineAudioPlayer
                key={`audio-${activeBundle.chapterId}`}
                bundle={activeBundle}
                audioMeta={activeBundle.audioMeta}
                isOnline={isOnline}
                cacheVersion={cacheVersion}
                onAudioCached={refreshCachedChapters}
                onApiError={setApiError}
              />

              <ChapterReader
                key={`reader-${activeBundle.chapterId}`}
                bundle={activeBundle}
                isCachedOffline={Boolean(activeCachedRecord?.hasAudio)}
                cachedTotalBytes={
                  activeCachedRecord?.hasAudio
                    ? activeCachedRecord.usage.totalBytes
                    : null
                }
                isSavingOffline={savingChapterId === activeBundle.chapterId}
                isOnline={isOnline}
                onSaveOffline={handleSaveOfflineFromReader}
              />

              <TutorPanel
                key={`tutor-${activeBundle.chapterId}`}
                bundle={activeBundle}
                readingLevel={readingLevel}
                isOnline={isOnline}
                cooldownRemaining={cooldownRemaining}
                onApiError={setApiError}
                onRequestReupload={handleRequestReupload}
              />
            </>
          ) : (
            <section className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-surface px-6 py-20 text-center">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <BookOpen className="h-6 w-6" aria-hidden="true" />
              </div>
              <h1 className="heading-devanagari text-xl font-semibold text-foreground">
                अध्याय चुनें या नया PDF अपलोड करें
              </h1>
              <p className="prose-devanagari mt-2 max-w-md text-sm leading-[1.75] text-muted-foreground">
                Select a verified NCERT Physics or NPTEL CS preset from the
                library, or upload a textbook chapter PDF (up to 10 MB) to start
                studying offline with bilingual explanations, Opus audio, KaTeX
                math, Bloom MCQs, and voice-enabled tutoring.
              </p>
              <button
                type="button"
                onClick={() => setMobilePanelOpen(true)}
                className="mt-5 inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white lg:hidden dark:text-zinc-950"
              >
                <Library className="h-4 w-4" aria-hidden="true" />
                Open Chapter Library
              </button>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
