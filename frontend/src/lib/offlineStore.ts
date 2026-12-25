import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import {
  OFFLINE_BUDGET_BYTES,
  type ChapterBundle,
  type ReadingLevel,
} from "@/types/contract";

export const OFFLINE_DB_NAME = "bhashasetu-offline-db";
export const OFFLINE_DB_VERSION = 1;

const OPUS_MIME_TYPE = "audio/ogg; codecs=opus";
const READING_LEVEL_PREF_KEY = "readingLevel";
const QUIZ_PROGRESS_PREFIX = "quizProgress:";
const STUDY_PROGRESS_PREFIX = "studyProgress:";

export interface ChapterQuizProgress {
  chapterId: string;
  /** Map of question index (as string key) to selected option index. */
  answers: Record<string, number>;
  correctCount: number;
  totalQuestions: number;
  completed: boolean;
  updatedAt: string;
}

export interface ChapterStudyProgress {
  chapterId: string;
  lastTab?: "summary" | "examples" | "quiz" | "glossary" | "tutor";
  completedSummaryIndices: number[];
  completedExampleIndices: number[];
  audioPositionSec: number;
  updatedAt: string;
}

export type PreferenceValue =
  | ReadingLevel
  | ChapterQuizProgress
  | ChapterStudyProgress
  | Record<string, unknown>
  | string
  | number
  | boolean
  | null;

interface BhashaSetuOfflineDB extends DBSchema {
  bundles: {
    key: string;
    value: ChapterBundle;
  };
  audio: {
    key: string;
    value: Blob;
  };
  preferences: {
    key: string;
    value: PreferenceValue;
  };
}

export interface ChapterByteUsage {
  chapterId: string;
  jsonBytes: number;
  audioBytes: number;
  totalBytes: number;
  declaredTotalBytes: number;
  budgetBytes: number;
  /** Ratio between `0` and `1+` relative to `OFFLINE_BUDGET_BYTES`. */
  budgetRatio: number;
  /** Percentage relative to `OFFLINE_BUDGET_BYTES`, rounded to 2 decimals. */
  budgetPercent: number;
  withinBudget: boolean;
}

export interface CachedChapterRecord {
  bundle: ChapterBundle;
  audioBlob: Blob | null;
  hasAudio: boolean;
  usage: ChapterByteUsage;
}

export interface OfflineStorageSummary {
  chapterCount: number;
  totalJsonBytes: number;
  totalAudioBytes: number;
  totalBytes: number;
  budgetPerChapterBytes: number;
  chapters: ChapterByteUsage[];
}

let dbPromise: Promise<IDBPDatabase<BhashaSetuOfflineDB>> | null = null;
const textEncoder = new TextEncoder();

function assertBrowserIndexedDb(): void {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    throw new Error("IndexedDB is only available in a browser environment.");
  }
}

export function getOfflineDb(): Promise<IDBPDatabase<BhashaSetuOfflineDB>> {
  assertBrowserIndexedDb();
  if (!dbPromise) {
    dbPromise = openDB<BhashaSetuOfflineDB>(
      OFFLINE_DB_NAME,
      OFFLINE_DB_VERSION,
      {
        upgrade(db) {
          if (!db.objectStoreNames.contains("bundles")) {
            db.createObjectStore("bundles", { keyPath: "chapterId" });
          }
          if (!db.objectStoreNames.contains("audio")) {
            db.createObjectStore("audio");
          }
          if (!db.objectStoreNames.contains("preferences")) {
            db.createObjectStore("preferences");
          }
        },
        blocking() {
          // Allow future upgrades in other tabs to proceed cleanly.
          void dbPromise?.then((db) => db.close());
          dbPromise = null;
        },
        terminated() {
          dbPromise = null;
        },
      }
    );
  }
  return dbPromise;
}

/** Measure exact UTF-8 byte size of a serialized `ChapterBundle` JSON object. */
export function estimateBundleJsonBytes(bundle: ChapterBundle): number {
  return textEncoder.encode(JSON.stringify(bundle)).byteLength;
}

/** Compute per-chapter IndexedDB byte usage against `OFFLINE_BUDGET_BYTES`. */
export function computeChapterByteUsage(
  bundle: ChapterBundle,
  audioBlob?: Blob | null
): ChapterByteUsage {
  const jsonBytes = estimateBundleJsonBytes(bundle);
  const audioBytes = audioBlob ? audioBlob.size : 0;
  const totalBytes = jsonBytes + audioBytes;
  const budgetRatio = totalBytes / OFFLINE_BUDGET_BYTES;
  const budgetPercent = Math.round(budgetRatio * 10000) / 100;

  return {
    chapterId: bundle.chapterId,
    jsonBytes,
    audioBytes,
    totalBytes,
    declaredTotalBytes: bundle.totalBundleBytes,
    budgetBytes: OFFLINE_BUDGET_BYTES,
    budgetRatio,
    budgetPercent,
    withinBudget: totalBytes < OFFLINE_BUDGET_BYTES,
  };
}

/** Format byte counts concisely for UI indicators (e.g., `480.8 KB`). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

/** Save a `ChapterBundle` and optional Opus `Blob` atomically in IndexedDB. */
export async function saveCachedChapter(
  bundle: ChapterBundle,
  audioBlob?: Blob | null
): Promise<void> {
  const db = await getOfflineDb();
  if (audioBlob) {
    const tx = db.transaction(["bundles", "audio"], "readwrite");
    await Promise.all([
      tx.objectStore("bundles").put(bundle),
      tx.objectStore("audio").put(audioBlob, bundle.chapterId),
      tx.done,
    ]);
    return;
  }

  await db.put("bundles", bundle);
}

/** Save only the `ChapterBundle` JSON payload. */
export async function saveChapterBundle(bundle: ChapterBundle): Promise<void> {
  const db = await getOfflineDb();
  await db.put("bundles", bundle);
}

/** Save only the binary Opus audio `Blob` keyed by `chapterId`. */
export async function saveChapterAudio(
  chapterId: string,
  audioBlob: Blob
): Promise<void> {
  const db = await getOfflineDb();
  await db.put("audio", audioBlob, chapterId);
}

/** Retrieve a cached `ChapterBundle` by `chapterId`. */
export async function getCachedChapterBundle(
  chapterId: string
): Promise<ChapterBundle | undefined> {
  const db = await getOfflineDb();
  return db.get("bundles", chapterId);
}

/** Retrieve a cached Opus audio `Blob` by `chapterId`. */
export async function getCachedChapterAudio(
  chapterId: string
): Promise<Blob | undefined> {
  const db = await getOfflineDb();
  return db.get("audio", chapterId);
}

/** Retrieve a cached chapter bundle together with its audio Blob and byte usage. */
export async function getCachedChapter(
  chapterId: string
): Promise<CachedChapterRecord | undefined> {
  const db = await getOfflineDb();
  const tx = db.transaction(["bundles", "audio"], "readonly");
  const [bundle, audioBlob] = await Promise.all([
    tx.objectStore("bundles").get(chapterId),
    tx.objectStore("audio").get(chapterId),
  ]);
  await tx.done;

  if (!bundle) {
    return undefined;
  }

  const normalizedAudio = audioBlob ?? null;
  return {
    bundle,
    audioBlob: normalizedAudio,
    hasAudio: normalizedAudio !== null,
    usage: computeChapterByteUsage(bundle, normalizedAudio),
  };
}

/** List all cached chapters paired with audio availability and byte usage. */
export async function listCachedChapters(): Promise<CachedChapterRecord[]> {
  const db = await getOfflineDb();
  const tx = db.transaction(["bundles", "audio"], "readonly");
  const bundleStore = tx.objectStore("bundles");
  const audioStore = tx.objectStore("audio");

  const bundles = await bundleStore.getAll();
  const records = await Promise.all(
    bundles.map(async (bundle): Promise<CachedChapterRecord> => {
      const audioBlob = (await audioStore.get(bundle.chapterId)) ?? null;
      return {
        bundle,
        audioBlob,
        hasAudio: audioBlob !== null,
        usage: computeChapterByteUsage(bundle, audioBlob),
      };
    })
  );
  await tx.done;

  records.sort((a, b) => {
    if (a.bundle.subject !== b.bundle.subject) {
      return a.bundle.subject.localeCompare(b.bundle.subject);
    }
    const titleCmp = a.bundle.title
      .toLowerCase()
      .localeCompare(b.bundle.title.toLowerCase());
    if (titleCmp !== 0) {
      return titleCmp;
    }
    if (a.bundle.readingLevel !== b.bundle.readingLevel) {
      return a.bundle.readingLevel.localeCompare(b.bundle.readingLevel);
    }
    return a.bundle.chapterId.localeCompare(b.bundle.chapterId);
  });

  return records;
}

/** Remove a chapter's JSON bundle and cached audio `Blob` atomically. */
export async function removeCachedChapter(chapterId: string): Promise<void> {
  const db = await getOfflineDb();
  const tx = db.transaction(["bundles", "audio"], "readwrite");
  await Promise.all([
    tx.objectStore("bundles").delete(chapterId),
    tx.objectStore("audio").delete(chapterId),
    tx.done,
  ]);
}

/** Aggregate total offline IndexedDB byte usage across all cached chapters. */
export async function computeTotalStorageUsage(): Promise<OfflineStorageSummary> {
  const records = await listCachedChapters();
  let totalJsonBytes = 0;
  let totalAudioBytes = 0;
  const chapters: ChapterByteUsage[] = [];

  for (const record of records) {
    totalJsonBytes += record.usage.jsonBytes;
    totalAudioBytes += record.usage.audioBytes;
    chapters.push(record.usage);
  }

  return {
    chapterCount: records.length,
    totalJsonBytes,
    totalAudioBytes,
    totalBytes: totalJsonBytes + totalAudioBytes,
    budgetPerChapterBytes: OFFLINE_BUDGET_BYTES,
    chapters,
  };
}

/** Clear cached chapter bundles and audio (preserving preferences by default). */
export async function clearOfflineStore(options?: {
  includePreferences?: boolean;
}): Promise<void> {
  const db = await getOfflineDb();
  if (options?.includePreferences) {
    const tx = db.transaction(["bundles", "audio", "preferences"], "readwrite");
    await Promise.all([
      tx.objectStore("bundles").clear(),
      tx.objectStore("audio").clear(),
      tx.objectStore("preferences").clear(),
      tx.done,
    ]);
    return;
  }

  const tx = db.transaction(["bundles", "audio"], "readwrite");
  await Promise.all([
    tx.objectStore("bundles").clear(),
    tx.objectStore("audio").clear(),
    tx.done,
  ]);
}

/** Generic Zero-PII preference getter in the `preferences` object store. */
export async function getPreference<T extends PreferenceValue>(
  key: string
): Promise<T | undefined> {
  const db = await getOfflineDb();
  const value = await db.get("preferences", key);
  return value as T | undefined;
}

/** Generic Zero-PII preference setter in the `preferences` object store. */
export async function setPreference(
  key: string,
  value: PreferenceValue
): Promise<void> {
  const db = await getOfflineDb();
  await db.put("preferences", value, key);
}

/** Remove a stored preference key. */
export async function removePreference(key: string): Promise<void> {
  const db = await getOfflineDb();
  await db.delete("preferences", key);
}

/** Retrieve the student's Zero-PII on-device reading level preference. */
export async function getSavedReadingLevel(): Promise<ReadingLevel | undefined> {
  const value = await getPreference<ReadingLevel>(READING_LEVEL_PREF_KEY);
  if (
    value === "beginner" ||
    value === "intermediate" ||
    value === "exam_ready"
  ) {
    return value;
  }
  return undefined;
}

/** Persist the student's Zero-PII on-device reading level preference. */
export async function saveReadingLevel(level: ReadingLevel): Promise<void> {
  await setPreference(READING_LEVEL_PREF_KEY, level);
}

/** Retrieve saved on-device quiz progress for a chapter. */
export async function getQuizProgress(
  chapterId: string
): Promise<ChapterQuizProgress | undefined> {
  return getPreference<ChapterQuizProgress>(
    `${QUIZ_PROGRESS_PREFIX}${chapterId}`
  );
}

/** Persist on-device quiz progress for a chapter. */
export async function saveQuizProgress(
  progress: ChapterQuizProgress
): Promise<void> {
  await setPreference(`${QUIZ_PROGRESS_PREFIX}${progress.chapterId}`, progress);
}

/** Retrieve saved on-device study progress for a chapter. */
export async function getStudyProgress(
  chapterId: string
): Promise<ChapterStudyProgress | undefined> {
  return getPreference<ChapterStudyProgress>(
    `${STUDY_PROGRESS_PREFIX}${chapterId}`
  );
}

/** Persist on-device study progress for a chapter. */
export async function saveStudyProgress(
  progress: ChapterStudyProgress
): Promise<void> {
  await setPreference(
    `${STUDY_PROGRESS_PREFIX}${progress.chapterId}`,
    progress
  );
}

/**
 * Create a playback object URL for a cached Opus audio `Blob`.
 * Call {@link revokeAudioObjectUrl} on cleanup to avoid leaking memory.
 */
export function createAudioObjectUrl(audioBlob: Blob): string {
  assertBrowserIndexedDb();
  const normalized =
    audioBlob.type.length > 0
      ? audioBlob
      : new Blob([audioBlob], { type: OPUS_MIME_TYPE });
  return URL.createObjectURL(normalized);
}

/** Safely revoke a previously created `blob:` audio object URL. */
export function revokeAudioObjectUrl(url: string | null | undefined): void {
  if (typeof window === "undefined" || typeof URL === "undefined") {
    return;
  }
  if (typeof url === "string" && url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
}
