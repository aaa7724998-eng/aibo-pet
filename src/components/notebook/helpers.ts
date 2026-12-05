import type { DiaryEntry, MemoryCategory } from '../../types/pet'

export const ALL_CATEGORIES: MemoryCategory[] = [
  'identity',
  'preference',
  'habit',
  'goal',
  'event',
  'dislike',
]

export function formatDiaryDate(entry: DiaryEntry): string {
  if (entry.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(entry.dateKey)) {
    const [, m, d] = entry.dateKey.split('-')
    return `${Number(m)}/${Number(d)}`
  }
  const d = new Date(entry.createdAt)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes()
  ).padStart(2, '0')}`
}
