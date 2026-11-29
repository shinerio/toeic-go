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

const RATES = [0.8, 1.0, 1.2, 1.5] as const;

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

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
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
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-opacity hover:opacity-90"
          title={playing ? "暂停 (P)" : "播放 (P)"}
        >
          {playing ? <Pause size={16} /> : <Play size={16} className="ml-0.5" />}
        </button>

        {/* Seek & Replay controls */}
        {!examMode && (
          <div className="flex items-center gap-1">
            <button
              onClick={() => handleSeekDelta(-3)}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              title="后退 3 秒"
            >
              <SkipBack size={13} />
            </button>
            <button
              onClick={handleReplay}
              className="flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              title="从头重播 (R)"
            >
              <RotateCcw size={12} />
              <span>重播</span>
            </button>
            <button
              onClick={() => handleSeekDelta(3)}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              title="前进 3 秒"
            >
              <SkipForward size={13} />
            </button>
          </div>
        )}

        {/* Scrubber bar */}
        <div className="flex min-w-[160px] flex-1 items-center gap-2.5">
          <Volume2
            size={14}
            className={playing ? "shrink-0 text-[var(--correct-fg)]" : "shrink-0 text-[var(--text-muted)]"}
          />
          <input
            type="range"
            min={0}
            max={effectiveDur || 1}
            step={0.1}
            value={Math.min(curTime, effectiveDur || 1)}
            disabled={examMode}
            onChange={(e) => handleRangeChange(Number(e.target.value))}
            className="h-1.5 flex-1 cursor-pointer accent-[var(--text-primary)] disabled:cursor-default"
          />
          <span className="font-mono-num shrink-0 text-[11.5px] text-[var(--text-secondary)]">
            {fmtSec(curTime)} / {fmtSec(effectiveDur)}
          </span>
        </div>

        {/* Speed & Autoplay */}
        {!examMode && (
          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-0.5 rounded-lg bg-[var(--bg-subtle)] p-0.5">
              {RATES.map((r) => (
                <button
                  key={r}
                  onClick={() => onChangeRate?.(r)}
                  style={{
                    backgroundColor: playbackRate === r ? "var(--bg-elevated)" : "transparent",
                    color: playbackRate === r ? "var(--text-primary)" : "var(--text-muted)",
                  }}
                  className="font-mono-num rounded-md px-1.5 py-0.5 text-[11px] font-medium"
                >
                  {r}x
                </button>
              ))}
            </div>
            {onChangeAutoPlay && (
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
