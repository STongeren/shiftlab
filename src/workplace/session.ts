// One shift: the dataset, the clock, the player and the people around them.
// Built in two steps so the UI can show progress while the generator runs.
import { Dataset, HOUR, type DatasetOptions } from '../engine/generator'
import { SimClock } from '../engine/clock'
import { ShiftRun, shiftById, type LevelId } from '../shifts'
import { buildRoster, type Roster } from './colleagues'
import type { Player } from './model'

export interface SessionOptions {
  seed: string
  shiftStart: number
  shiftHours: number
  factor: number
  playerName: string
  density: number
  /** A shift from the registry and the level to play it on. Without one the shift is noise only. */
  shift?: string
  level?: LevelId
}

export class Session {
  readonly options: SessionOptions
  readonly dataset: Dataset
  readonly clock: SimClock
  readonly player: Player
  readonly roster: Roster
  /** The shift being played, with its injects on absolute time. Null for a noise-only session. */
  readonly run: ShiftRun | null
  /** Hour buckets that must exist before the shift can start. */
  private readonly loadTarget: number

  constructor(options: SessionOptions, datasetOptions: Partial<DatasetOptions> = {}) {
    const shift = options.shift ? shiftById(options.shift) : undefined
    if (options.shift && !shift) throw new Error(`unknown shift ${options.shift}`)
    this.run = shift ? new ShiftRun(shift, options.level ?? '1', options.shiftStart) : null
    this.options = { ...options, shiftHours: this.run ? this.run.hours : options.shiftHours }
    this.dataset = new Dataset({
      seed: options.seed,
      shiftStart: options.shiftStart,
      shiftHours: this.options.shiftHours,
      density: options.density,
      ...datasetOptions,
    })
    this.run?.prepare(this.dataset)
    this.clock = new SimClock(options.shiftStart, options.factor)
    const sam = options.playerName
      .toLowerCase()
      .normalize('NFD')
      .replace(/[^a-z\s]/g, '')
      .trim()
      .replace(/\s+/g, '.')
    this.player = {
      name: options.playerName,
      upn: `${sam || 'soc.l1'}@noordkabel.example`,
      email: `${sam || 'soc.l1'}@noordkabel.example`,
      // levels 2a and 2b are played as an L2 investigator, the rest as L1
      role: options.level?.startsWith('2') ? 'SOC-analist L2' : 'SOC-analist L1',
      objectId: '9d1e6a0a-0000-4b7f-9c1a-0000000000a1',
    }
    this.roster = buildRoster(this.dataset.world, options.seed)
    this.loadTarget = (options.shiftStart - this.dataset.rangeStart) / HOUR + 1
  }

  /** Generate for about `budgetMs` of wall time. Returns progress 0..1 towards the first shift hour. */
  loadStep(budgetMs = 40): number {
    const t0 = performance.now()
    let p = this.loadProgress()
    while (p < 1 && performance.now() - t0 < budgetMs) {
      this.dataset.generateStep()
      p = this.loadProgress()
    }
    return p
  }

  loadProgress(): number {
    return Math.min(1, this.dataset.stats().hoursGenerated / this.loadTarget)
  }

  /** Keep the generator a little ahead of the clock. Cheap when nothing is missing. */
  catchUp(): void {
    this.dataset.ensure(Math.min(this.clock.now() + 10 * 60_000, this.dataset.rangeEnd))
  }
}
