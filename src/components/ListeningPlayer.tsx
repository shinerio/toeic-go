import { useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw, SkipBack, SkipForward, Volume2 } from "lucide-react";

interface ListeningPlayerProps {
  audioId: string;
  audioUrl: string;
  durationMs?: number | null;
  autoPlay?: boolean;
  playbackRate?: number;
  replaySignal?: number;
  togglePlaySignal?: number;
  examMode?: boolean;
  onChangeAutoPlay?: (v: boolean) => void;
  onChangeRate?: (r: number) => void;
  onEnded?: () => void;
  extraActions?: React.ReactNode;
}

const RATES = [0.8, 1.0, 1.15, 1.25, 1.5] as const;

function fmtSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function ListeningPlayer({
  audioId,
  audioUrl,
  durationMs,
  autoPlay = true,
  playbackRate = 1.0,
  replaySignal = 0,
  togglePlaySignal = 0,
  examMode = false,
  onChangeAutoPlay,
  onChangeRate,
  onEnded,
  extraActions,
}: ListeningPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const loadedIdRef = useRef<string>("");
  const lastReplayRef = useRef<number>(replaySignal);
  const lastToggleRef = useRef<number>(togglePlaySignal);
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;

  const [playing, setPlaying] = useState(false);
  const [curTime, setCurTime] = useState(0);
  const [duration, setDuration] = useState(() => (durationMs ? durationMs / 1000 : 0));
  const [playCount, setPlayCount] = useState(0);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Sync playback rate
  useEffect(() => {
    const el = audioRef.current;
    if (el) {
      el.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  // Load new track ONLY when audioId actually changes (keeps Part 3/4 continuous across 3 sub-questions!)
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (loadedIdRef.current === audioId) return;

    loadedIdRef.current = audioId;
    setErrMsg(null);
    setCurTime(0);
    setPlayCount(0);
    setDuration(durationMs ? durationMs / 1000 : 0);

    el.pause();
    el.src = audioUrl;
    el.playbackRate = playbackRate;
    el.load();

    if (autoPlay) {
      void el.play().catch(() => {
        setPlaying(false);
      });
    } else {
      setPlaying(false);
    }
  }, [audioId, audioUrl, durationMs, autoPlay, playbackRate]);

  // Clean pause on unmount
  useEffect(() => {
    const el = audioRef.current;
    return () => {
      if (el) {
        el.pause();
        el.src = "";
      }
    };
  }, []);

  // External replay trigger (e.g. clicking "显示原文并再朗诵一遍" or pressing R)
  useEffect(() => {
    if (replaySignal === lastReplayRef.current) return;
    lastReplayRef.current = replaySignal;
    const el = audioRef.current;
    if (!el) return;
    setErrMsg(null);
    try {
      el.currentTime = 0;
      el.playbackRate = playbackRate;
      void el.play().catch(() => {
        setPlaying(false);
      });
    } catch {
      // ignore
    }
  }, [replaySignal, playbackRate]);

  // External play/pause toggle trigger
  useEffect(() => {
    if (togglePlaySignal === lastToggleRef.current) return;
    lastToggleRef.current = togglePlaySignal;
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [togglePlaySignal]);

  const handleTogglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      if (el.ended) el.currentTime = 0;
      el.playbackRate = playbackRate;
      void el.play().catch(() => setErrMsg("音频播放失败"));
    } else {
      el.pause();
    }
  };

  const handleReplay = () => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = 0;
    el.playbackRate = playbackRate;
    void el.play().catch(() => setErrMsg("音频重播失败"));
  };

  const handleSeekDelta = (deltaSec: number) => {
    const el = audioRef.current;
    if (!el) return;
    const maxD = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
    el.currentTime = Math.max(0, Math.min(maxD || 9999, el.currentTime + deltaSec));
  };

  const handleRangeChange = (val: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = val;
    setCurTime(val);
  };

  const effectiveDur = duration > 0 ? duration : durationMs ? durationMs / 1000 : 0;
  const progressPct =
    effectiveDur > 0 ? Math.min(100, Math.max(0, (curTime / effectiveDur) * 100)) : 0;

  const seekByClientX = (bar: HTMLDivElement, clientX: number) => {
    if (examMode || effectiveDur <= 0) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    handleRangeChange(ratio * effectiveDur);
  };

  return (
    <div className="surface-card rounded-xl px-4 py-3">
      <audio
        ref={audioRef}
        preload="auto"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setCurTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onEnded={() => {
          setPlaying(false);
          setPlayCount((c) => c + 1);
          onEndedRef.current?.();
        }}
        onError={() => {
          setPlaying(false);
          setErrMsg("音频加载失败，请检查 resources/audio/");
        }}
      />

      <div className="flex flex-wrap items-center gap-3">
        {/* Play / Pause primary button */}
        <button
          onClick={handleTogglePlay}
          style={{
            backgroundColor: "var(--accent-bg)",
            color: "var(--accent-fg)",
          }}
          className="btn-press flex h-9 w-9 shrink-0 items-center justify-center rounded-lg hover:opacity-90"
          title={playing ? "暂停 (P)" : "播放 (P)"}
        >
          {playing ? <Pause size={16} /> : <Play size={16} className="ml-0.5" />}
        </button>

        {/* Seek & Replay controls */}
        {!examMode && (
          <div className="flex items-center gap-1">
            <button
              onClick={() => handleSeekDelta(-3)}
              className="btn-press flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              title="后退 3 秒"
            >
              <SkipBack size={13} />
            </button>
            <button
              onClick={handleReplay}
              className="btn-press flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              title="从头重播 (R)"
            >
              <RotateCcw size={12} />
              <span>重播</span>
            </button>
            <button
              onClick={() => handleSeekDelta(3)}
              className="btn-press flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              title="前进 3 秒"
            >
              <SkipForward size={13} />
            </button>
          </div>
        )}

        {/* Custom Interactive Scrubber + Live Mini Equalizer */}
        <div className="flex min-w-[170px] flex-1 items-center gap-2.5">
          {playing ? (
            <span className="flex h-3.5 w-3.5 shrink-0 items-end justify-center gap-[2px]">
              <span
                style={{ backgroundColor: "var(--correct-fg)", animationDelay: "0ms" }}
                className="wave-bar h-3 w-[2.5px] rounded-full"
              />
              <span
                style={{ backgroundColor: "var(--correct-fg)", animationDelay: "180ms" }}
                className="wave-bar h-3.5 w-[2.5px] rounded-full"
              />
              <span
                style={{ backgroundColor: "var(--correct-fg)", animationDelay: "340ms" }}
                className="wave-bar h-2.5 w-[2.5px] rounded-full"
              />
            </span>
          ) : (
            <Volume2 size={14} className="shrink-0 text-[var(--text-muted)]" />
          )}

          <div
            role="slider"
            aria-label="音频进度"
            aria-valuemin={0}
            aria-valuemax={Math.round(effectiveDur)}
            aria-valuenow={Math.round(curTime)}
            onMouseDown={(e) => {
              if (examMode) return;
              const bar = e.currentTarget;
              seekByClientX(bar, e.clientX);
              const onMove = (ev: MouseEvent) => seekByClientX(bar, ev.clientX);
              const onUp = () => {
                window.removeEventListener("mousemove", onMove);
                window.removeEventListener("mouseup", onUp);
              };
              window.addEventListener("mousemove", onMove);
              window.addEventListener("mouseup", onUp);
            }}
            className={`group relative flex h-5 flex-1 items-center ${examMode ? "cursor-default" : "cursor-pointer"}`}
          >
            <div className="h-[4px] w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                style={{
                  width: `${progressPct}%`,
                  backgroundColor: playing ? "var(--correct-fg)" : "var(--accent-bg)",
                }}
                className="h-full rounded-full transition-[width] duration-100"
              />
            </div>
            {!examMode && (
              <span
                style={{
                  left: `${progressPct}%`,
                  backgroundColor: "var(--accent-bg)",
                }}
                className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-0 shadow-sm ring-2 ring-[var(--bg-surface)] transition-opacity group-hover:opacity-100"
              />
            )}
          </div>

          <span className="font-mono-num shrink-0 text-[11.5px] text-[var(--text-secondary)]">
            {fmtSec(curTime)} / {fmtSec(effectiveDur)}
          </span>
        </div>

        {/* Speed & Autoplay */}
        {(onChangeRate || (!examMode && onChangeAutoPlay)) && (
          <div className="flex items-center gap-1.5">
            {onChangeRate && (
              <div
                className="flex items-center gap-0.5 rounded-lg bg-[var(--bg-subtle)] p-0.5"
                title={examMode ? "临时调整听力倍速（默认考场原速 1.0x）" : "调整播放倍速（快捷键 [ / ]）"}
              >
                {RATES.map((r) => (
                  <button
                    key={r}
                    onClick={() => onChangeRate(r)}
                    style={{
                      backgroundColor:
                        Math.abs(playbackRate - r) < 0.01 ? "var(--bg-elevated)" : "transparent",
                      color:
                        Math.abs(playbackRate - r) < 0.01
                          ? "var(--text-primary)"
                          : "var(--text-muted)",
                    }}
                    className="font-mono-num rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors hover:text-[var(--text-primary)]"
                  >
                    {r}x
                  </button>
                ))}
              </div>
            )}
            {!examMode && onChangeAutoPlay && (
              <button
                onClick={() => onChangeAutoPlay(!autoPlay)}
                style={{
                  borderColor: autoPlay ? "var(--border-strong)" : "var(--border-subtle)",
                  color: autoPlay ? "var(--text-primary)" : "var(--text-muted)",
                }}
                className="rounded-md border px-2 py-1 text-[11px]"
                title="切换新题时是否自动播音"
              >
                {autoPlay ? "自动播" : "手动播"}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Bottom row: play counter / extra actions (like "显示原文并再朗诵一遍") */}
      {(extraActions || errMsg || playCount > 0) && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
          <div className="flex items-center gap-2 text-[11.5px]">
            {errMsg ? (
              <span className="text-[var(--wrong-fg)]">{errMsg}</span>
            ) : (
              <span className="text-[var(--text-muted)]">
                {playing
                  ? "正在朗读音频…"
                  : playCount > 0
                    ? `已完整播放 ${playCount} 遍`
                    : "点击播放收听本题音频"}
              </span>
            )}
          </div>
          {extraActions && <div className="flex flex-wrap items-center gap-2">{extraActions}</div>}
        </div>
      )}
    </div>
  );
}
