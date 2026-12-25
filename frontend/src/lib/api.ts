import {
  API_ENDPOINTS,
  type ChapterBundle,
  type ErrorResponse,
  type HealthResponse,
  type ReadingLevel,
  type SubjectType,
  type TranscribeResponse,
  type TutorChatRequest,
  type TutorChatResponse,
} from "@/types/contract";

export const DEFAULT_API_BASE_URL = "https://bhashasetu-ai-api.onrender.com";

const DEFAULT_RATE_LIMIT_RETRY_SEC = 60;
const OPUS_MIME_TYPE = "audio/ogg; codecs=opus";

export interface ApiClientErrorInit {
  status: number;
  errorCode: string;
  message: string;
  requestId?: string | null;
  retryAfterSec?: number | null;
}

/**
 * Typed error thrown for non-2xx responses from the BhashaSetu AI API.
 * Mirrors the backend `ErrorResponse` payload plus HTTP status and retry metadata.
 */
export class ApiClientError extends Error {
  readonly status: number;
  readonly errorCode: string;
  readonly requestId: string | null;
  readonly retryAfterSec: number | null;

  constructor(init: ApiClientErrorInit) {
    super(init.message);
    this.name = "ApiClientError";
    this.status = init.status;
    this.errorCode = init.errorCode;
    this.requestId = init.requestId ?? null;
    this.retryAfterSec = init.retryAfterSec ?? null;
    Object.setPrototypeOf(this, ApiClientError.prototype);
  }
}

export function getApiBaseUrl(): string {
  const configured =
    process.env.NEXT_PUBLIC_API_BASE_URL || DEFAULT_API_BASE_URL;
  return configured.replace(/\/+$/, "");
}

function buildApiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalizedPath}`;
}

function parseRetryAfterSec(
  headerValue: string | null,
  status: number
): number | null {
  if (headerValue) {
    const trimmed = headerValue.trim();
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric) && numeric >= 0) {
        return Math.ceil(numeric);
      }
    } else {
      const dateMs = Date.parse(trimmed);
      if (Number.isFinite(dateMs)) {
        return Math.max(0, Math.ceil((dateMs - Date.now()) / 1000));
      }
    }
  }

  if (status === 429) {
    return DEFAULT_RATE_LIMIT_RETRY_SEC;
  }

  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function toApiClientError(response: Response): Promise<ApiClientError> {
  const retryAfterSec = parseRetryAfterSec(
    response.headers.get("Retry-After"),
    response.status
  );

  let errorCode =
    response.status === 429
      ? "RATE_LIMIT_EXCEEDED"
      : `HTTP_${response.status}`;
  let message =
    response.status === 429
      ? `Rate limit reached. Please retry after ${retryAfterSec ?? DEFAULT_RATE_LIMIT_RETRY_SEC} seconds.`
      : `Request failed with status ${response.status}.`;
  let requestId: string | null = null;

  const contentType = response.headers.get("Content-Type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      const parsed: unknown = await response.json();
      if (isRecord(parsed)) {
        const body = parsed as Partial<ErrorResponse>;
        if (typeof body.errorCode === "string" && body.errorCode.length > 0) {
          errorCode = body.errorCode;
        }
        if (typeof body.message === "string" && body.message.length > 0) {
          message = body.message;
        }
        if (typeof body.requestId === "string" && body.requestId.length > 0) {
          requestId = body.requestId;
        }
      }
    } catch {
      // Preserve fallback error details when error JSON cannot be parsed.
    }
  }

  return new ApiClientError({
    status: response.status,
    errorCode,
    message,
    requestId,
    retryAfterSec,
  });
}

async function requestJson<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const response = await fetch(buildApiUrl(path), init);
  if (!response.ok) {
    throw await toApiClientError(response);
  }
  return (await response.json()) as T;
}

/** `GET /health` — Check API liveness and non-secret Sarvam config status. */
export async function checkHealth(options?: {
  signal?: AbortSignal;
}): Promise<HealthResponse> {
  return requestJson<HealthResponse>(API_ENDPOINTS.HEALTH, {
    method: "GET",
    signal: options?.signal,
  });
}

/** `GET /api/chapters/presets` — List verified offline preset bundles. */
export async function fetchPresets(
  readingLevel?: ReadingLevel,
  options?: { signal?: AbortSignal }
): Promise<ChapterBundle[]> {
  const query = readingLevel
    ? `?reading_level=${encodeURIComponent(readingLevel)}`
    : "";
  return requestJson<ChapterBundle[]>(`${API_ENDPOINTS.PRESETS}${query}`, {
    method: "GET",
    signal: options?.signal,
  });
}

export interface IngestChapterPdfParams {
  pdf: File;
  subject: SubjectType;
  readingLevel?: ReadingLevel;
  signal?: AbortSignal;
}

/** `POST /api/chapters/ingest` — Upload a STEM PDF to generate a ChapterBundle. */
export async function ingestChapterPdf(
  params: IngestChapterPdfParams
): Promise<ChapterBundle> {
  const formData = new FormData();
  formData.append("pdf", params.pdf);
  formData.append("subject", params.subject);
  if (params.readingLevel) {
    formData.append("reading_level", params.readingLevel);
  }

  return requestJson<ChapterBundle>(API_ENDPOINTS.INGEST, {
    method: "POST",
    body: formData,
    signal: params.signal,
  });
}

/**
 * `GET /api/chapters/{chapterId}/audio.opus` — Fetch binary Opus narration Blob
 * suitable for storing in IndexedDB alongside the ChapterBundle JSON.
 */
export async function fetchChapterAudioBlob(
  chapterId: string,
  options?: { signal?: AbortSignal }
): Promise<Blob> {
  const path = API_ENDPOINTS.CHAPTER_AUDIO(encodeURIComponent(chapterId));
  const response = await fetch(buildApiUrl(path), {
    method: "GET",
    headers: { Accept: OPUS_MIME_TYPE },
    signal: options?.signal,
  });

  if (!response.ok) {
    throw await toApiClientError(response);
  }

  const blob = await response.blob();
  if (blob.type === OPUS_MIME_TYPE) {
    return blob;
  }
  return new Blob([blob], { type: OPUS_MIME_TYPE });
}

export interface TranscribeAudioDoubtParams {
  audio: File;
  chapterId: string;
  signal?: AbortSignal;
}

/** `POST /api/speech/transcribe` — Transcribe code-mixed `hi-IN` voice doubt. */
export async function transcribeAudioDoubt(
  params: TranscribeAudioDoubtParams
): Promise<TranscribeResponse> {
  const formData = new FormData();
  formData.append("audio", params.audio);
  formData.append("chapter_id", params.chapterId);

  return requestJson<TranscribeResponse>(API_ENDPOINTS.TRANSCRIBE, {
    method: "POST",
    body: formData,
    signal: params.signal,
  });
}

/**
 * `POST /api/tutor/chat` — Send a grounded Socratic Tutor or Exam Coach turn.
 * Constructs a strict camelCase payload matching backend `extra="forbid"` rules.
 */
export async function sendTutorChat(
  payload: TutorChatRequest,
  options?: { signal?: AbortSignal }
): Promise<TutorChatResponse> {
  const body: TutorChatRequest = {
    chapterId: payload.chapterId,
    mode: payload.mode,
    message: payload.message,
  };

  if (payload.readingLevel !== undefined) {
    body.readingLevel = payload.readingLevel;
  }

  if (payload.history !== undefined) {
    body.history = payload.history.map((turn) => ({
      role: turn.role,
      content: turn.content,
    }));
  }

  return requestJson<TutorChatResponse>(API_ENDPOINTS.TUTOR_CHAT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: options?.signal,
  });
}
