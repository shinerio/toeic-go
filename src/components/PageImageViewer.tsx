import { useState } from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { pageImageUrl } from "../lib/api";
import type { PageImgFilter } from "../lib/types";

interface PageImageViewerProps {
  pages: number[];
  filterMode: PageImgFilter;
  onChangeFilter: (mode: PageImgFilter) => void;
}

const FILTER_LABELS: { id: PageImgFilter; label: string }[] = [
  { id: "dark_invert", label: "暗色护眼" },
  { id: "soft_dim", label: "柔光原图" },
  { id: "original", label: "原色" },
];

export function PageImageViewer({
  pages,
  filterMode,
  onChangeFilter,
}: PageImageViewerProps) {
  const [zoom, setZoom] = useState(100);

  const filterClass =
    filterMode === "dark_invert"
      ? "page-img-dark-invert"
      : filterMode === "soft_dim"
        ? "page-img-soft-dim"
        : "page-img-original";

  if (!pages.length) {
    return (
      <div
        style={{ color: "var(--text-muted)" }}
        className="flex h-full items-center justify-center text-sm"
      >
        暂无对应原书页图
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2 text-[12px]">
        <div className="flex items-center gap-1 rounded-lg bg-[var(--bg-subtle)] p-0.5">
          {FILTER_LABELS.map((f) => {
            const active = filterMode === f.id;
            return (
              <button
                key={f.id}
                onClick={() => onChangeFilter(f.id)}
                style={{
                  backgroundColor: active ? "var(--bg-elevated)" : "transparent",
                  color: active ? "var(--text-primary)" : "var(--text-secondary)",
                }}
                className="rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors"
              >
                {f.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <span style={{ color: "var(--text-muted)" }} className="font-mono-num mr-1">
            P.{pages.join(", ")}
          </span>
          <button
            onClick={() => setZoom((z) => Math.max(60, z - 15))}
            className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
            title="缩小"
          >
            <ZoomOut size={14} />
          </button>
          <span className="font-mono-num w-10 text-center text-[11.5px] text-[var(--text-secondary)]">
            {zoom}%
          </span>
          <button
            onClick={() => setZoom((z) => Math.min(200, z + 15))}
            className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
            title="放大"
          >
            <ZoomIn size={14} />
          </button>
          {zoom !== 100 && (
            <button
              onClick={() => setZoom(100)}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
              title="重置缩放"
            >
              <RotateCcw size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable page stack */}
      <div className="flex-1 overflow-auto bg-[var(--bg-canvas)] p-4">
        <div className="mx-auto flex flex-col items-center gap-4">
          {pages.map((p) => (
            <div
              key={p}
              style={{
                width: `${zoom}%`,
                maxWidth: zoom <= 100 ? "100%" : "none",
              }}
              className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[#1b1a18] transition-[width] duration-150"
            >
              <img
                src={pageImageUrl(p)}
                alt={`PDF 第 ${p} 页`}
                loading="lazy"
                className={`block w-full select-none ${filterClass}`}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
