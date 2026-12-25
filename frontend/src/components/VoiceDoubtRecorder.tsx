"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square, WifiOff } from "lucide-react";
import { ApiClientError, transcribeAudioDoubt } from "@/lib/api";
import { formatBytes } from "@/lib/offlineStore";
import { MAX_VOICE_RECORDING_SEC } from "@/types/contract";

const MAX_AUDIO_BYTES = 5 * 1024 * 1024; // 5 MiB

const MIME_CANDIDATES: ReadonlyArray<{ mime: string; ext: ".webm" | ".ogg" }> = [
  { mime: "audio/webm;codecs=opus", ext: ".webm" },
  { mime: "audio/webm", ext: ".webm" },
  { mime: "audio/ogg;codecs=opus", ext: ".ogg" },
  { mime: "audio/ogg", ext: ".ogg" },
];

export interface VoiceDoubtRecorderProps {
  chapterId: string;
  isOnline: boolean;
  cooldownRemaining: number;
  disabled?: boolean;
  onTranscriptReady: (transcript: string, detectedLanguage?: string) => void;
  onApiError?: (error: ApiClientError | null) => void;
}

function selectRecorderFormat(): { mimeType: string; ext: ".webm" | ".ogg" } {
  if (typeof MediaRecorder === "undefined") {
    return { mimeType: "", ext: ".webm" };
  }
  for (const candidate of MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(candidate.mime)) {
      return { mimeType: candidate.mime, ext: candidate.ext };
    }
  }
  return { mimeType: "", ext: ".webm" };
}

function inferExtension(mimeType: string): ".webm" | ".ogg" {
  return mimeType.toLowerCase().includes("ogg") ? ".ogg" : ".webm";
}

/**
 * 30-second voice doubt recorder using `MediaRecorder`.
 * Auto-stops at `MAX_VOICE_RECORDING_SEC` (30s), guards against `> 5 MB` clips,
 * disables cleanly when offline, and sends audio + `chapter_id` to
 * `POST /api/speech/transcribe`.
 */
export function VoiceDoubtRecorder({
  chapterId,
  isOnline,
  cooldownRemaining,
  disabled = false,
  onTranscriptReady,
  onApiError,
}: VoiceDoubtRecorderProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [remainingSec, setRemainingSec] = useState(MAX_VOICE_RECORDING_SEC);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const deadlineRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);

  const stopTracks = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
  };

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    deadlineRef.current = null;
  };

  // Ensure mic stream and timers are cleaned up on unmount.
  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      clearTimer();
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.stop();
      }
      stopTracks();
    };
  }, []);

  const uploadRecording = async (blob: Blob, mimeType: string) => {
    if (blob.size === 0) {
      setError("Recorded clip was empty. Please hold and speak again.");
      return;
    }

    if (blob.size > MAX_AUDIO_BYTES) {
      setError(
        `Recording is ${formatBytes(blob.size)}, exceeding the 5.00 MB limit. Please record a shorter doubt.`
      );
      return;
    }

    if (!isOnline) {
      setError("You went offline before transcription could start.");
      return;
    }

    const baseMime = (mimeType || blob.type || "audio/webm").split(";")[0];
    const ext = inferExtension(baseMime);
    const audioFile = new File([blob], `doubt${ext}`, { type: baseMime });

    setIsTranscribing(true);
    setError(null);
    setStatusNote("Transcribing Hindi–English voice doubt...");
    onApiError?.(null);

    try {
      const result = await transcribeAudioDoubt({
        audio: audioFile,
        chapterId,
      });
      if (cancelledRef.current) return;

      const text = result.transcript.trim();
      if (!text) {
        setStatusNote(null);
        setError(
          "No speech was detected. Please speak closer to the mic and retry."
        );
        return;
      }

      onTranscriptReady(text, result.detectedLanguage);
      setStatusNote(
        `Transcribed (${result.detectedLanguage || "hi-IN"}). Review or edit below before sending.`
      );
    } catch (err) {
      if (cancelledRef.current) return;
      setStatusNote(null);
      if (err instanceof ApiClientError) {
        onApiError?.(err);
        setError(err.message);
      } else {
        setError("Voice transcription failed. Please type your doubt instead.");
      }
    } finally {
      if (!cancelledRef.current) {
        setIsTranscribing(false);
      }
    }
  };

  const handleStopRecording = () => {
    clearTimer();
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    }
  };

  const handleStartRecording = async () => {
    setError(null);
    setStatusNote(null);

    if (!isOnline) {
      setError("Voice transcription requires an internet connection.");
      return;
    }
    if (cooldownRemaining > 0) {
      setError(
        `Rate limit cooldown active. Retry mic in ${cooldownRemaining}s.`
      );
      return;
    }
    if (
      typeof window === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setError(
        "Microphone recording is not supported in this browser. Please type your doubt instead."
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const format = selectRecorderFormat();
      const recorder = format.mimeType
        ? new MediaRecorder(stream, { mimeType: format.mimeType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        clearTimer();
        stopTracks();
        setIsRecording(false);
        setRemainingSec(MAX_VOICE_RECORDING_SEC);

        if (cancelledRef.current) {
          chunksRef.current = [];
          return;
        }

        const effectiveMime =
          recorder.mimeType || format.mimeType || `audio/${format.ext.slice(1)}`;
        const audioBlob = new Blob(chunksRef.current, { type: effectiveMime });
        chunksRef.current = [];
        void uploadRecording(audioBlob, effectiveMime);
      };

      recorder.start();
      setIsRecording(true);
      setRemainingSec(MAX_VOICE_RECORDING_SEC);
      deadlineRef.current = Date.now() + MAX_VOICE_RECORDING_SEC * 1000;

      timerRef.current = window.setInterval(() => {
        if (deadlineRef.current === null) return;
        const left = Math.max(
          0,
          Math.ceil((deadlineRef.current - Date.now()) / 1000)
        );
        setRemainingSec(left);
        if (left === 0 && recorder.state !== "inactive") {
          clearTimer();
          recorder.stop();
        }
      }, 250);
    } catch (err) {
      stopTracks();
      clearTimer();
      setIsRecording(false);
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        setError(
          "Microphone access was denied. Allow mic permission or type your doubt."
        );
      } else if (err instanceof DOMException && err.name === "NotFoundError") {
        setError("No microphone was detected on this device.");
      } else {
        setError("Unable to start microphone recording.");
      }
    }
  };

  const blocked = !isOnline || disabled || cooldownRemaining > 0;
  const elapsedPct = Math.min(
    100,
    Math.round(
      ((MAX_VOICE_RECORDING_SEC - remainingSec) / MAX_VOICE_RECORDING_SEC) * 100
    )
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {isRecording ? (
          <button
            type="button"
            id="voice-record-stop"
            onClick={handleStopRecording}
            className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
          >
            <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            <span>Stop &amp; Transcribe</span>
            <span className="rounded bg-black/20 px-1.5 py-0.5 font-mono text-[11px] tabular-nums">
              {remainingSec}s
            </span>
          </button>
        ) : (
          <button
            type="button"
            id="voice-record-start"
            onClick={() => void handleStartRecording()}
            disabled={blocked || isTranscribing}
            title={
              !isOnline
                ? "Voice transcription requires internet access"
                : cooldownRemaining > 0
                  ? `Rate limit cooldown (${cooldownRemaining}s)`
                  : `Record up to ${MAX_VOICE_RECORDING_SEC}s Hindi–English voice doubt`
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-accent/60 hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isTranscribing ? (
              <>
                <Loader2
                  className="h-3.5 w-3.5 animate-spin text-accent"
                  aria-hidden="true"
                />
                <span>Transcribing...</span>
              </>
            ) : !isOnline ? (
              <>
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Mic Offline</span>
              </>
            ) : (
              <>
                <Mic className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                <span>
                  {cooldownRemaining > 0
                    ? `Mic (${cooldownRemaining}s)`
                    : `Ask by Voice (max ${MAX_VOICE_RECORDING_SEC}s)`}
                </span>
              </>
            )}
          </button>
        )}

        <span className="font-mono text-[11px] text-muted-foreground">
          .webm / .ogg · max 5 MB
        </span>
      </div>

      {isRecording && (
        <div
          role="status"
          aria-live="polite"
          className="space-y-1 rounded-lg border border-red-200 bg-red-50/80 px-3 py-2 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-100"
        >
          <div className="flex items-center justify-between font-mono text-[11px]">
            <span>Recording — auto-stops at {MAX_VOICE_RECORDING_SEC}s</span>
            <span className="font-semibold tabular-nums">
              {remainingSec}s left
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-red-200/70 dark:bg-red-900/60">
            <div
              className="h-full rounded-full bg-red-600 transition-all duration-200"
              style={{ width: `${elapsedPct}%` }}
            />
          </div>
        </div>
      )}

      {statusNote && !isRecording && (
        <p role="status" className="text-xs text-accent">
          {statusNote}
        </p>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-red-300/80 bg-red-50 px-3 py-2 text-xs leading-[1.55] text-red-900 dark:border-red-800/70 dark:bg-red-950/45 dark:text-red-100"
        >
          {error}
        </p>
      )}
    </div>
  );
}
