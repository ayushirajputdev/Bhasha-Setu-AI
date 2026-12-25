"use client";

import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Download,
  Headphones,
  Loader2,
  Pause,
  Play,
  Radio,
  WifiOff,
} from "lucide-react";
import {
  ApiClientError,
  fetchChapterAudioBlob,
  getApiBaseUrl,
} from "@/lib/api";
import {
  createAudioObjectUrl,
  formatBytes,
  getCachedChapterAudio,
  revokeAudioObjectUrl,
  saveCachedChapter,
} from "@/lib/offlineStore";
import type { AudioMeta, ChapterBundle } from "@/types/contract";

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5] as const;

export interface OfflineAudioPlayerProps {
  bundle: ChapterBundle;
  audioMeta: AudioMeta;
  isOnline: boolean;
  /** Increment when parent updates IndexedDB cache so audio state refreshes. */
  cacheVersion?: number;
  onAudioCached?: () => Promise<void> | void;
  onApiError?: (error: ApiClientError | null) => void;
}

type AudioSourceMode = "loading" | "offline_cached" | "streaming" | "missing";

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function buildStreamUrl(audioUrl: string): string {
  if (audioUrl.startsWith("http://") || audioUrl.startsWith("https://")) {
    return audioUrl;
  }
  const normalizedPath = audioUrl.startsWith("/") ? audioUrl : `/${audioUrl}`;
  return `${getApiBaseUrl()}${normalizedPath}`;
}

/**
 * Offline-first Opus audio explainer player.
 * Checks IndexedDB first, creates a `blob:` object URL for cached playback,
 * and revokes prior object URLs on track change or unmount.
 */
export function OfflineAudioPlayer({
  bundle,
  audioMeta,
  isOnline,
  cacheVersion = 0,
  onAudioCached,
  onApiError,
}: OfflineAudioPlayerProps) {
  const [sourceMode, setSourceMode] = useState<AudioSourceMode>("loading");
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [cachedBlobSize, setCachedBlobSize] = useState<number | null>(null);
  const [isCaching, setIsCaching] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(audioMeta.durationSec);
  const [playbackRate, setPlaybackRate] = useState<number>(1);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);

  const replaceObjectUrl = (nextUrl: string | null) => {
    if (activeObjectUrlRef.current && activeObjectUrlRef.current !== nextUrl) {
      revokeAudioObjectUrl(activeObjectUrlRef.current);
    }
    activeObjectUrlRef.current =
      nextUrl && nextUrl.startsWith("blob:") ? nextUrl : null;
  };

  // Always revoke any active blob: URL on unmount.
  useEffect(() => {
    return () => {
      if (activeObjectUrlRef.current) {
        revokeAudioObjectUrl(activeObjectUrlRef.current);
        activeObjectUrlRef.current = null;
      }
    };
  }, []);

  // Load cached Opus audio Blob from IndexedDB first whenever chapter/cache changes.
  useEffect(() => {
    let cancelled = false;

    void getCachedChapterAudio(bundle.chapterId)
      .then((blob) => {
        if (cancelled) return;
        if (blob && blob.size > 0) {
          const objectUrl = createAudioObjectUrl(blob);
          replaceObjectUrl(objectUrl);
          setPlaybackUrl(objectUrl);
          setCachedBlobSize(blob.size);
          setSourceMode("offline_cached");
          setLocalError(null);
        } else {
          replaceObjectUrl(null);
          setCachedBlobSize(null);
          setPlaybackUrl((prev) =>
            prev && !prev.startsWith("blob:") ? prev : null
          );
          setSourceMode((prev) =>
            prev === "streaming" ? "streaming" : "missing"
          );
        }
      })
      .catch(() => {
        if (cancelled) return;
        replaceObjectUrl(null);
        setCachedBlobSize(null);
        setSourceMode("missing");
      });

    return () => {
      cancelled = true;
    };
  }, [bundle.chapterId, cacheVersion]);

  const handleSaveOffline = async () => {
    if (!isOnline) {
      setLocalError("Reconnect to download this chapter's Opus audio offline.");
      return;
    }

    setIsCaching(true);
    setLocalError(null);
    onApiError?.(null);

    try {
      const blob = await fetchChapterAudioBlob(bundle.chapterId);
      await saveCachedChapter(bundle, blob);
      const objectUrl = createAudioObjectUrl(blob);
      replaceObjectUrl(objectUrl);
      setPlaybackUrl(objectUrl);
      setCachedBlobSize(blob.size);
      setSourceMode("offline_cached");
      setIsPlaying(false);
      await onAudioCached?.();
    } catch (err) {
      if (err instanceof ApiClientError) {
        onApiError?.(err);
        setLocalError(err.message);
      } else {
        setLocalError("Could not download audio right now. Please try again.");
      }
    } finally {
      setIsCaching(false);
    }
  };

  const handleStartStreaming = () => {
    if (!isOnline) {
      setLocalError("You are offline and this audio is not saved locally.");
      return;
    }
    setLocalError(null);
    replaceObjectUrl(null);
    const streamUrl = buildStreamUrl(audioMeta.audioUrl);
    setPlaybackUrl(streamUrl);
    setSourceMode("streaming");
  };

  const handleTogglePlay = async () => {
    const el = audioRef.current;
    if (!el || !playbackUrl) return;
    setLocalError(null);

    if (el.paused) {
      try {
        await el.play();
      } catch {
        setLocalError(
          "Could not start audio playback on this device. Try downloading it offline."
        );
      }
    } else {
      el.pause();
    }
  };

  const handleSeek = (nextTime: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const handleCycleSpeed = () => {
    const idx = PLAYBACK_RATES.indexOf(
      playbackRate as (typeof PLAYBACK_RATES)[number]
    );
    const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
    setPlaybackRate(next);
    if (audioRef.current) {
      audioRef.current.playbackRate = next;
    }
  };

  const totalDuration =
    Number.isFinite(duration) && duration > 0 ? duration : audioMeta.durationSec;

  return (
    <section
      aria-label="Chapter audio explainer"
      className="rounded-xl border border-border bg-surface p-4 shadow-xs sm:px-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <Headphones className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">
              Audio Explainer (Bilingual Opus)
            </h2>
            <p className="font-mono text-[11px] text-muted-foreground">
              {audioMeta.codec.toUpperCase()} ·{" "}
              {Math.round(audioMeta.sampleRate / 1000)} kHz ·{" "}
              {formatTime(audioMeta.durationSec)} ·{" "}
              {formatBytes(cachedBlobSize ?? audioMeta.sizeBytes)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {sourceMode === "offline_cached" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-0.5 font-mono text-[11px] font-medium text-accent">
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              Offline Ready
            </span>
          )}
          {sourceMode === "streaming" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
              <Radio className="h-3 w-3 text-accent" aria-hidden="true" />
              Streaming Online
            </span>
          )}
          {sourceMode !== "offline_cached" &&
            sourceMode !== "loading" &&
            isOnline && (
              <button
                type="button"
                onClick={() => void handleSaveOffline()}
                disabled={isCaching}
                className="inline-flex items-center gap-1.5 rounded-lg border border-accent/40 bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent transition-colors hover:bg-accent hover:text-white disabled:opacity-50 dark:hover:text-zinc-950"
              >
                {isCaching ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Download className="h-3 w-3" aria-hidden="true" />
                    Save Offline
                  </>
                )}
              </button>
            )}
        </div>
      </div>

      {/* Player controls */}
      {playbackUrl ? (
        <div className="mt-3.5 flex items-center gap-3 rounded-lg bg-surface-muted/80 px-3 py-2.5">
          <audio
            ref={audioRef}
            src={playbackUrl}
            preload="metadata"
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => {
              setIsPlaying(false);
              setCurrentTime(0);
            }}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => {
              if (
                Number.isFinite(e.currentTarget.duration) &&
                e.currentTarget.duration > 0
              ) {
                setDuration(e.currentTarget.duration);
              }
              e.currentTarget.playbackRate = playbackRate;
            }}
            onError={() => {
              setIsPlaying(false);
              setLocalError(
                sourceMode === "streaming"
                  ? "Streaming failed. Check your connection or try Save Offline."
                  : "Cached audio could not be decoded in this browser."
              );
            }}
          />

          <button
            type="button"
            onClick={() => void handleTogglePlay()}
            aria-label={isPlaying ? "Pause audio explainer" : "Play audio explainer"}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-white transition-opacity hover:opacity-90 dark:text-zinc-950"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Play className="ml-0.5 h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <input
              type="range"
              min={0}
              max={Math.max(1, totalDuration)}
              step={0.1}
              value={Math.min(currentTime, Math.max(1, totalDuration))}
              onChange={(e) => handleSeek(Number(e.target.value))}
              aria-label="Seek audio explainer"
              className="h-1.5 w-full cursor-pointer accent-teal-700 dark:accent-teal-400"
            />
            <div className="flex items-center justify-between font-mono text-[10px] tabular-nums text-muted-foreground">
              <span>{formatTime(currentTime)}</span>
              <span>{formatTime(totalDuration)}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCycleSpeed}
            aria-label={`Playback speed ${playbackRate}x. Click to change.`}
            className="shrink-0 rounded-md border border-border bg-surface px-2 py-1 font-mono text-[11px] font-medium text-foreground transition-colors hover:border-accent/50"
          >
            {playbackRate}x
          </button>
        </div>
      ) : sourceMode === "loading" ? (
        <div className="mt-3 flex items-center gap-2 rounded-lg bg-surface-muted/70 px-3 py-2.5 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
          Checking IndexedDB for cached audio...
        </div>
      ) : isOnline ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border bg-background px-3.5 py-2.5 text-xs text-muted-foreground">
          <span>
            Audio isn&apos;t saved on this device yet. Stream it now or save it
            to IndexedDB for offline playback.
          </span>
          <button
            type="button"
            onClick={handleStartStreaming}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-accent/50"
          >
            <Play className="h-3 w-3" aria-hidden="true" />
            Stream Online
          </button>
        </div>
      ) : (
        <div
          role="status"
          className="mt-3 flex items-center gap-2.5 rounded-lg border border-amber-300/80 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-100"
        >
          <WifiOff
            className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300"
            aria-hidden="true"
          />
          <span className="leading-[1.6]">
            You&apos;re offline and this chapter&apos;s audio wasn&apos;t cached
            yet. Reconnect once and tap <strong>Save Offline</strong> to listen
            without internet.
          </span>
        </div>
      )}

      {localError && (
        <p
          role="alert"
          className="mt-2.5 rounded-lg border border-red-300/80 bg-red-50 px-3 py-2 text-xs leading-[1.55] text-red-900 dark:border-red-800/70 dark:bg-red-950/45 dark:text-red-100"
        >
          {localError}
        </p>
      )}
    </section>
  );
}
