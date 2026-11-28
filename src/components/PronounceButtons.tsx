import { useState } from "react";
import { Volume2 } from "lucide-react";
import { speakWord, type Accent } from "../lib/speech";

interface PronounceButtonsProps {
  word: string;
  size?: "sm" | "md";
}

export function PronounceButtons({ word, size = "sm" }: PronounceButtonsProps) {
  const [activeAccent, setActiveAccent] = useState<Accent | null>(null);

  const handleClick = (e: React.MouseEvent, accent: Accent) => {
    e.stopPropagation();
    setActiveAccent(accent);
    speakWord(word, accent, () => {
      setActiveAccent((curr) => (curr === accent ? null : curr));
    });
  };

  const isMd = size === "md";
  return (
    <div className="inline-flex shrink-0 items-center gap-1">
      {(["us", "uk"] as const).map((acc) => {
        const active = activeAccent === acc;
        return (
          <button
            key={acc}
            type="button"
            onClick={(e) => handleClick(e, acc)}
            title={acc === "us" ? "美式发音" : "英式发音"}
            style={
              active
                ? {
                    backgroundColor: "var(--accent-bg)",
                    color: "var(--accent-fg)",
                    borderColor: "var(--accent-bg)",
                  }
                : undefined
            }
            className={`inline-flex items-center gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] ${
              isMd ? "px-2 py-0.5 text-[11.5px]" : "px-1.5 py-0.5 text-[10.5px]"
            }`}
          >
            <Volume2 size={isMd ? 12 : 10.5} />
            <span>{acc === "us" ? "美" : "英"}</span>
          </button>
        );
      })}
    </div>
  );
}
