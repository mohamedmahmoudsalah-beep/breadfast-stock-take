let ctx: AudioContext | null = null;

function beep(freq: number, ms: number, when = 0) {
  try {
    ctx = ctx ?? new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = freq;
    g.gain.value = 0.15;
    o.connect(g);
    g.connect(ctx.destination);
    const t = ctx.currentTime + when;
    o.start(t);
    o.stop(t + ms / 1000);
  } catch {
    /* audio not available */
  }
}

export function feedbackOk() {
  beep(880, 90);
  navigator.vibrate?.(40);
}
export function feedbackFail() {
  beep(220, 220);
  beep(180, 220, 0.25);
  navigator.vibrate?.([120, 60, 120]);
}
