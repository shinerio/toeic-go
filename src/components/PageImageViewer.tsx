import { useState } from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { pageImageUrl, resourceImageUrl } from "../lib/api";
import type { PageImgFilter } from "../lib/types";

interface PageImageViewerProps {
  pages?: number[];
  imageFiles?: string[];
  filterMode: PageImgFilter;
  onChangeFilter: (mode: PageImgFilter) => void;
  /** When true (e.g. Part 1 real-life photos), avoid harsh dark-invert negative effect by default. */
  isPhoto?: boolean;
}

const FILTER_LABELS: { id: PageImgFilter; label: string }[] = [
  { id: "dark_invert", label: "暗色护眼" },
  { id: "soft_dim", label: "柔光原图" },
  { id: "original", label: "原色" },
];

export function PageImageViewer({
  pages = [],
  imageFiles = [],
  filterMode,
  onChangeFilter,
  isPhoto = false,
}: PageImageViewerProps) {
  const [zoom, setZoom] = useState(100);
  const [photoFilter, setPhotoFilter] = useState<PageImgFilter>("soft_dim");

  const effectiveFilter = isPhoto ? photoFilter : filterMode;
  const handleSelectFilter = (m: PageImgFilter) => {
    if (isPhoto) {
      setPhotoFilter(m);
    } else {
      onChangeFilter(m);
    }
  };

  const filterClass =
    effectiveFilter === "dark_invert"
      ? "page-img-dark-invert"
      : effectiveFilter === "soft_dim"
        ? "page-img-soft-dim"
        : "page-img-original";

  const items: { key: string; url: string; alt: string }[] =
    imageFiles.length > 0
      ? imageFiles.map((f, idx) => ({
          key: `file-${f}-${idx}`,
          url: resourceImageUrl(f),
          alt: isPhoto ? "听力照片" : `配图 ${f}`,
        }))
      : pages.map((p) => ({
          key: `page-${p}`,
          url: pageImageUrl(p),
          alt: `PDF 第 ${p} 页`,
        }));

  if (!items.length) {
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
    <div className="glass-reading flex h-full flex-col">
      {/* Toolbar */}
      <div className="glass-chrome flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2 text-[12px]">
        <div className="flex items-center gap-1 rounded-lg bg-[var(--bg-subtle)] p-0.5">
          {FILTER_LABELS.map((f) => {
            const active = effectiveFilter === f.id;
            return (
              <button
                key={f.id}
                onClick={() => handleSelectFilter(f.id)}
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
          {pages.length > 0 && (
            <span style={{ color: "var(--text-muted)" }} className="font-mono-num mr-1">
              P.{pages.join(", ")}
            </span>
          )}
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
      <div className="flex-1 overflow-auto p-4">
        <div className="mx-auto flex flex-col items-center gap-4">
          {items.map((it) => (
            <div
              key={it.key}
              style={{
                width: `${zoom}%`,
                maxWidth: zoom <= 100 ? "100%" : "none",
                backgroundColor: "var(--bg-page-frame)",
              }}
              className="overflow-hidden rounded-xl border border-[var(--border-subtle)] shadow-sm transition-[width] duration-150"
            >
              <img
                src={it.url}
                alt={it.alt}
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
