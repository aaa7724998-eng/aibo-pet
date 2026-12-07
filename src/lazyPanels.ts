import { lazy, useEffect } from 'react'

// Heavy panels are split into their own chunks and warmed up when the browser is idle,
// so the first paint stays light while tab switches still feel instant.
const loadCompanionDrawer = () => import('./components/CompanionDrawer')
const loadNotebookDrawer = () => import('./components/NotebookDrawer')
const loadSettingsModal = () => import('./components/SettingsModal')
const loadSleepSanctuary = () => import('./components/SleepSanctuary')

export const CompanionDrawer = lazy(() =>
  loadCompanionDrawer().then((m) => ({ default: m.CompanionDrawer }))
)
export const NotebookDrawer = lazy(() =>
  loadNotebookDrawer().then((m) => ({ default: m.NotebookDrawer }))
)
export const SettingsModal = lazy(() =>
  loadSettingsModal().then((m) => ({ default: m.SettingsModal }))
)
export const SleepSanctuary = lazy(() =>
  loadSleepSanctuary().then((m) => ({ default: m.SleepSanctuary }))
)

export function warmUpPanels() {
  void loadCompanionDrawer()
  void loadNotebookDrawer()
  void loadSettingsModal()
  void loadSleepSanctuary()
}

/** Preloads the lazy panel chunks once the browser is idle. */
export function useWarmUpPanels() {
  useEffect(() => {
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(warmUpPanels, { timeout: 4000 })
      return () => w.cancelIdleCallback?.(id)
    }
    const t = window.setTimeout(warmUpPanels, 1500)
    return () => window.clearTimeout(t)
  }, [])
}
