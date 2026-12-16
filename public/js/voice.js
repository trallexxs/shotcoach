/**
 * Voice — speaks directions with the browser's built-in speechSynthesis.
 *
 * Rules it enforces:
 *   - Only one sentence at a time: while speaking, a new sentence waits; if
 *     several arrive, only the newest one is kept.
 *   - Never says the same sentence twice in a row.
 *
 * iOS notes: speech must be "unlocked" by calling unlock() inside a tap
 * handler, and `onend` occasionally never fires — a safety timer covers that.
 */

import { SPEECH_LANGS } from "./i18n.js";

/** Lower-cases and strips punctuation so "Go lower." equals "go lower". */
export function normalise(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export class Voice {
  constructor() {
    this.supported = typeof window !== "undefined" && "speechSynthesis" in window;
    this.muted = false;
    this.speaking = false;
    this.pending = null; // newest sentence waiting for the current one to end
    this.lastSpoken = ""; // last sentence actually spoken
    this.lastEndedAt = 0; // performance.now() when the last sentence finished
    this.appLang = "en";
    this.voice = null;
    this.usingFallback = false; // true when the chosen voice isn't the app language
    this.onStateChange = null; // called with `speaking` (true/false)

    if (this.supported) {
      // Chrome loads voices asynchronously.
      speechSynthesis.addEventListener?.("voiceschanged", () => this.pickVoice());
    }
  }

  /** Call inside a user tap so iOS/Safari allows speech later on. */
  unlock() {
    if (!this.supported) return;
    try {
      speechSynthesis.cancel();
      const silent = new SpeechSynthesisUtterance(" ");
      silent.volume = 0;
      speechSynthesis.speak(silent);
    } catch {
      /* ignore */
    }
  }

  setLanguage(appLang) {
    this.appLang = appLang;
    this.pickVoice();
  }

  /** Chooses the best installed voice for the current app language. */
  pickVoice() {
    if (!this.supported) return;
    const voices = speechSynthesis.getVoices();
    const candidates = SPEECH_LANGS[this.appLang] || SPEECH_LANGS.en;
    const tag = (v) => v.lang.replace("_", "-").toLowerCase();

    let chosen = null;
    for (const wanted of candidates) {
      const want = wanted.toLowerCase();
      const matches = voices.filter((v) => tag(v) === want || tag(v).startsWith(want + "-"));
      if (matches.length) {
        // Prefer higher quality voices when the OS offers them.
        chosen =
          matches.find((v) => /premium|enhanced|natural|neural/i.test(v.name)) ||
          matches.find((v) => v.localService) ||
          matches[0];
        break;
      }
    }
    this.voice = chosen;
    const primary = candidates[0].split("-")[0].toLowerCase();
    this.usingFallback = !chosen || !tag(chosen).startsWith(primary);
  }

  /** Speaks `text` now, or queues it if something is already being said. */
  say(text) {
    if (!this.supported || this.muted || !text) return;
    if (this.speaking) {
      this.pending = text;
      return;
    }
    if (normalise(text) === normalise(this.lastSpoken)) return;
    this._speak(text);
  }

  _speak(text) {
    const utterance = new SpeechSynthesisUtterance(text);
    const fallbackLang = (SPEECH_LANGS[this.appLang] || SPEECH_LANGS.en)[0];
    utterance.lang = this.voice?.lang || fallbackLang;
    if (this.voice) utterance.voice = this.voice;
    utterance.rate = 1.02;
    utterance.pitch = 1;

    this.speaking = true;
    this.lastSpoken = text;
    this.onStateChange?.(true);

    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      clearTimeout(safety);
      this.speaking = false;
      this.lastEndedAt = performance.now();

      const next = this.pending;
      this.pending = null;
      if (next && !this.muted && normalise(next) !== normalise(this.lastSpoken)) {
        this._speak(next);
        return;
      }
      this.onStateChange?.(false);
    };
    utterance.onend = done;
    utterance.onerror = done;
    // Safety net for browsers that never fire onend (seen on iOS).
    const safety = setTimeout(done, Math.min(10_000, 1500 + text.length * 95));

    speechSynthesis.speak(utterance);
  }

  setMuted(muted) {
    this.muted = muted;
    if (muted) this.stop();
  }

  /** Silences everything immediately. */
  stop() {
    this.pending = null;
    if (this.supported) speechSynthesis.cancel();
    if (this.speaking) {
      this.speaking = false;
      this.lastEndedAt = performance.now();
      this.onStateChange?.(false);
    }
  }

  /** Forget the last sentence, so it may be spoken again (e.g. new session). */
  reset() {
    this.stop();
    this.lastSpoken = "";
    this.lastEndedAt = 0;
  }
}
