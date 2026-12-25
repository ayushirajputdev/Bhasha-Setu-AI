"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  CheckCircle2,
  Download,
  FileText,
  FlaskConical,
  HelpCircle,
  Loader2,
  RotateCcw,
  Search,
  XCircle,
} from "lucide-react";
import { RichStemText } from "@/components/RichStemText";
import {
  formatBytes,
  getQuizProgress,
  getStudyProgress,
  saveQuizProgress,
  saveStudyProgress,
  type ChapterQuizProgress,
} from "@/lib/offlineStore";
import {
  OFFLINE_BUDGET_BYTES,
  type BloomLevel,
  type ChapterBundle,
  type SourceCitation,
  type SummaryBlock,
} from "@/types/contract";

type ReaderTab = "summary" | "examples" | "quiz" | "glossary";

const FALLBACK_TEACHER_NOTICE =
  "Uncertain from uploaded notes — check with your teacher. / यह जानकारी अपलोड किए गए नोट्स से पूरी तरह स्पष्ट नहीं है — कृपया अपने शिक्षक से पुष्टि करें।";

const OPTION_LETTERS = ["A", "B", "C", "D", "E", "F"];

type SummaryBlockWithNotice = SummaryBlock & {
  teacherNotice?: string | null;
};

export interface ChapterReaderProps {
  bundle: ChapterBundle;
  isCachedOffline: boolean;
  cachedTotalBytes?: number | null;
  isSavingOffline?: boolean;
  isOnline: boolean;
  onSaveOffline?: (bundle: ChapterBundle) => void;
}

function getBloomBadgeStyle(level: BloomLevel): string {
  switch (level) {
    case "Remember":
      return "bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-200";
    case "Understand":
      return "bg-teal-100 text-teal-900 dark:bg-teal-950/60 dark:text-teal-200";
    case "Apply":
      return "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200";
  }
}

function formatReadingLevel(level: ChapterBundle["readingLevel"]): string {
  switch (level) {
    case "beginner":
      return "Beginner";
    case "intermediate":
      return "Intermediate";
    case "exam_ready":
      return "Exam Ready";
  }
}

function CitationBadge({
  citation,
  isSelected,
  onClick,
}: {
  citation: SourceCitation;
  isSelected: boolean;
  onClick: (citation: SourceCitation) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onClick(citation)}
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] transition-colors ${
        isSelected
          ? "border-accent bg-accent-soft text-accent"
          : "border-border bg-surface-muted text-muted-foreground hover:border-accent/50 hover:text-foreground"
      }`}
    >
      <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="truncate max-w-[200px]">{citation.section}</span>
      <span>· Page {citation.page}</span>
    </button>
  );
}

/**
 * Bilingual Study Reader for a BhashaSetu AI `ChapterBundle`:
 * - `summaryBlocks` with citations & `lowConfidence` teacher warning banners
 * - `workedExamples` with KaTeX math & fenced code blocks
 * - `literalComparison` 1-tap toggle
 * - `lockedGlossary` searchable term/cue table
 * - Interactive Bloom MCQs supporting 2 to 6 options with Zero-PII local persistence
 */
export function ChapterReader({
  bundle,
  isCachedOffline,
  cachedTotalBytes,
  isSavingOffline = false,
  isOnline,
  onSaveOffline,
}: ChapterReaderProps) {
  const [activeTab, setActiveTab] = useState<ReaderTab>("summary");
  const [showComparison, setShowComparison] = useState(false);
  const [selectedCitation, setSelectedCitation] =
    useState<SourceCitation | null>(null);
  const [glossaryQuery, setGlossaryQuery] = useState("");
  const [answers, setAnswers] = useState<Record<string, number>>({});

  // Restore Zero-PII local quiz & tab progress when mounting a chapter.
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const [quizProg, studyProg] = await Promise.all([
          getQuizProgress(bundle.chapterId),
          getStudyProgress(bundle.chapterId),
        ]);
        if (cancelled) return;
        setAnswers(quizProg?.answers ?? {});
        if (
          studyProg?.lastTab === "summary" ||
          studyProg?.lastTab === "examples" ||
          studyProg?.lastTab === "quiz" ||
          studyProg?.lastTab === "glossary"
        ) {
          setActiveTab(studyProg.lastTab);
        } else {
          setActiveTab("summary");
        }
      } catch {
        if (!cancelled) {
          setAnswers({});
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bundle.chapterId]);

  const handleTabChange = (tab: ReaderTab) => {
    setActiveTab(tab);
    void saveStudyProgress({
      chapterId: bundle.chapterId,
      lastTab: tab,
      completedSummaryIndices: [],
      completedExampleIndices: [],
      audioPositionSec: 0,
      updatedAt: new Date().toISOString(),
    }).catch(() => {});
  };

  const handleCitationClick = (citation: SourceCitation) => {
    setSelectedCitation((prev) =>
      prev &&
      prev.section === citation.section &&
      prev.page === citation.page
        ? null
        : citation
    );
  };

  const handleSelectOption = (questionIndex: number, optionIndex: number) => {
    const nextAnswers: Record<string, number> = {
      ...answers,
      [String(questionIndex)]: optionIndex,
    };
    setAnswers(nextAnswers);

    const correctCount = bundle.quiz.reduce((acc, q, idx) => {
      return nextAnswers[String(idx)] === q.correctIndex ? acc + 1 : acc;
    }, 0);

    const progress: ChapterQuizProgress = {
      chapterId: bundle.chapterId,
      answers: nextAnswers,
      correctCount,
      totalQuestions: bundle.quiz.length,
      completed: Object.keys(nextAnswers).length >= bundle.quiz.length,
      updatedAt: new Date().toISOString(),
    };
    void saveQuizProgress(progress).catch(() => {});
  };

  const handleResetQuiz = () => {
    setAnswers({});
    void saveQuizProgress({
      chapterId: bundle.chapterId,
      answers: {},
      correctCount: 0,
      totalQuestions: bundle.quiz.length,
      completed: false,
      updatedAt: new Date().toISOString(),
    }).catch(() => {});
  };

  const filteredGlossary = useMemo(() => {
    const q = glossaryQuery.trim().toLowerCase();
    if (!q) return bundle.lockedGlossary;
    return bundle.lockedGlossary.filter(
      (item) =>
        item.term.toLowerCase().includes(q) ||
        item.hindiCue.toLowerCase().includes(q) ||
        String(item.page) === q
    );
  }, [bundle.lockedGlossary, glossaryQuery]);

  const quizStats = useMemo(() => {
    const answeredCount = bundle.quiz.filter(
      (_, idx) => answers[String(idx)] !== undefined
    ).length;
    const correctCount = bundle.quiz.reduce((acc, q, idx) => {
      return answers[String(idx)] === q.correctIndex ? acc + 1 : acc;
    }, 0);
    return { answeredCount, correctCount, total: bundle.quiz.length };
  }, [answers, bundle.quiz]);

  const displayedBytes = cachedTotalBytes ?? bundle.totalBundleBytes;
  const budgetPct = Math.min(
    100,
    Math.round((displayedBytes / OFFLINE_BUDGET_BYTES) * 1000) / 10
  );

  return (
    <section
      aria-label={bundle.title}
      className="flex flex-col rounded-xl border border-border bg-surface shadow-xs"
    >
      {/* Chapter header */}
      <header className="border-b border-border px-5 py-5 sm:px-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded bg-surface-muted px-2 py-0.5 font-mono font-semibold text-foreground">
                {bundle.subject}
              </span>
              <span className="rounded bg-surface-muted px-2 py-0.5 text-muted-foreground">
                {formatReadingLevel(bundle.readingLevel)}
              </span>
              <span className="font-mono text-muted-foreground">
                {formatBytes(displayedBytes)} /{" "}
                {formatBytes(OFFLINE_BUDGET_BYTES)} ({budgetPct}%)
              </span>
              {isCachedOffline && (
                <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 font-mono text-[11px] font-medium text-accent">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  Saved Offline
                </span>
              )}
            </div>

            <h1 className="heading-devanagari text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              {bundle.title}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              id="toggle-literal-comparison"
              onClick={() => setShowComparison((prev) => !prev)}
              aria-expanded={showComparison}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                showComparison
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-border bg-background text-foreground hover:border-accent/50"
              }`}
            >
              <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
              Literal Translate vs. BhashaSetu
            </button>

            {!isCachedOffline && onSaveOffline && (
              <button
                type="button"
                onClick={() => onSaveOffline(bundle)}
                disabled={isSavingOffline || !isOnline}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-2 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50 dark:text-zinc-950"
              >
                {isSavingOffline ? (
                  <>
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                    Saving...
                  </>
                ) : (
                  <>
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Save Offline
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* 1-tap Literal Comparison panel */}
        {showComparison && (
          <div className="mt-5 grid grid-cols-1 gap-3 rounded-xl border border-border bg-surface-muted/70 p-4 md:grid-cols-3">
            <div className="space-y-1.5 rounded-lg bg-surface p-3.5">
              <p className="font-mono text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                English Original
              </p>
              <p className="text-sm leading-[1.7] text-foreground">
                {bundle.literalComparison.englishOriginal}
              </p>
            </div>
            <div className="space-y-1.5 rounded-lg border border-red-200/80 bg-red-50/70 p-3.5 dark:border-red-900/60 dark:bg-red-950/35">
              <p className="font-mono text-[11px] font-semibold tracking-wide text-red-800 uppercase dark:text-red-300">
                Literal Hindi Translation
              </p>
              <p className="prose-devanagari text-sm leading-[1.75] text-red-950 dark:text-red-100">
                {bundle.literalComparison.literalHindiBad}
              </p>
            </div>
            <div className="space-y-1.5 rounded-lg border border-accent/40 bg-accent-soft/75 p-3.5">
              <p className="font-mono text-[11px] font-semibold tracking-wide text-accent uppercase">
                BhashaSetu Code-Mixed
              </p>
              <RichStemText
                content={bundle.literalComparison.bhashaSetuCodeMixed}
                className="text-sm text-foreground"
              />
            </div>
          </div>
        )}

        {/* Active citation verification bar */}
        {selectedCitation && (
          <div
            role="status"
            className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/35 bg-accent-soft/65 px-3.5 py-2 text-xs text-foreground"
          >
            <span className="leading-[1.6]">
              <strong className="text-accent">Source Verification:</strong>{" "}
              Open section{" "}
              <span className="font-mono font-medium">
                {selectedCitation.section}
              </span>{" "}
              on{" "}
              <span className="font-mono font-medium">
                Page {selectedCitation.page}
              </span>{" "}
              in the original PDF to cross-check this explanation.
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

        {/* Navigation tabs */}
        <nav
          aria-label="Chapter study sections"
          className="mt-5 flex flex-wrap gap-1.5"
        >
          {(
            [
              {
                id: "summary",
                label: "Summary",
                count: bundle.summaryBlocks.length,
                Icon: BookOpen,
              },
              {
                id: "examples",
                label: "Worked Examples",
                count: bundle.workedExamples.length,
                Icon: FlaskConical,
              },
              {
                id: "quiz",
                label: "Bloom Quiz",
                count: bundle.quiz.length,
                Icon: HelpCircle,
              },
              {
                id: "glossary",
                label: "Glossary",
                count: bundle.lockedGlossary.length,
                Icon: FileText,
              },
            ] as const
          ).map(({ id, label, count, Icon }) => {
            const selected = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                id={`reader-tab-${id}`}
                onClick={() => handleTabChange(id)}
                aria-current={selected ? "page" : undefined}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
                  selected
                    ? "bg-foreground text-background"
                    : "bg-surface-muted text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{label}</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[11px] ${
                    selected
                      ? "bg-background/20 text-background"
                      : "bg-background text-muted-foreground"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* Section Body */}
      <div className="px-5 py-6 sm:px-7">
        {/* Summary Blocks */}
        {activeTab === "summary" && (
          <div className="space-y-6">
            {bundle.summaryBlocks.map((rawBlock, index) => {
              const block = rawBlock as SummaryBlockWithNotice;
              const isCitationSelected =
                selectedCitation?.section === block.sourceCitation.section &&
                selectedCitation?.page === block.sourceCitation.page;

              return (
                <article
                  key={`${block.heading}-${index}`}
                  className="space-y-3 border-b border-border pb-6 last:border-b-0 last:pb-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="heading-devanagari text-xl font-semibold text-foreground">
                      {block.heading}
                    </h2>
                    <CitationBadge
                      citation={block.sourceCitation}
                      isSelected={isCitationSelected}
                      onClick={handleCitationClick}
                    />
                  </div>

                  {block.lowConfidence && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-950 dark:border-amber-700/80 dark:bg-amber-950/50 dark:text-amber-100"
                    >
                      <AlertTriangle
                        className="mt-1 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300"
                        aria-hidden="true"
                      />
                      <p className="prose-devanagari leading-[1.7]">
                        {block.teacherNotice || FALLBACK_TEACHER_NOTICE}
                      </p>
                    </div>
                  )}

                  <RichStemText
                    content={block.codeMixedBody}
                    className="text-[1.02rem] text-foreground"
                  />
                </article>
              );
            })}
          </div>
        )}

        {/* Worked Examples */}
        {activeTab === "examples" && (
          <div className="space-y-6">
            {bundle.workedExamples.map((example, idx) => {
              const isCitationSelected =
                selectedCitation?.section === example.sourceCitation.section &&
                selectedCitation?.page === example.sourceCitation.page;

              return (
                <article
                  key={`example-${idx}`}
                  className="space-y-4 rounded-xl border border-border bg-background p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold tracking-wide text-accent uppercase">
                      Example {idx + 1}
                    </span>
                    <CitationBadge
                      citation={example.sourceCitation}
                      isSelected={isCitationSelected}
                      onClick={handleCitationClick}
                    />
                  </div>

                  <div className="text-[1.02rem] font-medium text-foreground">
                    <RichStemText content={example.problem} />
                  </div>

                  <ol className="space-y-3 border-l-2 border-border pl-4">
                    {example.steps.map((step, stepIdx) => (
                      <li
                        key={`step-${idx}-${stepIdx}`}
                        className="relative text-[0.98rem] text-foreground"
                      >
                        <div className="mb-0.5 font-mono text-[11px] font-medium text-muted-foreground">
                          Step {stepIdx + 1}
                        </div>
                        <RichStemText content={step} />
                      </li>
                    ))}
                  </ol>

                  <div className="rounded-lg border border-accent/35 bg-accent-soft/65 px-4 py-3 text-sm text-foreground">
                    <span className="mr-2 font-mono text-xs font-semibold tracking-wide text-accent uppercase">
                      Final Answer:
                    </span>
                    <RichStemText content={example.finalAnswer} inline />
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Interactive Bloom MCQs (supports 2 to 6 options dynamically) */}
        {activeTab === "quiz" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-surface-muted px-4 py-3">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-foreground">
                  Score:{" "}
                  <span className="font-mono font-semibold text-accent">
                    {quizStats.correctCount} / {quizStats.total}
                  </span>{" "}
                  <span className="text-xs text-muted-foreground">
                    ({quizStats.answeredCount} answered · saved on device)
                  </span>
                </p>
              </div>
              {quizStats.answeredCount > 0 && (
                <button
                  type="button"
                  onClick={handleResetQuiz}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Reset Quiz
                </button>
              )}
            </div>

            {bundle.quiz.map((question, qIdx) => {
              const selectedIdx = answers[String(qIdx)];
              const hasAnswered = selectedIdx !== undefined;
              const isCorrect = selectedIdx === question.correctIndex;

              return (
                <article
                  key={`quiz-${qIdx}`}
                  className="space-y-4 rounded-xl border border-border bg-background p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-muted-foreground">
                      Question {qIdx + 1} · {question.options.length} options
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium ${getBloomBadgeStyle(
                        question.bloomLevel
                      )}`}
                    >
                      {question.bloomLevel}
                    </span>
                  </div>

                  <div className="text-[1.02rem] font-medium text-foreground">
                    <RichStemText content={question.question} />
                  </div>

                  <div
                    role="radiogroup"
                    aria-label={`Options for question ${qIdx + 1}`}
                    className="grid grid-cols-1 gap-2"
                  >
                    {question.options.map((option, optIdx) => {
                      const letter =
                        OPTION_LETTERS[optIdx] ?? String(optIdx + 1);
                      const isPicked = selectedIdx === optIdx;
                      const isRightOption = optIdx === question.correctIndex;

                      let optionClasses =
                        "border-border bg-surface text-foreground hover:border-accent/60";
                      if (hasAnswered) {
                        if (isRightOption) {
                          optionClasses =
                            "border-emerald-500 bg-emerald-50 text-emerald-950 dark:border-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-100";
                        } else if (isPicked && !isRightOption) {
                          optionClasses =
                            "border-red-400 bg-red-50 text-red-950 dark:border-red-700 dark:bg-red-950/50 dark:text-red-100";
                        } else {
                          optionClasses =
                            "border-border bg-surface/60 text-muted-foreground";
                        }
                      }

                      return (
                        <button
                          key={`q-${qIdx}-opt-${optIdx}`}
                          type="button"
                          role="radio"
                          aria-checked={isPicked}
                          onClick={() => handleSelectOption(qIdx, optIdx)}
                          className={`flex items-start gap-3 rounded-lg border px-3.5 py-2.5 text-left text-sm transition-colors ${optionClasses}`}
                        >
                          <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-current/25 font-mono text-xs font-semibold">
                            {letter}
                          </span>
                          <span className="prose-devanagari flex-1 leading-[1.7]">
                            <RichStemText content={option} inline />
                          </span>
                          {hasAnswered && isRightOption && (
                            <CheckCircle2
                              className="mt-1 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                              aria-hidden="true"
                            />
                          )}
                          {hasAnswered && isPicked && !isRightOption && (
                            <XCircle
                              className="mt-1 h-4 w-4 shrink-0 text-red-600 dark:text-red-400"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {hasAnswered && (
                    <div
                      className={`rounded-lg border px-4 py-3 text-sm ${
                        isCorrect
                          ? "border-emerald-300/80 bg-emerald-50/70 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/35 dark:text-emerald-100"
                          : "border-amber-300/80 bg-amber-50/70 text-amber-950 dark:border-amber-800 dark:bg-amber-950/35 dark:text-amber-100"
                      }`}
                    >
                      <p className="mb-1 font-mono text-xs font-semibold uppercase">
                        {isCorrect ? "Correct!" : "Review Explanation"}
                      </p>
                      <RichStemText content={question.explanationHindi} />
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {/* Locked STEM Glossary */}
        {activeTab === "glossary" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs leading-[1.6] text-muted-foreground">
                STEM terms stay locked in English for exam accuracy, paired with
                natural Hindi cues and textbook page numbers.
              </p>
              <div className="relative w-full sm:w-64">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={glossaryQuery}
                  onChange={(e) => setGlossaryQuery(e.target.value)}
                  placeholder="Search term, Hindi cue, page..."
                  aria-label="Filter locked glossary"
                  className="w-full rounded-lg border border-border bg-background py-1.5 pr-3 pl-8 text-sm text-foreground focus:border-accent focus:outline-none"
                />
              </div>
            </div>

            {filteredGlossary.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No glossary terms match “{glossaryQuery}”.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-border bg-surface-muted text-xs font-medium text-muted-foreground">
                      <th className="px-4 py-2.5">Locked English Term</th>
                      <th className="px-4 py-2.5">Hindi Cue</th>
                      <th className="px-4 py-2.5 text-right">Page</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredGlossary.map((item) => (
                      <tr
                        key={`${item.term}-${item.page}`}
                        className="bg-surface hover:bg-surface-muted/50"
                      >
                        <td className="px-4 py-3 font-medium text-foreground">
                          {item.term}
                        </td>
                        <td className="prose-devanagari px-4 py-3 leading-[1.7] text-foreground">
                          {item.hindiCue}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              handleCitationClick({
                                section: item.term,
                                page: item.page,
                              })
                            }
                            className="rounded-full border border-border bg-surface-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-accent/50 hover:text-foreground"
                          >
                            p. {item.page}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
