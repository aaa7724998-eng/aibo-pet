import { describe, expect, it } from 'vitest'
import type { ChatTurn } from '../types/pet'
import { exportAlpacaDataset, exportAlpacaDatasetJson } from './trainingExport'

const pet = { name: '小糰', ownerName: '阿明', bond: 10 }

function turn(id: string, role: 'user' | 'assistant', bubbles: string[], extra: Partial<ChatTurn> = {}): ChatTurn {
  return { id, role, bubbles, createdAt: 1, ...extra }
}

describe('trainingExport: Alpaca dataset', () => {
  it('pairs user→assistant turns, tags ratings and joins bubbles with |||', () => {
    const turns = [
      turn('u1', 'user', ['今天好累']),
      turn('a1', 'assistant', ['辛苦了', '要不要先坐下'], { liked: true }),
      turn('u2', 'user', ['嗯']),
      turn('a2', 'assistant', ['好喔'], { needsFix: true }),
      turn('u3', 'user', ['晚安']),
      turn('a3', 'assistant', ['晚安']),
    ]
    const entries = exportAlpacaDataset(turns, pet)
    expect(entries.map((e) => e.rating)).toEqual(['滿意', '需要精修', '待評價'])
    expect(entries[0].output).toBe('辛苦了 ||| 要不要先坐下')
    expect(entries[0].instruction).toContain('小糰')
    expect(entries[0].stage).toBe('shy')
  })

  it('skips errors, pending replies, empty text and unpaired turns', () => {
    const turns = [
      turn('u1', 'user', ['hi']),
      turn('a1', 'assistant', ['oops'], { isError: true }),
      turn('u2', 'user', ['  ']),
      turn('a2', 'assistant', ['x']),
      turn('u3', 'user', ['hello']),
      turn('a3', 'assistant', ['...'], { isPending: true }),
      turn('a4', 'assistant', ['alone']),
    ]
    expect(exportAlpacaDataset(turns, pet)).toHaveLength(0)
  })

  it('onlyRated keeps rated turns and JSON export is valid', () => {
    const turns = [
      turn('u1', 'user', ['a']),
      turn('a1', 'assistant', ['b'], { liked: true }),
      turn('u2', 'user', ['c']),
      turn('a2', 'assistant', ['d']),
    ]
    expect(exportAlpacaDataset(turns, pet, { onlyRated: true })).toHaveLength(1)
    expect(JSON.parse(exportAlpacaDatasetJson(turns, pet))).toHaveLength(2)
  })
})
