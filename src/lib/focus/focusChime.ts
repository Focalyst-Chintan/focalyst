let sharedAudioCtx: AudioContext | null = null;

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

/**
 * Unlocks/resumes the browser AudioContext inside a user gesture (Start/Resume click)
 * so completion chimes are permitted by autoplay policies.
 */
export function unlockFocusChimeAudio(): void {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return;
  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new Ctor();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
  } catch {}
}

function playNotes(notes: Array<{ freq: number; start: number; duration: number; peakGain?: number }>): void {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return;

  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new Ctor();
    }
    const ctx = sharedAudioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      const peak = note.peakGain ?? 0.18;
      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(peak, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }
  } catch {}
}

/**
 * Plays a lightweight two-tone Web Audio API chime when a focus session finishes.
 */
export function playFocusCompleteChime(): void {
  playNotes([
    { freq: 880, start: 0, duration: 0.22 },
    { freq: 1174.66, start: 0.16, duration: 0.42 },
  ]);
}

/**
 * Plays a subtle ascending chime when a break ends and focus is ready to resume.
 */
export function playBreakCompleteChime(): void {
  playNotes([
    { freq: 659.25, start: 0, duration: 0.18, peakGain: 0.14 },
    { freq: 880, start: 0.14, duration: 0.34, peakGain: 0.16 },
  ]);
}
