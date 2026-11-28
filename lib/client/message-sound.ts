/** The short two-note sound of a new message, made in the browser (no audio file). */

let context: AudioContext | null = null;

/**
 * Browsers only allow sound after the person has touched the page, so this is
 * called from their first tap or key press.
 */
export function readyMessageSound() {
  if (typeof window === "undefined" || typeof window.AudioContext === "undefined") return;
  context ??= new window.AudioContext();
  if (context.state === "suspended") void context.resume().catch(() => undefined);
}

export function playMessageSound() {
  if (!context || context.state !== "running") return;
  const start = context.currentTime;
  [
    { pitch: 880, at: 0 },
    { pitch: 1175, at: 0.11 },
  ].forEach(({ pitch, at }) => {
    if (!context) return;
    const tone = context.createOscillator();
    const volume = context.createGain();
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0.0001, start + at);
    volume.gain.exponentialRampToValueAtTime(0.12, start + at + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + at + 0.18);
    tone.connect(volume).connect(context.destination);
    tone.start(start + at);
    tone.stop(start + at + 0.2);
  });
}
