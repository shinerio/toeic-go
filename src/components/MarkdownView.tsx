import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AlertCircle, AlertTriangle, Info, Lightbulb, ShieldAlert, X } from "lucide-react";
import { TOEICRES_BASE } from "../lib/platform";

interface MarkdownViewProps {
  content: string;
  compact?: boolean;
}

type AlertKind = "NOTE" | "TIP" | "IMPORTANT" | "WARNING" | "CAUTION";

const ALERT_META: Record<
  AlertKind,
  { label: string; color: string; bg: string; border: string; icon: typeof Info }
> = {
  NOTE: {
    label: "说明",
    color: "#93c5fd",
    bg: "rgba(147, 197, 253, 0.08)",
    border: "rgba(147, 197, 253, 0.32)",
    icon: Info,
  },
  TIP: {
    label: "技巧提示",
    color: "var(--correct-fg)",
    bg: "var(--correct-bg)",
    border: "var(--correct-border)",
    icon: Lightbulb,
  },
  IMPORTANT: {
    label: "核心重点",
    color: "var(--guess-fg)",
    bg: "var(--guess-bg)",
    border: "var(--guess-border)",
    icon: AlertCircle,
  },
  WARNING: {
    label: "易错注意",
    color: "var(--guess-fg)",
    bg: "var(--guess-bg)",
    border: "var(--guess-border)",
    icon: AlertTriangle,
  },
  CAUTION: {
    label: "高危警示",
    color: "var(--wrong-fg)",
    bg: "var(--wrong-bg)",
    border: "var(--wrong-border)",
    icon: ShieldAlert,
  },
};

function resolveLocalImageSrc(src?: string): string {
  if (!src) return "";
  // Rewrite `images/foo.png` or `TOEIC_精读解析包/images/foo.png` to our custom disk protocol
  const m = src.match(/(?:^|\/)images\/([^/?#]+\.(?:png|jpg|jpeg|webp))$/i);
  if (m) {
    return `${TOEICRES_BASE}/images/${m[1]}`;
  }
  return src;
}

function extractLeadingAlert(children: React.ReactNode): {
  kind: AlertKind;
  rest: React.ReactNode;
} | null {
  const arr = React.Children.toArray(children);
  const firstIdx = arr.findIndex((c) => !(typeof c === "string" && c.trim() === ""));
  if (firstIdx < 0) return null;

  const first = arr[firstIdx];
  if (!React.isValidElement<{ children?: React.ReactNode }>(first) || first.type !== "p") {
    return null;
  }

  const pChildren = React.Children.toArray(first.props.children);
  if (pChildren.length === 0 || typeof pChildren[0] !== "string") {
    return null;
  }

  const m = pChildren[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*\r?\n?/i);
  if (!m) return null;

  const kind = m[1].toUpperCase() as AlertKind;
  const remainderStr = pChildren[0].slice(m[0].length);
  const newPChildren = [
    ...(remainderStr ? [remainderStr] : []),
    ...pChildren.slice(1),
  ];

  const restNodes = [
    ...(newPChildren.length > 0
      ? [React.cloneElement(first, { key: "alert-first-p" }, newPChildren)]
      : []),
    ...arr.slice(firstIdx + 1),
  ];

  return { kind, rest: restNodes };
}

export function MarkdownView({ content, compact = false }: MarkdownViewProps) {
  const [zoomSrc, setZoomSrc] = useState<{ src: string; alt: string } | null>(null);

  return (
    <>
      <div className={`md-prose selectable-text ${compact ? "md-prose-compact" : ""}`}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            blockquote({ children }) {
              const alert = extractLeadingAlert(children);
              if (!alert) {
                return <blockquote>{children}</blockquote>;
              }
              const meta = ALERT_META[alert.kind];
              const Icon = meta.icon;
              return (
                <div
                  style={{
                    backgroundColor: meta.bg,
                    borderColor: meta.border,
                    borderLeftColor: meta.color,
                  }}
                  className="my-3.5 rounded-xl border border-l-[3px] px-4 py-3"
                >
                  <div
                    style={{ color: meta.color }}
                    className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold"
                  >
                    <Icon size={14} strokeWidth={1.8} />
                    <span>{meta.label}</span>
                  </div>
                  <div className="space-y-1.5 text-[13.5px] leading-relaxed text-[var(--text-primary)]">
                    {alert.rest}
                  </div>
                </div>
              );
            },
            img({ src, alt }) {
              const resolved = resolveLocalImageSrc(src);
              return (
                <figure className="my-4">
                  <div
                    onClick={() => setZoomSrc({ src: resolved, alt: alt || "" })}
                    className="inline-block max-w-full cursor-zoom-in overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[#f4f3ef] p-1.5 transition-colors hover:border-[var(--border-strong)]"
                    title="点击放大查看原图"
                  >
                    <img
                      src={resolved}
                      alt={alt || ""}
                      loading="lazy"
                      className="block max-h-[520px] max-w-full rounded-lg object-contain"
                    />
                  </div>
                  {alt && (
                    <figcaption className="mt-1.5 text-[12px] text-[var(--text-muted)]">
                      {alt}（点击可放大）
                    </figcaption>
                  )}
                </figure>
              );
            },
          }}
        >
          {content}
        </ReactMarkdown>
      </div>

      {/* Lightbox zoom modal */}
      {zoomSrc && (
        <div
          onClick={() => setZoomSrc(null)}
          className="glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-6"
        >
          <button
            onClick={() => setZoomSrc(null)}
            className="fixed right-6 top-6 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X size={18} />
          </button>
          <img
            src={zoomSrc.src}
            alt={zoomSrc.alt}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] max-w-[92vw] rounded-xl bg-white object-contain p-2 shadow-2xl"
          />
        </div>
      )}
    </>
  );
}
