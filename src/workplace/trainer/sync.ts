// Second screen for the trainer: the shift tab broadcasts a snapshot, a tab
// opened on #trainer shows it and sends commands back. BroadcastChannel only;
// nothing leaves the browser.
import { useEffect, useRef, useState } from 'react'
import type { StoreApi, UseBoundStore } from 'zustand'
import type { ClockState } from '../../engine/clock'
import type { Inject } from '../../shifts'
import type { Action } from '../model'
import type { WorkplaceState } from '../store'

export const CHANNEL = 'shiftlab-trainer'

export interface TrainerSnapshot {
  at: number
  clock: ClockState
  player: string
  shift: string | null
  level: string | null
  seed: string
  shiftStart: number
  shiftEnd: number
  journal: Action[]
  openIncidents: number
  pendingInjects: number
  shiftClosed: boolean
  trainerNote: string
  answerKey: boolean
}

export type TrainerCommand =
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'factor'; factor: number }
  | { type: 'inject'; inject: Inject }
  | { type: 'note'; text: string }
  | { type: 'answerKey'; on: boolean }

type Message =
  | { kind: 'snapshot'; snapshot: TrainerSnapshot }
  | { kind: 'command'; command: TrainerCommand }
  | { kind: 'hello' }

function channel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  return new BroadcastChannel(CHANNEL)
}

export function snapshotOf(st: WorkplaceState, openIncidents: number): TrainerSnapshot | null {
  const s = st.session
  if (!s) return null
  return {
    at: Date.now(),
    clock: st.clock,
    player: s.player.name,
    shift: s.run?.shift.meta.id ?? null,
    level: s.run?.level ?? null,
    seed: s.options.seed,
    shiftStart: s.options.shiftStart,
    shiftEnd: s.dataset.shiftEnd,
    journal: st.journal.slice(-80),
    openIncidents,
    pendingInjects: st.pendingInjects.length,
    shiftClosed: st.shiftClosed,
    trainerNote: st.trainerNote,
    answerKey: st.answerKey,
  }
}

/** In the shift tab: publish snapshots and apply commands. Returns the stop function. */
export function startSync(store: UseBoundStore<StoreApi<WorkplaceState>>): () => void {
  const ch = channel()
  if (!ch) return () => {}
  let lastJournal = -1
  let lastTick = 0
  const publish = (force = false) => {
    const st = store.getState()
    const t = Date.now()
    if (!force && st.journal.length === lastJournal && t - lastTick < 1000) return
    lastJournal = st.journal.length
    lastTick = t
    const snap = snapshotOf(st, -1)
    if (snap) ch.postMessage({ kind: 'snapshot', snapshot: snap } satisfies Message)
  }
  const unsub = store.subscribe(() => publish())
  const timer = setInterval(() => publish(true), 1000)
  ch.onmessage = (ev: MessageEvent<Message>) => {
    const m = ev.data
    if (m.kind === 'hello') publish(true)
    if (m.kind !== 'command') return
    const st = store.getState()
    const c = m.command
    if (c.type === 'pause') st.pause()
    else if (c.type === 'resume') st.resume()
    else if (c.type === 'factor') st.setFactor(c.factor)
    else if (c.type === 'inject') st.trainerInject(c.inject)
    else if (c.type === 'note') st.setTrainerNote(c.text)
    else if (c.type === 'answerKey') st.setAnswerKey(c.on)
  }
  publish(true)
  return () => {
    unsub()
    clearInterval(timer)
    ch.close()
  }
}

/** In the trainer tab: the latest snapshot and a way to send commands. */
export function useTrainerFeed(): {
  snapshot: TrainerSnapshot | null
  send: (c: TrainerCommand) => void
  supported: boolean
} {
  const [snapshot, setSnapshot] = useState<TrainerSnapshot | null>(null)
  const ref = useRef<BroadcastChannel | null>(null)
  useEffect(() => {
    const ch = channel()
    ref.current = ch
    if (!ch) return
    ch.onmessage = (ev: MessageEvent<Message>) => {
      if (ev.data.kind === 'snapshot') setSnapshot(ev.data.snapshot)
    }
    ch.postMessage({ kind: 'hello' } satisfies Message)
    return () => {
      ch.close()
      if (ref.current === ch) ref.current = null
    }
  }, [])
  return {
    snapshot,
    supported: typeof BroadcastChannel !== 'undefined',
    send: (command) => ref.current?.postMessage({ kind: 'command', command } satisfies Message),
  }
}
