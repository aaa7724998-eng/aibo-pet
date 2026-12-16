import { describe, expect, it } from 'vitest'
import type { ChatTurn } from '../types/pet'
import { dedupRepeatedVerbalTic, detectLeadingVerbalTic } from './replyVarietyGuard'

function assistantTurn(id: string, ...bubbles: string[]): ChatTurn {
  return { id, role: 'assistant', bubbles, createdAt: 1000 }
}

describe('detectLeadingVerbalTic', () => {
  it('distinguishes punctuated/standalone tics from fused phrases', () => {
    expect(detectLeadingVerbalTic('哈哈，今天也太剛好')).toEqual({
      key: 'haha',
      remainder: '今天也太剛好',
      isStandalone: false,
    })
    expect(detectLeadingVerbalTic('真的假的！')).toEqual({
      key: 'really',
      remainder: '',
      isStandalone: true,
    })
    expect(detectLeadingVerbalTic('確實不太一樣')).toBeNull()
    expect(detectLeadingVerbalTic('哈哈哈笑死')).toBeNull()
  })
})

describe('dedupRepeatedVerbalTic', () => {
  it('leaves single or first repeat untouched', () => {
    const recent = [assistantTurn('a1', '哈哈，這樣也行')]
    expect(dedupRepeatedVerbalTic(['哈哈，你今天手氣不錯耶'], recent)).toEqual([
      '哈哈，你今天手氣不錯耶',
    ])
  })

  it('strips repeated leading verbal tic when >= 2 recent turns used same family and remainder is >= 5 chars', () => {
    const recent = [
      assistantTurn('a1', '哈哈，真的很有趣'),
      assistantTurn('a2', '今天天氣不錯'),
      assistantTurn('a3', '笑死，你怎麼這樣'),
    ]
    expect(dedupRepeatedVerbalTic(['哈哈，原來你早就買好了'], recent)).toEqual([
      '原來你早就買好了',
    ])
  })

  it('preserves short remainders (< 5 chars) and fused non-separator openings', () => {
    const recent = [
      assistantTurn('a1', '好喔，收到'),
      assistantTurn('a2', '好的，沒問題'),
    ]
    expect(dedupRepeatedVerbalTic(['好喔，走吧'], recent)).toEqual(['好喔，走吧'])
    expect(dedupRepeatedVerbalTic(['好的東西都要留著'], recent)).toEqual(['好的東西都要留著'])
  })

  it('drops redundant standalone tic bubble 1 when rich bubble 2 exists', () => {
    const recent = [
      assistantTurn('a1', '欸，跟你講個事'),
      assistantTurn('a2', '誒，你今天好早'),
    ]
    expect(dedupRepeatedVerbalTic(['欸！', '我剛想到明天要去買奶茶'], recent)).toEqual([
      '我剛想到明天要去買奶茶',
    ])
  })
})
