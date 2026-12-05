export function formatDayShort(ms: number): string {
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

export function formatTimeHHMM(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function formatRelativeUpdated(ts: number): string {
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60_000))
  if (diffMin < 1) return '剛剛更新'
  if (diffMin < 60) return `${diffMin} 分前更新`
  const h = Math.floor(diffMin / 60)
  return `${h} 小時前更新`
}

export function getWaterPct(todayMl: number, goalMl: number): number {
  return Math.min(100, Math.round((todayMl / Math.max(1, goalMl)) * 100))
}
