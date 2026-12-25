"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Clock,
  Loader2,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { ApiClientError, checkHealth } from "@/lib/api";

export type BackendWarmupState = "idle" | "checking" | "waking" | "ready" | "error";

export interface ConnectionBannerProps {
  /** Latest API error surfaced from preset loading, ingestion, or audio fetch. */
  apiError?: ApiClientError | null;
  /** Callback to dismiss the active API error banner. */
  onDismissError?: () => void;
  /** Optional notification callback whenever browser online status changes. */
  onOnlineChange?: (isOnline: boolean) => void;
  /** Optional callback whenever the backend warmup state changes. */
  onWarmupStateChange?: (state: BackendWarmupState) => void;
  /** Optional callback invoked when a 429 cooldown expires. */
  onCooldownChange?: (remainingSec: number) => void;
}

const DEFAULT_RATE_LIMIT_SEC = 60;
const COLD_START_DELAY_MS = 1400;

function getStatusGuidance(status: number, errorCode: string): string {
  switch (status) {
    case 400:
      return "Please check that the file is a valid, unencrypted PDF or supported audio clip.";
    case 404:
      return "Chapter or audio was not found on the server. Refresh presets or re-upload the PDF.";
    case 413:
      return "File is too large. PDFs must be 10 MB or smaller (audio 5 MB max).";
    case 422:
      return "The request payload failed validation. Please verify your selected options and retry.";
    case 429:
      return "Rate limit reached to protect the shared backend. Cached offline chapters remain usable.";
    case 502:
      return `Upstream AI service issue (${errorCode}). Try again shortly — offline chapters still work.`;
    default:
      return "Cached chapters stored in IndexedDB remain 100% readable offline.";
  }
}

/**
 * Tracks browser online/offline status, runs a non-blocking background
 * `GET /health` warmup on mount (handling Render free-tier cold starts),
 * and surfaces API error codes plus ticking HTTP 429 cooldown timers.
 */
export function ConnectionBanner({
  apiError,
  onDismissError,
  onOnlineChange,
  onWarmupStateChange,
  onCooldownChange,
}: ConnectionBannerProps) {
  const [isOnline, setIsOnline] = useState(true);
  const [warmupState, setWarmupState] = useState<BackendWarmupState>("idle");
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);
  const [cooldownRemaining, setCooldownRemaining] = useState(0);

  // Sync browser online/offline status after mount so SSR matches initial render.
  useEffect(() => {
    const syncOnline = () => {
      const next = navigator.onLine;
      setIsOnline(next);
      onOnlineChange?.(next);
    };

    syncOnline();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    return () => {
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
    };
  }, [onOnlineChange]);

  // Run non-blocking background GET /health warmup on mount / reconnect.
  useEffect(() => {
    if (!isOnline) {
      return;
    }

    const controller = new AbortController();
    let settled = false;

    const slowTimer = window.setTimeout(() => {
      if (!settled) {
        setWarmupState("waking");
        onWarmupStateChange?.("waking");
      }
    }, COLD_START_DELAY_MS);

    void checkHealth({ signal: controller.signal })
      .then(() => {
        if (controller.signal.aborted) return;
        settled = true;
        window.clearTimeout(slowTimer);
        setWarmupState("ready");
        onWarmupStateChange?.("ready");
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        settled = true;
        window.clearTimeout(slowTimer);
        setWarmupState("error");
        onWarmupStateChange?.("error");
      });

    return () => {
      settled = true;
      window.clearTimeout(slowTimer);
      controller.abort();
    };
  }, [isOnline, onWarmupStateChange]);

  // Start a cooldown timer whenever an HTTP 429 error arrives.
  useEffect(() => {
    if (!apiError || apiError.status !== 429) {
      return;
    }
    const seconds =
      typeof apiError.retryAfterSec === "number" && apiError.retryAfterSec > 0
        ? Math.ceil(apiError.retryAfterSec)
        : DEFAULT_RATE_LIMIT_SEC;
    const startTimer = window.setTimeout(() => {
      setCooldownUntil(Date.now() + seconds * 1000);
      setCooldownRemaining(seconds);
      onCooldownChange?.(seconds);
    }, 0);
    return () => window.clearTimeout(startTimer);
  }, [apiError, onCooldownChange]);

  // Tick down active 429 cooldown once per second.
  useEffect(() => {
    if (cooldownUntil === null) {
      return;
    }

    const tick = () => {
      const remaining = Math.max(
        0,
        Math.ceil((cooldownUntil - Date.now()) / 1000)
      );
      setCooldownRemaining(remaining);
      onCooldownChange?.(remaining);
      if (remaining === 0) {
        setCooldownUntil(null);
      }
    };

    tick();
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [cooldownUntil, onCooldownChange]);

  const showOffline = !isOnline;
  const showWaking = isOnline && warmupState === "waking";
  const showWarmupError = isOnline && warmupState === "error" && !apiError;
  const showCooldown = cooldownRemaining > 0;
  const showError = Boolean(apiError);

  if (
    !showOffline &&
    !showWaking &&
    !showWarmupError &&
    !showCooldown &&
    !showError
  ) {
    return (
      <div className="sr-only" role="status" aria-live="polite">
        {warmupState === "ready"
          ? "Backend online and ready."
          : "Checking backend availability."}
      </div>
    );
  }

  return (
    <div
      className="mx-auto flex w-full max-w-7xl flex-col gap-2 px-4 pt-3 sm:px-6"
      aria-live="polite"
    >
      {showOffline && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-amber-300/80 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-100"
        >
          <WifiOff
            className="mt-1 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300"
            aria-hidden="true"
          />
          <p className="leading-[1.6]">
            <span className="font-semibold">Offline mode active.</span> Saved
            chapter bundles and audio in device storage remain fully readable.
          </p>
        </div>
      )}

      {showWaking && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-lg border border-border bg-surface px-3.5 py-2 text-sm text-muted-foreground shadow-xs"
        >
          <Loader2
            className="h-4 w-4 shrink-0 animate-spin text-accent"
            aria-hidden="true"
          />
          <span className="leading-[1.6]">
            <span className="font-medium text-foreground">
              Waking up backend...
            </span>{" "}
            Render free-tier cold starts can take up to 30 seconds. Cached
            chapters are ready right away.
          </span>
        </div>
      )}

      {showWarmupError && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-lg border border-border bg-surface-muted px-3.5 py-2 text-sm text-muted-foreground"
        >
          <Wifi
            className="h-4 w-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <span className="leading-[1.6]">
            Backend health check is unreachable right now. You can continue
            studying any chapter already saved offline.
          </span>
        </div>
      )}

      {showCooldown && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg border border-amber-300/80 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-100"
        >
          <div className="flex items-center gap-2.5">
            <Clock
              className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300"
              aria-hidden="true"
            />
            <span className="leading-[1.6]">
              <span className="font-semibold">Rate limit cooldown (429):</span>{" "}
              retry available in{" "}
              <span className="font-mono font-semibold tabular-nums">
                {cooldownRemaining}s
              </span>
              .
            </span>
          </div>
        </div>
      )}

      {showError && apiError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-lg border border-red-300/80 bg-red-50 px-3.5 py-2.5 text-sm text-red-950 dark:border-red-800/70 dark:bg-red-950/45 dark:text-red-100"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-1 h-4 w-4 shrink-0 text-red-700 dark:text-red-300"
              aria-hidden="true"
            />
            <div className="space-y-0.5 leading-[1.6]">
              <p className="font-medium">
                <span className="mr-1.5 rounded bg-red-200/70 px-1.5 py-0.5 font-mono text-xs text-red-950 dark:bg-red-900/70 dark:text-red-100">
                  HTTP {apiError.status} · {apiError.errorCode}
                </span>
                {apiError.message}
              </p>
              <p className="text-xs text-red-900/85 dark:text-red-200/85">
                {getStatusGuidance(apiError.status, apiError.errorCode)}
                {apiError.requestId ? (
                  <span className="ml-2 font-mono">
                    Ref: {apiError.requestId}
                  </span>
                ) : null}
              </p>
            </div>
          </div>
          {onDismissError && (
            <button
              type="button"
              onClick={onDismissError}
              aria-label="Dismiss error message"
              className="shrink-0 rounded p-1 text-red-800 transition-colors hover:bg-red-200/60 dark:text-red-200 dark:hover:bg-red-900/50"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
