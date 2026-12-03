import type { ExpressionId } from '../types/pet'

/**
 * Splits a raw model reply into 1-3 short LINE-style spoken bubbles.
 * Strips accidental AI formatting (bold stars, stray [OS] tags, leading bullets, stage-direction noise)
 * so the conversation always reads like a real person/pet texting.
 */
export function parsePetReply(raw: string): string[] {
  if (!raw || !raw.trim()) return []

  // Strip any accidental leaked [OS]...[/OS] or [THOUGHT]...[/THOUGHT] blocks just in case
  let cleaned = raw
    .replace(/\[(OS|THOUGHT)\][\s\S]*?\[\/\1\]/gi, '')
    .replace(/<\/?(os|thought)>/gi, '')
    .trim()

  // Remove bold/italic markdown wrappers while keeping the inner text
  cleaned = cleaned.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1')

  // Split by explicit `|||` delimiter first
  let parts = cleaned
    .split(/\s*\|\|\|\s*/)
    .map((p) => p.trim())
    .filter(Boolean)

  // If the model didn't use `|||` but wrote 2-3 short lines separated by blank lines, split naturally
  if (parts.length === 1 && /\n\s*\n/.test(parts[0])) {
    const paragraphs = parts[0]
      .split(/\n\s*\n+/)
      .map((p) => p.trim())
      .filter(Boolean)
    if (paragraphs.length >= 2 && paragraphs.length <= 3 && paragraphs.every((p) => p.length <= 70)) {
      parts = paragraphs
    }
  }

  // Strip leading markdown list markers if a lightweight model slips them in
  parts = parts
    .map((p) => p.replace(/^[-•*]\s+/, '').trim())
    .filter(Boolean)

  // Cap at 3 bubbles by merging overflow into the 3rd bubble so replies stay tidy
  if (parts.length > 3) {
    parts = [parts[0], parts[1], parts.slice(2).join(' ')]
  }

  return parts
}

/**
 * Lightweight zero-latency expression inference from the spoken text and user input.
 * Avoids attaching `set_expression` as a function-calling tool on every casual turn!
 */
export function inferExpressionFromReply(replyText: string, userText = ''): ExpressionId {
  const text = `${replyText}`.trim()
  const combined = `${userText} ${text}`

  if (/才沒有|才沒|哼|笨蛋|哪有|懂不懂|不要一直|幹嘛啦/.test(text)) {
    return '6i gi a ri'
  }
  if (/驚|嚇|真的假的|蛤|哇|！！|！\?/.test(text)) {
    return '4OAO'
  }
  if (/辛苦|累|痛|難過|委屈|對不起|怕|抱|躺著|我在這|喜歡|也是啦|暖/.test(text)) {
    return '5QAQ'
  }
  if (/嘿|哈哈|笑|聰明|讚|偷笑|厲害|快說/.test(text)) {
    return '3clever'
  }
  if (/睡|晚安|想睡|發呆|省電|趴|躺|懶/.test(combined)) {
    return '1desk'
  }
  return 'default'
}
