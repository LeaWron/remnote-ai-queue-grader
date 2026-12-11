type AudioConstructor = new () => AudioContext;
function browserAudioConstructor(): AudioConstructor | undefined {
  if (typeof window === 'undefined') return undefined;
  return window.AudioContext || (window as Window & { webkitAudioContext?: AudioConstructor }).webkitAudioContext;
}
/** Isolated context owner, also usable with a mock constructor in tests. */
export function createCompletionSound(getConstructor: () => AudioConstructor | undefined = browserAudioConstructor) {
  let context: AudioContext | undefined;
  function getContext() {
    if (!context || context.state === 'closed') {
      const Constructor = getConstructor();
      context = Constructor ? new Constructor() : undefined;
    }
    return context;
  }
  return {
    primeAudio(): void {
      try {
        const audio = getContext();
        if (audio?.state === 'suspended') void audio.resume().catch(() => {});
      } catch { /* Unsupported audio and autoplay restrictions are nonfatal. */ }
    },
    playCompleteChime(): void {
      const nodes: { oscillator: OscillatorNode; gain: GainNode }[] = [];
      try {
        const audio = getContext();
        // Never resume asynchronously here: a delayed chime could sound after a card switch.
        if (!audio || audio.state !== 'running') return;
        const start = audio.currentTime + 0.005;
        for (const [index, frequency] of [880, 1175].entries()) {
          const oscillator = audio.createOscillator(), gain = audio.createGain();
          nodes.push({ oscillator, gain });
          const when = start + index * 0.105, end = when + 0.09;
          oscillator.type = 'sine';
          oscillator.frequency.setValueAtTime(frequency, when);
          gain.gain.setValueAtTime(0, when);
          gain.gain.linearRampToValueAtTime(0.12, when + 0.008);
          gain.gain.linearRampToValueAtTime(0, end);
          oscillator.connect(gain); gain.connect(audio.destination);
          oscillator.onended = () => { try { oscillator.disconnect(); gain.disconnect(); } catch { /* Best-effort cleanup. */ } };
          oscillator.start(when); oscillator.stop(end);
        }
      } catch {
        for (const { oscillator, gain } of nodes) {
          try { oscillator.stop(); } catch { /* May not have started. */ }
          try { oscillator.disconnect(); gain.disconnect(); } catch { /* Best-effort cleanup. */ }
        }
      }
    },
  };
}
const sound = createCompletionSound();
export function primeAudio(): void { sound.primeAudio(); }
export function playCompleteChime(): void { sound.playCompleteChime(); }
