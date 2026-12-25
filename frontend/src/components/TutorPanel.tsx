"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  FileText,
  FileUp,
  Loader2,
  MessageSquare,
  Send,
  Sparkles,
  WifiOff,
  XCircle,
} from "lucide-react";
import { RichStemText } from "@/components/RichStemText";
import { VoiceDoubtRecorder } from "@/components/VoiceDoubtRecorder";
import { ApiClientError, sendTutorChat } from "@/lib/api";
import type {
  ChapterBundle,
  ChatTurn,
  ReadingLevel,
  SourceCitation,
  TutorChatResponse,
  TutorMode,
} from "@/types/contract";

const FALLBACK_TEACHER_NOTICE =
  "Uncertain from uploaded notes — check with your teacher. / यह जानकारी अपलोड किए गए नोट्स से पूरी तरह स्पष्ट नहीं है — कृपया अपने शिक्षक से पुष्टि करें।";

const MAX_HISTORY_TURNS = 10;

interface TutorMessageEntry {
  id: string;
  role: "user" | "assistant";
  mode: TutorMode;
  content: string;
  response?: TutorChatResponse;
}

export interface TutorPanelProps {
  bundle: ChapterBundle;
  readingLevel: ReadingLevel;
  isOnline: boolean;
  cooldownRemaining: number;
  onApiError?: (error: ApiClientError | null) => void;
  /** Opens the Upload PDF tab when a custom chapter's live server index expires. */
  onRequestReupload?: () => void;
}

function getStarterPrompts(
  subject: ChapterBundle["subject"],
  mode: TutorMode
): string[] {
  if (mode === "exam_coach") {
    return subject === "CS"
      ? [
          "Recursion happens when a function calls itself until a base case stops it.",
        ]
      : [
          "Inertia is the tendency of a body to resist changes in its state of rest or uniform motion.",
        ];
  }

  return subject === "CS"
    ? [
        "recursion में base case क्यों ज़रूरी है?",
        "stack overflow कैसे होता है?",
      ]
    : [
        "impulse और force में क्या अंतर है?",
        "static friction और kinetic friction समझाओ",
      ];
}

function ImprovedAnswerBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  };

  return (
    <div className="space-y-1.5 rounded-lg border border-accent/35 bg-accent-soft/55 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="font-mono text-[11px] font-semibold tracking-wide text-accent uppercase">
          Improved English Exam Answer
        </p>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] text-accent transition-colors hover:bg-surface"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3" aria-hidden="true" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" aria-hidden="true" />
              Copy
            </>
          )}
        </button>
      </div>
      <p className="text-sm leading-[1.7] text-foreground">{text}</p>
    </div>
  );
}

/**
 * Dual-mode bilingual tutor connected to `POST /api/tutor/chat` (strict camelCase,
 * Zero-PII) with integrated 30-second voice doubt transcription.
 */
export function TutorPanel({
  bundle,
  readingLevel,
  isOnline,
  cooldownRemaining,
  onApiError,
  onRequestReupload,
}: TutorPanelProps) {
  const [mode, setMode] = useState<TutorMode>("socratic");
  const [input, setInput] = useState("");
  const [detectedLang, setDetectedLang] = useState<string | null>(null);
  const [messages, setMessages] = useState<TutorMessageEntry[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [chapterNotIndexed, setChapterNotIndexed] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [selectedCitation, setSelectedCitation] =
    useState<SourceCitation | null>(null);

  const starterPrompts = getStarterPrompts(bundle.subject, mode);

  const handleTranscriptReady = (
    transcript: string,
    detectedLanguage?: string
  ) => {
    setInput(transcript);
    setDetectedLang(detectedLanguage ?? "hi-IN");
    setLocalError(null);
  };

  const handleSubmit = async (e?: React.FormEvent<HTMLFormElement>) => {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;

    if (!isOnline) {
      setLocalError(
        "The live tutor requires internet access. Cached notes, examples, quiz, and audio still work offline."
      );
      return;
    }
    if (cooldownRemaining > 0) {
      setLocalError(
        `Rate limit cooldown active. Please retry in ${cooldownRemaining}s.`
      );
      return;
    }

    setLocalError(null);
    setChapterNotIndexed(false);
    setIsSending(true);
    onApiError?.(null);

    const historyTurns: ChatTurn[] = messages
      .filter((entry) => entry.mode === mode)
      .slice(-MAX_HISTORY_TURNS)
      .map((entry) => ({
        role: entry.role,
        content: entry.content,
      }));

    const userEntry: TutorMessageEntry = {
      id: `u-${Date.now()}`,
      role: "user",
      mode,
      content: trimmed,
    };

    setMessages((prev) => [...prev, userEntry]);
    setInput("");
    setDetectedLang(null);

    try {
      const response = await sendTutorChat({
        chapterId: bundle.chapterId,
        mode,
        message: trimmed,
        readingLevel,
        history: historyTurns,
      });

      const assistantEntry: TutorMessageEntry = {
        id: `a-${Date.now()}`,
        role: "assistant",
        mode,
        content: response.reply,
        response,
      };
      setMessages((prev) => [...prev, assistantEntry]);
    } catch (err) {
      if (err instanceof ApiClientError) {
        onApiError?.(err);
        if (err.status === 404 && err.errorCode === "CHAPTER_NOT_INDEXED") {
          setChapterNotIndexed(true);
        } else {
          setLocalError(err.message);
        }
      } else {
        setLocalError("Could not reach the tutor right now. Please try again.");
      }
      // Restore draft message so the student doesn't lose their question.
      setInput(trimmed);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <section
      id="tutor-panel"
      aria-label="Dual-mode bilingual tutor"
      className="flex flex-col rounded-xl border border-border bg-surface shadow-xs"
    >
      {/* Header + mode switcher */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4 sm:px-6">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
            <h2 className="heading-devanagari text-lg font-semibold text-foreground">
              BhashaSetu Tutor
            </h2>
          </div>
          <p className="text-xs text-muted-foreground">
            Grounded strictly in{" "}
            <span className="font-medium text-foreground">{bundle.title}</span>{" "}
            · Zero-PII
          </p>
        </div>

        <div
          role="group"
          aria-label="Tutor mode"
          className="flex rounded-lg border border-border bg-surface-muted p-1"
        >
          <button
            type="button"
            id="tutor-mode-socratic"
            onClick={() => setMode("socratic")}
            aria-pressed={mode === "socratic"}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              mode === "socratic"
                ? "bg-surface text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            Socratic Tutor
          </button>
          <button
            type="button"
            id="tutor-mode-exam-coach"
            onClick={() => setMode("exam_coach")}
            aria-pressed={mode === "exam_coach"}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              mode === "exam_coach"
                ? "bg-surface text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Exam Coach
          </button>
        </div>
      </header>

      <div className="space-y-4 px-5 py-5 sm:px-6">
        {/* 404 CHAPTER_NOT_INDEXED recovery notice */}
        {chapterNotIndexed && (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-700/80 dark:bg-amber-950/50 dark:text-amber-100"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300"
                aria-hidden="true"
              />
              <div className="space-y-0.5 leading-[1.6]">
                <p className="font-semibold">
                  Live index expired on server (CHAPTER_NOT_INDEXED)
                </p>
                <p className="text-xs text-amber-900/90 dark:text-amber-200/90">
                  This chapter&apos;s server search index is no longer in memory
                  (common after a backend restart on custom PDF uploads). Your
                  cached IndexedDB notes, examples, quiz, and audio remain safe
                  and usable offline. Re-upload the PDF to restore live tutoring.
                </p>
              </div>
            </div>
            {onRequestReupload && (
              <button
                type="button"
                onClick={onRequestReupload}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-800 px-3 py-2 text-xs font-medium text-white transition-opacity hover:opacity-90 dark:bg-amber-300 dark:text-amber-950"
              >
                <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                Re-upload PDF
              </button>
            )}
          </div>
        )}

        {/* Active citation verification bar */}
        {selectedCitation && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/35 bg-accent-soft/65 px-3.5 py-2 text-xs text-foreground"
          >
            <span className="leading-[1.6]">
              <strong className="text-accent">Citation:</strong> Section{" "}
              <span className="font-mono font-medium">
                {selectedCitation.section}
              </span>{" "}
              ·{" "}
              <span className="font-mono font-medium">
                Page {selectedCitation.page}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setSelectedCitation(null)}
              className="font-medium text-accent underline underline-offset-2"
            >
              Close
            </button>
          </div>
        )}

        {/* Conversation history */}
        <div className="space-y-4">
          {messages.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-background p-4">
              <p className="prose-devanagari text-sm leading-[1.7] text-muted-foreground">
                {mode === "socratic"
                  ? "Ask a Hindi, English, or Hinglish doubt (by typing or voice) to get guided hints grounded in this chapter."
                  : "Write or speak your exam answer in English/Hinglish to receive a 5-point rubric score, locked STEM term check, Hindi feedback, and an improved answer."}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {starterPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => setInput(prompt)}
                    className="rounded-full border border-border bg-surface px-3 py-1 text-left text-xs text-foreground transition-colors hover:border-accent/60 hover:text-accent"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((entry) => {
              if (entry.role === "user") {
                return (
                  <div key={entry.id} className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-foreground px-4 py-2.5 text-sm text-background">
                      <p className="mb-0.5 font-mono text-[10px] uppercase opacity-70">
                        {entry.mode === "exam_coach"
                          ? "Your Exam Answer"
                          : "Your Doubt"}
                      </p>
                      <p className="prose-devanagari leading-[1.7] whitespace-pre-wrap">
                        {entry.content}
                      </p>
                    </div>
                  </div>
                );
              }

              const resp = entry.response;
              const isLowConfidence = Boolean(resp?.lowConfidence);
              const coach = resp?.examCoachFeedback ?? null;
              const citations =
                !isLowConfidence && resp?.citations ? resp.citations : [];

              return (
                <div
                  key={entry.id}
                  className="space-y-3 rounded-xl border border-border bg-background p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold tracking-wide text-accent uppercase">
                      {entry.mode === "exam_coach"
                        ? "Exam Coach Feedback"
                        : "Socratic Tutor"}
                    </span>
                    {coach && (
                      <span className="rounded-full bg-accent-soft px-2.5 py-0.5 font-mono text-xs font-semibold text-accent">
                        {coach.scoreOutOf5} / 5
                      </span>
                    )}
                  </div>

                  {isLowConfidence && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-950 dark:border-amber-700/80 dark:bg-amber-950/50 dark:text-amber-100"
                    >
                      <AlertTriangle
                        className="mt-1 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300"
                        aria-hidden="true"
                      />
                      <p className="prose-devanagari leading-[1.7]">
                        {resp?.teacherNotice || FALLBACK_TEACHER_NOTICE}
                      </p>
                    </div>
                  )}

                  {coach ? (
                    <div className="space-y-4">
                      {/* 5-point visual score bar */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span>Exam rubric score</span>
                          <span className="font-mono font-semibold text-foreground">
                            {coach.scoreOutOf5} / 5
                          </span>
                        </div>
                        <div className="grid grid-cols-5 gap-1.5">
                          {[1, 2, 3, 4, 5].map((point) => (
                            <div
                              key={point}
                              className={`h-2 rounded-full ${
                                point <= coach.scoreOutOf5
                                  ? "bg-accent"
                                  : "bg-surface-muted"
                              }`}
                            />
                          ))}
                        </div>
                      </div>

                      {/* Used & Missing locked STEM terms */}
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5 rounded-lg border border-emerald-200/80 bg-emerald-50/60 p-3 dark:border-emerald-900/60 dark:bg-emerald-950/30">
                          <p className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-emerald-800 uppercase dark:text-emerald-300">
                            <CheckCircle2
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Used Terms ({coach.usedTerms.length})
                          </p>
                          {coach.usedTerms.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {coach.usedTerms.map((term) => (
                                <span
                                  key={`used-${term}`}
                                  className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-950 dark:bg-emerald-900/60 dark:text-emerald-100"
                                >
                                  {term}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              No locked chapter terms detected yet.
                            </p>
                          )}
                        </div>

                        <div className="space-y-1.5 rounded-lg border border-amber-200/80 bg-amber-50/60 p-3 dark:border-amber-900/60 dark:bg-amber-950/30">
                          <p className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-amber-800 uppercase dark:text-amber-300">
                            <XCircle
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Missing Terms ({coach.missingTerms.length})
                          </p>
                          {coach.missingTerms.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {coach.missingTerms.map((term) => (
                                <span
                                  key={`missing-${term}`}
                                  className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-950 dark:bg-amber-900/60 dark:text-amber-100"
                                >
                                  {term}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              Great — no missing key terms flagged.
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <p className="font-mono text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                          Hindi Feedback
                        </p>
                        <RichStemText
                          content={coach.hindiFeedback}
                          className="text-sm text-foreground"
                        />
                      </div>

                      <ImprovedAnswerBlock text={coach.improvedEnglishAnswer} />
                    </div>
                  ) : (
                    <RichStemText
                      content={entry.content}
                      className="text-[0.98rem] text-foreground"
                    />
                  )}

                  {citations.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
                      <span className="mr-1 font-mono text-[10px] text-muted-foreground uppercase">
                        Sources:
                      </span>
                      {citations.map((cit, cIdx) => (
                        <button
                          key={`${entry.id}-cit-${cIdx}`}
                          type="button"
                          onClick={() => setSelectedCitation(cit)}
                          className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-muted px-2.5 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-accent/50 hover:text-foreground"
                        >
                          <FileText className="h-3 w-3" aria-hidden="true" />
                          <span className="max-w-[180px] truncate">
                            {cit.section}
                          </span>
                          <span>· Page {cit.page}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {isSending && (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-background px-4 py-3 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
              {mode === "exam_coach"
                ? "Evaluating your answer against chapter rubric..."
                : "Thinking through chapter notes..."}
            </div>
          )}
        </div>

        {/* Composer + 30s Voice Doubt Recorder */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-3 border-t border-border pt-4"
        >
          <VoiceDoubtRecorder
            chapterId={bundle.chapterId}
            isOnline={isOnline}
            cooldownRemaining={cooldownRemaining}
            disabled={isSending}
            onTranscriptReady={handleTranscriptReady}
            onApiError={onApiError}
          />

          {!isOnline && (
            <p className="inline-flex items-center gap-1.5 text-xs text-amber-800 dark:text-amber-300">
              <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
              Offline — reconnect to send live tutor questions.
            </p>
          )}

          {localError && (
            <p
              role="alert"
              className="rounded-lg border border-red-300/80 bg-red-50 px-3 py-2 text-xs leading-[1.55] text-red-900 dark:border-red-800/70 dark:bg-red-950/45 dark:text-red-100"
            >
              {localError}
            </p>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="tutor-message-input"
                className="text-xs font-medium text-foreground"
              >
                {mode === "exam_coach"
                  ? "Your exam answer (review voice transcript before submitting)"
                  : "Ask a doubt in Hindi, English, or Hinglish"}
              </label>
              {detectedLang && (
                <span className="rounded bg-accent-soft px-2 py-0.5 font-mono text-[10px] font-medium text-accent">
                  Voice: {detectedLang}
                </span>
              )}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <textarea
                id="tutor-message-input"
                rows={3}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSubmit();
                  }
                }}
                placeholder={
                  mode === "exam_coach"
                    ? "Type or record your answer to get scored out of 5..."
                    : "e.g. recursion में base case क्यों ज़रूरी है?"
                }
                disabled={isSending}
                className="prose-devanagari min-h-[84px] flex-1 resize-y rounded-lg border border-border bg-background px-3.5 py-2.5 text-sm leading-[1.7] text-foreground focus:border-accent focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={
                  isSending ||
                  !input.trim() ||
                  !isOnline ||
                  cooldownRemaining > 0
                }
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 dark:text-zinc-950"
              >
                {isSending ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="h-4 w-4" aria-hidden="true" />
                )}
                <span>
                  {cooldownRemaining > 0
                    ? `${cooldownRemaining}s`
                    : mode === "exam_coach"
                      ? "Evaluate"
                      : "Send"}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </section>
  );
}
