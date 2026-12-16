import type { ChatTurn } from '../types/pet'

interface VerbalTicFamily {
  key: string
  re: RegExp
}

const VERBAL_TIC_FAMILIES: VerbalTicFamily[] = [
  { key: 'haha', re: /^(?:哈哈+|呵呵+|笑死)/ },
  { key: 'ei', re: /^(?:欸+|誒+)/ },
  { key: 'haoo', re: /^(?:好喔|好哦|好的)/ },
  { key: 'really', re: /^(?:真的假的|真假)/ },
  { key: 'queshi', re: /^(?:確實|的確)/ },
  { key: 'oh', re: /^(?:喔+|哦+)/ },
  { key: 'wa', re: /^(?:哇塞|哇+)/ },
  { key: 'ha', re: /^(?:蛤+)/ },
]

export interface DetectedVerbalTic {
  key: string
  remainder: string
  isStandalone: boolean
}

/**
 * Detects a leading casual filler/catchphrase when standalone or separated from the main
 * sentence by punctuation/whitespace, leaving fused words (e.g. `哈哈哈笑死` / `確實不錯`) intact.
 */
export function detectLeadingVerbalTic(text: string): DetectedVerbalTic | null {
  const clean = text.trim()
  if (!clean) return null

  for (const fam of VERBAL_TIC_FAMILIES) {
    const prefixMatch = clean.match(fam.re)
    if (!prefixMatch) continue
    const tail = clean.slice(prefixMatch[0].length)
    if (/^[！!？?…~。]*$/.test(tail)) {
      return { key: fam.key, remainder: '', isStandalone: true }
    }
    const sepMatch = tail.match(/^[，,、！!？?…~\s]+(.+)$/s)
    if (sepMatch && sepMatch[1].trim().length > 0) {
      return { key: fam.key, remainder: sepMatch[1].trim(), isStandalone: false }
    }
    return null
  }
  return null
}

/**
 * Pure post-processor that trims redundant repeated opening catchphrases (`>= 2` hits across
 * the last 4 assistant turns) without adding any negative rules to the system prompt.
 */
export function dedupRepeatedVerbalTic(bubbles: string[], recentTurns: ChatTurn[]): string[] {
  if (bubbles.length === 0) return bubbles
  const currentTic = detectLeadingVerbalTic(bubbles[0])
  if (!currentTic) return bubbles

  const recentAssistant = recentTurns
    .filter((t) => t.role === 'assistant' && !t.isError && !t.isPending && t.bubbles.length > 0)
    .slice(-4)

  let repeatCount = 0
  for (const turn of recentAssistant) {
    const first = turn.bubbles[0] ?? ''
    if (detectLeadingVerbalTic(first)?.key === currentTic.key) {
      repeatCount += 1
    }
  }
  if (repeatCount < 2) return bubbles

  if (!currentTic.isStandalone && currentTic.remainder.length >= 5) {
    return [currentTic.remainder, ...bubbles.slice(1)]
  }
  if (currentTic.isStandalone && bubbles.length >= 2 && bubbles[1].trim().length >= 5) {
    return bubbles.slice(1)
  }
  return bubbles
}
