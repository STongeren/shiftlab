// Two colour sets for the same shell: the blue of the Sentinel portal, or green
// for a team whose own house colour is green. Only the accent changes; the
// severity colours stay what they are everywhere. The choice stays on this
// machine and the trainer screen in the next tab follows it.

export type Theme = 'blauw' | 'groen'

const KEY = 'shiftlab.theme'

export const THEMES: { id: Theme; label: string }[] = [
  { id: 'blauw', label: 'Blauw, zoals het Sentinel-portaal' },
  { id: 'groen', label: 'Groen' },
]

export function savedTheme(): Theme {
  try {
    return localStorage.getItem(KEY) === 'groen' ? 'groen' : 'blauw'
  } catch {
    return 'blauw'
  }
}

export function applyTheme(t: Theme): void {
  document.documentElement.dataset.theme = t
}

export function saveTheme(t: Theme): void {
  applyTheme(t)
  try {
    localStorage.setItem(KEY, t)
  } catch {
    /* private mode: blue again next time */
  }
}

/** Set the saved theme now, and follow a change made in another tab. */
export function initTheme(): void {
  applyTheme(savedTheme())
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) applyTheme(savedTheme())
  })
}
