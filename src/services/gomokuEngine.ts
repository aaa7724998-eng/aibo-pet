import type { ExpressionId } from '../types/pet'
import { getBondStage } from './bondStages'

export const BOARD_SIZE = 15

export type Stone = 0 | 1 | 2 // 0 = empty, 1 = user (black), 2 = Aibo (white)
export type GomokuDifficulty = 'casual' | 'standard' | 'master'

export interface GomokuWinResult {
  winner: 1 | 2
  line: Array<[number, number]>
}

export type GomokuTacticTag =
  | 'win'
  | 'block_four'
  | 'make_four'
  | 'fork'
  | 'make_open_three'
  | 'block_three'
  | 'opening'
  | 'normal'

export interface GomokuAiChoice {
  row: number
  col: number
  tactic: GomokuTacticTag
  expression: ExpressionId
  banter: string
}

const DIRECTIONS: ReadonlyArray<[number, number]> = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
]

export function createEmptyBoard(size = BOARD_SIZE): Stone[][] {
  return Array.from({ length: size }, () => Array<Stone>(size).fill(0))
}

export function cloneBoard(board: Stone[][]): Stone[][] {
  return board.map((row) => [...row])
}

export function isBoardFull(board: Stone[][]): boolean {
  for (let r = 0; r < board.length; r++) {
    for (let c = 0; c < board[r].length; c++) {
      if (board[r][c] === 0) return false
    }
  }
  return true
}

export function checkWinner(board: Stone[][], lastRow: number, lastCol: number): GomokuWinResult | null {
  const size = board.length
  const stone = board[lastRow]?.[lastCol]
  if (stone !== 1 && stone !== 2) return null

  for (const [dr, dc] of DIRECTIONS) {
    const line: Array<[number, number]> = [[lastRow, lastCol]]
    for (let step = 1; step < size; step++) {
      const nr = lastRow + dr * step
      const nc = lastCol + dc * step
      if (nr < 0 || nr >= size || nc < 0 || nc >= size || board[nr][nc] !== stone) break
      line.push([nr, nc])
    }
    for (let step = 1; step < size; step++) {
      const nr = lastRow - dr * step
      const nc = lastCol - dc * step
      if (nr < 0 || nr >= size || nc < 0 || nc >= size || board[nr][nc] !== stone) break
      line.unshift([nr, nc])
    }
    if (line.length >= 5) {
      return { winner: stone, line }
    }
  }
  return null
}

interface PointThreatProfile {
  score: number
  isWin: boolean
  openFours: number
  rushFours: number
  openThrees: number
}

function evaluatePoint(board: Stone[][], r: number, c: number, stone: 1 | 2): PointThreatProfile {
  const size = board.length
  let score = 0
  let isWin = false
  let openFours = 0
  let rushFours = 0
  let openThrees = 0

  for (const [dr, dc] of DIRECTIONS) {
    let posCount = 0
    let posGapCount = 0
    let posOpen = false
    let posAfterGapOpen = false

    for (let step = 1; step <= 5; step++) {
      const nr = r + dr * step
      const nc = c + dc * step
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) break
      if (board[nr][nc] === stone) {
        posCount++
      } else if (board[nr][nc] === 0) {
        posOpen = true
        for (let g = step + 1; g <= step + 3; g++) {
          const gr = r + dr * g
          const gc = c + dc * g
          if (gr < 0 || gr >= size || gc < 0 || gc >= size) break
          if (board[gr][gc] === stone) posGapCount++
          else {
            if (board[gr][gc] === 0) posAfterGapOpen = true
            break
          }
        }
        break
      } else {
        break
      }
    }

    let negCount = 0
    let negGapCount = 0
    let negOpen = false
    let negAfterGapOpen = false

    for (let step = 1; step <= 5; step++) {
      const nr = r - dr * step
      const nc = c - dc * step
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) break
      if (board[nr][nc] === stone) {
        negCount++
      } else if (board[nr][nc] === 0) {
        negOpen = true
        for (let g = step + 1; g <= step + 3; g++) {
          const gr = r - dr * g
          const gc = c - dc * g
          if (gr < 0 || gr >= size || gc < 0 || gc >= size) break
          if (board[gr][gc] === stone) negGapCount++
          else {
            if (board[gr][gc] === 0) negAfterGapOpen = true
            break
          }
        }
        break
      } else {
        break
      }
    }

    const total = 1 + posCount + negCount
    const openEnds = (posOpen ? 1 : 0) + (negOpen ? 1 : 0)

    if (total >= 5) {
      isWin = true
      score += 1_000_000
      continue
    }

    if (total === 4) {
      if (openEnds === 2) {
        openFours++
        score += 120_000
      } else if (openEnds === 1) {
        rushFours++
        score += 22_000
      }
    } else if (total === 3) {
      if (openEnds === 2) {
        openThrees++
        score += 15_000
      } else if (openEnds === 1) {
        score += 2_200
      }
    } else if (total === 2) {
      if (openEnds === 2) score += 1_100
      else if (openEnds === 1) score += 220
    } else if (openEnds === 2) {
      score += 40
    }

    const posBroken = posOpen && posGapCount > 0 ? total + posGapCount : 0
    const negBroken = negOpen && negGapCount > 0 ? total + negGapCount : 0
    if (posBroken >= 4 || negBroken >= 4) {
      rushFours++
      score += 18_500
    } else if (
      (posBroken === 3 && negOpen && posAfterGapOpen) ||
      (negBroken === 3 && posOpen && negAfterGapOpen)
    ) {
      openThrees++
      score += 9_500
    }
  }

  if (openFours >= 1 || rushFours >= 2) {
    score += 90_000
  } else if (rushFours >= 1 && openThrees >= 1) {
    score += 70_000
  } else if (openThrees >= 2) {
    score += 55_000
  }

  const center = Math.floor(size / 2)
  score += Math.max(0, 16 - (Math.abs(r - center) + Math.abs(c - center)))

  return { score, isWin, openFours, rushFours, openThrees }
}

interface CandidateCell {
  row: number
  col: number
  atk: PointThreatProfile
  def: PointThreatProfile
  combined: number
}

function getCandidateMoves(
  board: Stone[][],
  aiStone: 1 | 2,
  defenseBias = 1.08,
  limit = 16
): CandidateCell[] {
  const size = board.length
  const oppStone: 1 | 2 = aiStone === 1 ? 2 : 1
  let hasAnyStone = false
  const near = new Set<number>()

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (board[r][c] !== 0) {
        hasAnyStone = true
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const nr = r + dr
            const nc = c + dc
            if (nr >= 0 && nr < size && nc >= 0 && nc < size && board[nr][nc] === 0) {
              near.add(nr * size + nc)
            }
          }
        }
      }
    }
  }

  if (!hasAnyStone) {
    const mid = Math.floor(size / 2)
    const atk = evaluatePoint(board, mid, mid, aiStone)
    const def = evaluatePoint(board, mid, mid, oppStone)
    return [{ row: mid, col: mid, atk, def, combined: 100 }]
  }

  const cells: CandidateCell[] = []
  for (const key of near) {
    const r = Math.floor(key / size)
    const c = key % size
    const atk = evaluatePoint(board, r, c, aiStone)
    const def = evaluatePoint(board, r, c, oppStone)
    cells.push({
      row: r,
      col: c,
      atk,
      def,
      combined: atk.score + def.score * defenseBias,
    })
  }

  cells.sort((a, b) => b.combined - a.combined)
  return cells.slice(0, limit)
}

function evaluateBoardStatic(board: Stone[][], aiStone: 1 | 2): number {
  const cands = getCandidateMoves(board, aiStone, 1.0, 10)
  if (cands.length === 0) return 0
  let bestAi = 0
  let bestOpp = 0
  let sumAi = 0
  let sumOpp = 0
  for (const c of cands) {
    if (c.atk.score > bestAi) bestAi = c.atk.score
    if (c.def.score > bestOpp) bestOpp = c.def.score
    sumAi += c.atk.score
    sumOpp += c.def.score
  }
  return bestAi * 1.4 + sumAi * 0.15 - (bestOpp * 1.55 + sumOpp * 0.15)
}

function pickRandom<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]
}

/**
 * 4-stage cat-like pet banter for Gomoku so the board feels consistent with Aibo's bond stage.
 */
function buildPetBanter(tactic: GomokuTacticTag, bond: number): { expression: ExpressionId; banter: string } {
  const stage = getBondStage(bond)
  const isShy = stage.id === 'shy'
  const isCozy = stage.id === 'cozy' || stage.id === 'bonded'

  switch (tactic) {
    case 'win':
      return {
        expression: '4OAO',
        banter: isShy
          ? '欸……我連成五顆了耶。'
          : isCozy
            ? '五連了喔～這次是我贏了，不准耍賴。'
            : '嘿，五顆連起來了！再來一局嗎？',
      }
    case 'block_four':
      return {
        expression: '5QAQ',
        banter: isShy
          ? '哇、差點被你連起來，先擋這裡……'
          : isCozy
            ? '喂差點被你偷襲！好險我有看到。'
            : '好險好險，這步不擋就輸了。',
      }
    case 'fork':
    case 'make_four':
      return {
        expression: '6i gi a ri',
        banter: isShy
          ? '那個……我這裡好像快連起來了喔。'
          : isCozy
            ? '四顆囉，看你怎麼擋～'
            : '換我進攻一下，小心看喔。',
      }
    case 'block_three':
      return {
        expression: '3clever',
        banter: isShy
          ? '這裡看起來有點危險，我先放一顆。'
          : isCozy
            ? '想偷連活三？先幫你卡掉。'
            : '這條我先擋一下。',
      }
    case 'make_open_three':
      return {
        expression: '3clever',
        banter: isShy
          ? '那我放這裡試試看……'
          : isCozy
            ? '慢慢鋪局中，換你。'
            : '連三顆了，輪到你囉。',
      }
    case 'opening':
      return {
        expression: 'default',
        banter: isShy
          ? '那……我下這裡喔。'
          : isCozy
            ? '開局暖身，看你怎麼走。'
            : '放好了，換你。',
      }
    default:
      return {
        expression: 'default',
        banter: pickRandom(
          isShy
            ? ['嗯……我放這裡。', '換你了。']
            : isCozy
              ? ['下好了，換你傷腦筋。', '放這邊，看看你怎麼接。', '輪到你囉。']
              : ['嗯，我走這步。', '換你囉。']
        ),
      }
  }
}

export function getGomokuUserWinLine(bond: number): { expression: ExpressionId; banter: string } {
  const stage = getBondStage(bond)
  if (stage.id === 'shy') return { expression: '4OAO', banter: '哇，你贏了……你好厲害喔。' }
  if (stage.id === 'warming') return { expression: '5QAQ', banter: '輸給你了，剛才那步沒注意到。' }
  if (stage.id === 'cozy') return { expression: '6i gi a ri', banter: '哼，才不是下輸，是我讓你一步而已……再來一局！' }
  return { expression: '5QAQ', banter: '好啦你最強了～等一下再陪我玩一盤嘛。' }
}

export function chooseGomokuMove(
  board: Stone[][],
  aiStone: 1 | 2,
  difficulty: GomokuDifficulty = 'standard',
  bond = 0
): GomokuAiChoice | null {
  const defenseBias = difficulty === 'casual' ? 0.92 : difficulty === 'master' ? 1.15 : 1.08
  const candidates = getCandidateMoves(board, aiStone, defenseBias, difficulty === 'master' ? 12 : 16)
  if (candidates.length === 0) return null

  const totalStones = board.flat().filter((v) => v !== 0).length
  const oppStone: 1 | 2 = aiStone === 1 ? 2 : 1

  const winMove = candidates.find((c) => c.atk.isWin)
  if (winMove) {
    return {
      row: winMove.row,
      col: winMove.col,
      tactic: 'win',
      ...buildPetBanter('win', bond),
    }
  }

  const mustBlock = candidates.find((c) => c.def.isWin)
  if (mustBlock && (difficulty !== 'casual' || Math.random() < 0.9)) {
    return {
      row: mustBlock.row,
      col: mustBlock.col,
      tactic: 'block_four',
      ...buildPetBanter('block_four', bond),
    }
  }

  if (difficulty !== 'casual') {
    const lethalAtk = candidates.find(
      (c) =>
        c.atk.openFours > 0 || (c.atk.rushFours > 0 && c.atk.openThrees > 0) || c.atk.rushFours >= 2
    )
    if (lethalAtk) {
      const tactic: GomokuTacticTag = lethalAtk.atk.openFours > 0 ? 'make_four' : 'fork'
      return {
        row: lethalAtk.row,
        col: lethalAtk.col,
        tactic,
        ...buildPetBanter(tactic, bond),
      }
    }
  }

  let chosen = candidates[0]

  if (difficulty === 'casual') {
    const pool = candidates.slice(0, Math.min(3, candidates.length))
    chosen = pool[Math.floor(Math.random() * pool.length)]
  } else if (difficulty === 'master' && totalStones >= 2) {
    const top = candidates.slice(0, Math.min(8, candidates.length))
    let bestVal = -Infinity
    for (const move of top) {
      const next = cloneBoard(board)
      next[move.row][move.col] = aiStone

      const oppReplies = getCandidateMoves(next, oppStone, 1.05, 6)
      let worstForAi = Infinity
      if (oppReplies.length === 0) {
        worstForAi = 0
      } else {
        for (const reply of oppReplies) {
          if (reply.atk.isWin) {
            worstForAi = -900_000
            break
          }
          const afterOpp = cloneBoard(next)
          afterOpp[reply.row][reply.col] = oppStone
          const score = evaluateBoardStatic(afterOpp, aiStone)
          if (score < worstForAi) worstForAi = score
          if (worstForAi <= bestVal) break
        }
      }
      const totalVal = worstForAi + move.combined * 0.08
      if (totalVal > bestVal) {
        bestVal = totalVal
        chosen = move
      }
    }
  } else if (
    candidates.length >= 2 &&
    candidates[0].combined < 14_000 &&
    candidates[1].combined >= candidates[0].combined * 0.92 &&
    Math.random() < 0.35
  ) {
    chosen = candidates[1]
  }

  let tactic: GomokuTacticTag = 'normal'
  if (totalStones <= 2) tactic = 'opening'
  else if (chosen.atk.openFours > 0 || chosen.atk.rushFours > 0) {
    tactic = chosen.atk.openThrees > 0 || chosen.atk.rushFours >= 2 ? 'fork' : 'make_four'
  } else if (chosen.atk.openThrees >= 2) tactic = 'fork'
  else if (chosen.def.openFours > 0 || chosen.def.rushFours > 0) tactic = 'block_four'
  else if (chosen.def.openThrees > 0) tactic = 'block_three'
  else if (chosen.atk.openThrees > 0) tactic = 'make_open_three'

  return {
    row: chosen.row,
    col: chosen.col,
    tactic,
    ...buildPetBanter(tactic, bond),
  }
}
