"use client";

/**
 * Web Speech API helper — speaks coaching lines (en-US by default).
 * Never throws; silently no-ops when unsupported.
 */

export function speechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

/** Speak `text`, cancelling anything in flight. Returns whether it started. */
export function speak(text: string, opts?: { lang?: string; rate?: number; pitch?: number }): boolean {
  if (!speechSupported() || !text.trim()) return false;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = opts?.lang ?? "en-US";
    u.rate = opts?.rate ?? 1;
    u.pitch = opts?.pitch ?? 1;
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking(): void {
  if (speechSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* noop */
    }
  }
}

export function isSpeaking(): boolean {
  if (!speechSupported()) return false;
  try {
    return window.speechSynthesis.speaking;
  } catch {
    return false;
  }
}
