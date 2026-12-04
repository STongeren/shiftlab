// Short sounds for player actions. Nothing loops; every call is a tick of
// under a quarter second. The AudioContext starts on the first user gesture.
let ctx: AudioContext | null = null
let muted = false

function audio(): AudioContext | null {
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') return null
  if (!ctx) ctx = new AudioContext()
  if (ctx.state === 'suspended') void ctx.resume()
  return ctx
}

function tone(freq: number, ms: number, gain = 0.04, type: OscillatorType = 'sine', at = 0) {
  if (muted) return
  const a = audio()
  if (!a) return
  const o = a.createOscillator()
  const g = a.createGain()
  o.type = type
  o.frequency.value = freq
  const t = a.currentTime + at
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(gain, t + 0.005)
  g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000)
  o.connect(g).connect(a.destination)
  o.start(t)
  o.stop(t + ms / 1000 + 0.02)
}

export const sfx = {
  /** Window or tab switch. */
  nav: () => tone(520, 40, 0.025, 'triangle'),
  /** Button that changes state (assign, bookmark, save). */
  click: () => tone(700, 50, 0.03, 'square'),
  /** Something sent: chat, mail, request. */
  send: () => {
    tone(600, 60, 0.03, 'triangle')
    tone(900, 70, 0.03, 'triangle', 0.06)
  },
  /** Something arrived for the player. */
  arrive: () => {
    tone(880, 70, 0.03, 'sine')
    tone(660, 90, 0.03, 'sine', 0.08)
  },
  /** Query finished. */
  done: () => tone(1046, 60, 0.025, 'sine'),
  /** Error or refused action. */
  error: () => tone(180, 140, 0.04, 'sawtooth'),
  /** Incident closed. */
  close: () => {
    tone(523, 60, 0.03, 'triangle')
    tone(392, 110, 0.03, 'triangle', 0.07)
  },
  setMuted(v: boolean) {
    muted = v
  },
  get muted() {
    return muted
  },
}
