import { describe, expect, it } from "vitest";
import { BEEP_TONES, createBeeper } from "../../src/web/beep.ts";
import type { AudioLike } from "../../src/web/beep.ts";

function fakeAudio(state = "running") {
  const calls = { oscillators: 0, resumed: 0 };
  const audio: AudioLike = {
    state,
    currentTime: 10,
    destination: {},
    resume: async () => {
      calls.resumed += 1;
    },
    createOscillator: () => {
      calls.oscillators += 1;
      return { type: "", frequency: { value: 0 }, connect() {}, start() {}, stop() {} };
    },
    createGain: () => ({ gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} }),
  };
  return { audio, calls };
}

describe("beeper (R7.2, R7.6)", () => {
  it("makes no sound before a user gesture", () => {
    const { audio, calls } = fakeAudio();
    let created = 0;
    const b = createBeeper(() => {
      created += 1;
      return audio;
    });
    expect(b.beep()).toBe(false);
    expect(created).toBe(0);
    expect(calls.oscillators).toBe(0);
  });

  it("beeps after unlock with one oscillator per tone", () => {
    const { audio, calls } = fakeAudio();
    const b = createBeeper(() => audio);
    b.unlock();
    expect(b.unlocked).toBe(true);
    expect(b.beep()).toBe(true);
    expect(calls.oscillators).toBe(BEEP_TONES.length);
  });

  it("can be muted and unmuted", () => {
    const { audio, calls } = fakeAudio();
    const b = createBeeper(() => audio);
    b.unlock();
    b.setMuted(true);
    expect(b.muted).toBe(true);
    expect(b.beep()).toBe(false);
    expect(calls.oscillators).toBe(0);
    b.setMuted(false);
    expect(b.beep()).toBe(true);
  });

  it("resumes a suspended context on unlock", () => {
    const { audio, calls } = fakeAudio("suspended");
    createBeeper(() => audio).unlock();
    expect(calls.resumed).toBe(1);
  });

  it("stays silent and does not throw without Web Audio", () => {
    const b = createBeeper(() => null);
    b.unlock();
    expect(b.unlocked).toBe(false);
    expect(b.beep()).toBe(false);
    const broken = createBeeper(() => {
      throw new Error("no audio");
    });
    broken.unlock();
    expect(broken.beep()).toBe(false);
  });

  it("can start muted", () => {
    const { audio } = fakeAudio();
    const b = createBeeper(() => audio, true);
    b.unlock();
    expect(b.beep()).toBe(false);
  });
});
