// The batch beep (R7.2, R7.6). Web Audio only starts after a user gesture and can be muted.

export interface AudioLike {
  state: string;
  currentTime: number;
  destination: unknown;
  resume(): Promise<void>;
  createOscillator(): {
    type: string;
    frequency: { value: number };
    connect(node: unknown): void;
    start(when?: number): void;
    stop(when?: number): void;
  };
  createGain(): {
    gain: { value: number; setValueAtTime(v: number, t: number): void; linearRampToValueAtTime(v: number, t: number): void };
    connect(node: unknown): void;
  };
}

export interface Beeper {
  /** Call from a click or key handler. Browsers need a gesture before audio can start. */
  unlock(): void;
  /** Play the beep. Returns true only if sound was actually started. */
  beep(): boolean;
  setMuted(muted: boolean): void;
  readonly muted: boolean;
  readonly unlocked: boolean;
}

/** Two short tones, like a pager: 1760 Hz then 1320 Hz. */
export const BEEP_TONES: readonly { frequency: number; startS: number; lengthS: number }[] = [
  { frequency: 1760, startS: 0, lengthS: 0.12 },
  { frequency: 1320, startS: 0.18, lengthS: 0.12 },
  { frequency: 1760, startS: 0.36, lengthS: 0.2 },
];

export function createBeeper(makeContext: () => AudioLike | null, initiallyMuted = false): Beeper {
  let ctx: AudioLike | null = null;
  let muted = initiallyMuted;
  let unlocked = false;

  return {
    unlock() {
      if (!ctx) {
        try {
          ctx = makeContext();
        } catch {
          ctx = null;
        }
      }
      if (ctx) {
        unlocked = true;
        if (ctx.state === "suspended") void ctx.resume().catch(() => {});
      }
    },
    beep() {
      // No sound before the first gesture, and none while muted.
      if (muted || !unlocked || !ctx) return false;
      const t0 = ctx.currentTime;
      for (const tone of BEEP_TONES) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "square";
        osc.frequency.value = tone.frequency;
        gain.gain.setValueAtTime(0, t0 + tone.startS);
        gain.gain.linearRampToValueAtTime(0.08, t0 + tone.startS + 0.01);
        gain.gain.linearRampToValueAtTime(0, t0 + tone.startS + tone.lengthS);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0 + tone.startS);
        osc.stop(t0 + tone.startS + tone.lengthS + 0.02);
      }
      return true;
    },
    setMuted(value: boolean) {
      muted = value;
    },
    get muted() {
      return muted;
    },
    get unlocked() {
      return unlocked;
    },
  };
}

/** The real Web Audio context, or null where it does not exist. */
export function browserAudio(): AudioLike | null {
  const Ctor =
    (globalThis as { AudioContext?: new () => AudioLike }).AudioContext ??
    (globalThis as { webkitAudioContext?: new () => AudioLike }).webkitAudioContext;
  return Ctor ? new Ctor() : null;
}
