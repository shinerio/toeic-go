import { useEffect, useState } from "react";
import { AlertCircle, Check, CheckCircle2, Info, X } from "lucide-react";

/* ---------- 1. Tactile Toggle Switch ---------- */

interface ToggleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
}

export function ToggleSwitch({
  checked,
  onChange,
  disabled = false,
  label,
}: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{
        backgroundColor: checked ? "var(--accent-bg)" : "var(--bg-subtle)",
        borderColor: checked ? "var(--accent-bg)" : "var(--border-strong)",
      }}
      className="btn-press relative inline-flex h-[22px] w-[40px] shrink-0 cursor-pointer items-center rounded-full border p-0.5 transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span
        style={{
          backgroundColor: checked ? "var(--accent-fg)" : "var(--text-secondary)",
          transform: checked ? "translateX(18px)" : "translateX(0px)",
        }}
        className="pointer-events-none block h-4 w-4 rounded-full shadow-sm transition-transform duration-150 ease-out"
      />
    </button>
  );
}

/* ---------- 2. Segmented Control ---------- */

export interface SegmentOption<T extends string | number> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string | number> {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (val: T) => void;
  size?: "sm" | "md";
}

export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  size = "md",
}: SegmentedControlProps<T>) {
  return (
    <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5 backdrop-blur-md">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            onClick={() => onChange(opt.value)}
            style={{
              backgroundColor: active ? "var(--accent-bg)" : "transparent",
              color: active ? "var(--accent-fg)" : "var(--text-secondary)",
            }}
            className={`btn-press rounded-md font-medium transition-colors ${
              size === "sm" ? "px-2 py-0.5 text-[11.5px]" : "px-2.5 py-1 text-[12px]"
            } ${!active ? "hover:text-[var(--text-primary)]" : ""}`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------- 3. Custom Checkbox ---------- */

interface CustomCheckboxProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}

export function CustomCheckbox({ checked, onChange, label }: CustomCheckboxProps) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="btn-press inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
    >
      <span
        style={{
          backgroundColor: checked ? "var(--accent-bg)" : "var(--bg-surface)",
          borderColor: checked ? "var(--accent-bg)" : "var(--border-strong)",
          color: checked ? "var(--accent-fg)" : "transparent",
        }}
        className="flex h-4 w-4 items-center justify-center rounded-[5px] border transition-colors"
      >
        <Check size={11} strokeWidth={3} />
      </span>
      <span>{label}</span>
    </button>
  );
}

/* ---------- 4. Built-in Confirm Modal (replaces window.confirm) ---------- */

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmText = "确定",
  cancelText = "取消",
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
      className="glass-backdrop fixed inset-0 z-[90] flex items-center justify-center p-4"
    >
      <div className="glass-panel animate-scale-in w-full max-w-md rounded-2xl border border-[var(--border-strong)] p-5">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
            {title}
          </h3>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X size={14} />
          </button>
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
          {description}
        </p>
        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="btn-press rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            {cancelText}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            style={
              danger
                ? {
                    backgroundColor: "var(--wrong-bg)",
                    borderColor: "var(--wrong-border)",
                    color: "var(--wrong-fg)",
                  }
                : {
                    backgroundColor: "var(--accent-bg)",
                    color: "var(--accent-fg)",
                  }
            }
            className="btn-press rounded-lg border border-transparent px-4 py-1.5 text-[12.5px] font-semibold disabled:opacity-50"
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- 5. Global Minimal Toast System ---------- */

export type ToastKind = "success" | "error" | "info";

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

type ToastListener = (item: ToastItem) => void;
const toastListeners = new Set<ToastListener>();
let toastSeq = 1;

function emitToast(kind: ToastKind, message: string) {
  const item: ToastItem = { id: toastSeq++, kind, message };
  for (const fn of toastListeners) fn(item);
}

export const toast = {
  success: (msg: string) => emitToast("success", msg),
  error: (msg: string) => emitToast("error", msg),
  info: (msg: string) => emitToast("info", msg),
};

export function ToastContainer() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    const onToast: ToastListener = (item) => {
      setItems((prev) => [...prev.slice(-3), item]);
      window.setTimeout(() => {
        setItems((prev) => prev.filter((x) => x.id !== item.id));
      }, item.kind === "error" ? 4200 : 2800);
    };
    toastListeners.add(onToast);
    return () => {
      toastListeners.delete(onToast);
    };
  }, []);

  if (items.length === 0) return null;

  return (
    <div className="pointer-events-none fixed bottom-4 right-5 z-[95] flex flex-col items-end gap-2">
      {items.map((item) => {
        const iconColor =
          item.kind === "success"
            ? "var(--correct-fg)"
            : item.kind === "error"
              ? "var(--wrong-fg)"
              : "var(--text-secondary)";
        const borderColor =
          item.kind === "error"
            ? "var(--wrong-border)"
            : item.kind === "success"
              ? "var(--correct-border)"
              : "var(--border-strong)";
        const Icon =
          item.kind === "success"
            ? CheckCircle2
            : item.kind === "error"
              ? AlertCircle
              : Info;
        return (
          <div
            key={item.id}
            style={{ borderColor }}
            className="glass-panel animate-fade-up pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-[12.5px] text-[var(--text-primary)]"
          >
            <Icon size={15} style={{ color: iconColor }} className="shrink-0" />
            <span className="leading-snug">{item.message}</span>
            <button
              type="button"
              onClick={() => setItems((prev) => prev.filter((x) => x.id !== item.id))}
              className="ml-1 flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X size={12} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
