export type Accent = "us" | "uk";

let activeAudio: HTMLAudioElement | null = null;
let fallbackTimer: number | null = null;
let playSeq = 0;

function clearActiveAudio() {
  if (fallbackTimer !== null) {
    window.clearTimeout(fallbackTimer);
    fallbackTimer = null;
  }
  if (activeAudio) {
    try {
      activeAudio.onended = null;
      activeAudio.onerror = null;
      activeAudio.onplaying = null;
      activeAudio.pause();
      activeAudio.src = "";
    } catch {
      // ignore
    }
    activeAudio = null;
  }
}

export function stopSpeaking() {
  playSeq += 1;
  clearActiveAudio();
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

function pickEnglishVoice(accent: Accent): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const targetLang = accent === "uk" ? "en-gb" : "en-us";
  const matching = voices.filter((v) => v.lang.toLowerCase().startsWith(targetLang));
  const pool = matching.length
    ? matching
    : voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
  if (!pool.length) return null;

  // Prefer natural/neural/familiar clear English voices
  const preferred = pool.find((v) =>
    /natural|neural|google|aria|jenny|guy|sonia|libby|zira|david|hazel|george/i.test(v.name)
  );
  return preferred ?? pool[0];
}

function speakOfflineTts(
  text: string,
  accent: Accent,
  seq: number,
  onEnd?: () => void
) {
  if (seq !== playSeq) return;
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    onEnd?.();
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = accent === "uk" ? "en-GB" : "en-US";
    utter.rate = 0.95;
    const voice = pickEnglishVoice(accent);
    if (voice) utter.voice = voice;
    utter.onend = () => {
      if (seq === playSeq) onEnd?.();
    };
    utter.onerror = () => {
      if (seq === playSeq) onEnd?.();
    };
    window.speechSynthesis.speak(utter);
  } catch {
    if (seq === playSeq) onEnd?.();
  }
}

/**
 * Pronounce an English word or short phrase (US / UK).
 * Uses standard dictionary audio when online (zero API key, authentic studio/neural voice),
 * with seamless automatic fallback to built-in WebView2 offline TTS when offline or timed out.
 */
export function speakWord(
  rawText: string,
  accent: Accent = "us",
  onEnd?: () => void
) {
  const text = rawText.trim();
  if (!text) {
    onEnd?.();
    return;
  }

  stopSpeaking();
  const seq = playSeq;

  // Completely offline -> go straight to local TTS with zero delay
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    speakOfflineTts(text, accent, seq, onEnd);
    return;
  }

  const typeParam = accent === "uk" ? "1" : "2";
  const url = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text)}&type=${typeParam}`;

  let fellBack = false;
  const triggerFallback = () => {
    if (fellBack || seq !== playSeq) return;
    fellBack = true;
    clearActiveAudio();
    speakOfflineTts(text, accent, seq, onEnd);
  };

  try {
    const audio = new Audio(url);
    activeAudio = audio;

    // Fallback swiftly if network is blocked/unreachable
    fallbackTimer = window.setTimeout(() => {
      if (audio.paused || audio.readyState < 2) {
        triggerFallback();
      }
    }, 2500);

    audio.onplaying = () => {
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
    };
    audio.onended = () => {
      if (seq === playSeq) {
        clearActiveAudio();
        onEnd?.();
      }
    };
    audio.onerror = () => {
      triggerFallback();
    };

    void audio.play().catch(() => {
      triggerFallback();
    });
  } catch {
    triggerFallback();
  }
}
