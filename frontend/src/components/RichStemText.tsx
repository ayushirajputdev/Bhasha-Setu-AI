"use client";

import React, { useMemo, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { Check, Copy } from "lucide-react";

export interface RichStemTextProps {
  content: string;
  className?: string;
  /** Render paragraphs as inline spans (e.g. inside answer labels). */
  inline?: boolean;
}

const REMARK_PLUGINS: NonNullable<
  React.ComponentProps<typeof ReactMarkdown>["remarkPlugins"]
> = [[remarkMath, { singleDollarTextMath: true }]];

const REHYPE_PLUGINS: NonNullable<
  React.ComponentProps<typeof ReactMarkdown>["rehypePlugins"]
> = [[rehypeKatex, { throwOnError: false, strict: false }]];

function extractCodeText(children: React.ReactNode): string {
  if (typeof children === "string") {
    return children;
  }
  if (Array.isArray(children)) {
    return children.map(extractCodeText).join("");
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(children)) {
    return extractCodeText(children.props.children);
  }
  return "";
}

function FencedCodeBlock({
  language,
  code,
}: {
  language: string;
  code: string;
}) {
  const [copied, setCopied] = useState(false);
  const trimmedCode = code.replace(/\n$/, "");

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(trimmedCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API can be unavailable in restricted contexts.
    }
  };

  return (
    <div className="my-4 overflow-hidden rounded-lg border border-border bg-surface-muted/80">
      <div className="flex items-center justify-between border-b border-border bg-surface-muted px-3 py-1.5">
        <span className="font-mono text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
          {language || "code"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={`Copy ${language || "code"} snippet`}
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-surface hover:text-foreground"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-accent" aria-hidden="true" />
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
      <pre className="overflow-x-auto p-3.5 font-mono text-[0.875rem] leading-[1.65] text-foreground">
        <code className="font-mono">{trimmedCode}</code>
      </pre>
    </div>
  );
}

/**
 * Renders Devanagari Hindi + inline Latin STEM prose, KaTeX `$...$` / `$$...$$`
 * math, and fenced code blocks (C, Python, pseudocode, etc.) with generous
 * line-height so Hindi matras and STEM symbols never clip.
 */
export function RichStemText({
  content,
  className = "",
  inline = false,
}: RichStemTextProps) {
  const components = useMemo<Components>(
    () => ({
      p({ children }) {
        if (inline) {
          return (
            <span className="leading-[1.75] break-words">{children}</span>
          );
        }
        return (
          <p className="my-2 leading-[1.75] break-words first:mt-0 last:mb-0">
            {children}
          </p>
        );
      },
      ul({ children }) {
        return (
          <ul className="my-2.5 list-disc space-y-1.5 pl-5 leading-[1.75]">
            {children}
          </ul>
        );
      },
      ol({ children }) {
        return (
          <ol className="my-2.5 list-decimal space-y-1.5 pl-5 leading-[1.75]">
            {children}
          </ol>
        );
      },
      li({ children }) {
        return <li className="leading-[1.75] overflow-visible">{children}</li>;
      },
      strong({ children }) {
        return (
          <strong className="font-semibold text-foreground">{children}</strong>
        );
      },
      blockquote({ children }) {
        return (
          <blockquote className="my-3 rounded-r-md border-l-2 border-accent/60 bg-accent-soft/50 px-3.5 py-2 leading-[1.75] text-foreground">
            {children}
          </blockquote>
        );
      },
      pre({ children }) {
        // Detect fenced code blocks rendered as <pre><code class="language-...">
        const childArray = React.Children.toArray(children);
        const firstChild = childArray[0];
        if (
          React.isValidElement<{
            className?: string;
            children?: React.ReactNode;
          }>(firstChild)
        ) {
          const codeClass = firstChild.props.className ?? "";
          const match = /language-([^\s]+)/.exec(codeClass);
          const language = match ? match[1] : "";
          const codeText = extractCodeText(firstChild.props.children);
          return <FencedCodeBlock language={language} code={codeText} />;
        }
        return (
          <pre className="my-3 overflow-x-auto rounded-lg border border-border bg-surface-muted p-3.5 font-mono text-[0.875rem] leading-[1.65]">
            {children}
          </pre>
        );
      },
      code({ className: codeClass, children, ...props }) {
        const isBlock = Boolean(codeClass && /language-/.test(codeClass));
        if (isBlock) {
          return (
            <code className={codeClass} {...props}>
              {children}
            </code>
          );
        }
        return (
          <code
            className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[0.88em] text-foreground"
            {...props}
          >
            {children}
          </code>
        );
      },
      a({ href, children }) {
        return (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-accent underline decoration-accent/40 underline-offset-4 hover:decoration-accent"
          >
            {children}
          </a>
        );
      },
    }),
    [inline]
  );

  const Wrapper = inline ? "span" : "div";

  return (
    <Wrapper
      className={`prose-devanagari overflow-visible leading-[1.75] ${className}`.trim()}
    >
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </Wrapper>
  );
}
