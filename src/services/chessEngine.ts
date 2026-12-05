import { Chess, type Color, type Move, type PieceSymbol } from 'chess.js'
import type { ExpressionId } from '../types/pet'

export type ChessDifficulty = 'casual' | 'standard' | 'master'

export type ChessTacticTag =
  | 'checkmate'
  | 'check'
  | 'castle'
  | 'promotion'
  | 'capture_major'
  | 'capture_minor'
  | 'opening'
  | 'normal'

export interface ChessAiChoice {
  move: Move
  tactic: ChessTacticTag
  expression: ExpressionId
  banter: string
}

export const PIECE_ZH_NAME: Record<PieceSymbol, string> = {
  p: '兵',
  n: '騎士',
  b: '主教',
  r: '城堡',
  q: '皇后',
  k: '國王',
}

const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20_000,
}

const PST: Record<PieceSymbol, number[][]> = {
  p: [
    [0, 0, 0, 0, 0, 0, 0, 0],
    [50, 50, 50, 50, 50, 50, 50, 50],
    [10, 10, 20, 30, 30, 20, 10, 10],
    [5, 5, 10, 27, 27, 10, 5, 5],
    [0, 0, 0, 24, 24, 0, 0, 0],
    [5, -5, -10, 0, 0, -10, -5, 5],
    [5, 10, 10, -20, -20, 10, 10, 5],
    [0, 0, 0, 0, 0, 0, 0, 0],
  ],
  n: [
    [-50, -40, -30, -30, -30, -30, -40, -50],
    [-40, -20, 0, 0, 0, 0, -20, -40],
    [-30, 0, 10, 15, 15, 10, 0, -30],
    [-30, 5, 15, 20, 20, 15, 5, -30],
    [-30, 0, 15, 20, 20, 15, 0, -30],
    [-30, 5, 10, 15, 15, 10, 5, -30],
    [-40, -20, 0, 5, 5, 0, -20, -40],
    [-50, -40, -30, -30, -30, -30, -40, -50],
  ],
  b: [
    [-20, -10, -10, -10, -10, -10, -10, -20],
    [-10, 0, 0, 0, 0, 0, 0, -10],
    [-10, 0, 8, 10, 10, 8, 0, -10],
    [-10, 5, 5, 10, 10, 5, 5, -10],
    [-10, 0, 10, 10, 10, 10, 0, -10],
    [-10, 10, 10, 10, 10, 10, 10, -10],
    [-10, 5, 0, 0, 0, 0, 5, -10],
    [-20, -10, -10, -10, -10, -10, -10, -20],
  ],
  r: [
    [0, 0, 0, 0, 0, 0, 0, 0],
    [5, 10, 10, 10, 10, 10, 10, 5],
    [-5, 0, 0, 0, 0, 0, 0, -5],
    [-5, 0, 0, 0, 0, 0, 0, -5],
    [-5, 0, 0, 0, 0, 0, 0, -5],
    [-5, 0, 0, 0, 0, 0, 0, -5],
    [-5, 0, 0, 0, 0, 0, 0, -5],
    [0, 0, 0, 6, 6, 0, 0, 0],
  ],
  q: [
    [-20, -10, -10, -5, -5, -10, -10, -20],
    [-10, 0, 0, 0, 0, 0, 0, -10],
    [-10, 0, 5, 5, 5, 5, 0, -10],
    [-5, 0, 5, 5, 5, 5, 0, -5],
    [0, 0, 5, 5, 5, 5, 0, -5],
    [-10, 5, 5, 5, 5, 5, 0, -10],
    [-10, 0, 5, 0, 0, 0, 0, -10],
    [-20, -10, -10, -5, -5, -10, -10, -20],
  ],
  k: [
    [-30, -40, -40, -50, -50, -40, -40, -30],
    [-30, -40, -40, -50, -50, -40, -40, -30],
    [-30, -40, -40, -50, -50, -40, -40, -30],
    [-30, -40, -40, -50, -50, -40, -40, -30],
    [-20, -30, -30, -40, -40, -30, -30, -20],
    [-10, -20, -20, -20, -20, -20, -20, -10],
    [20, 20, 0, 0, 0, 0, 20, 20],
    [20, 30, 10, 0, 0, 10, 30, 20],
  ],
}

export function evaluateChessBoard(game: Chess, perspective: Color): number {
  if (game.isCheckmate()) {
    return game.turn() === perspective ? -99_999 : 99_999
  }
  if (
    game.isDraw() ||
    game.isStalemate() ||
    game.isThreefoldRepetition() ||
    game.isInsufficientMaterial()
  ) {
    return 0
  }

  const board = game.board()
  let score = 0
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const piece = board[r][c]
      if (!piece) continue
      const pstRow = piece.color === 'w' ? r : 7 - r
      const val = PIECE_VALUES[piece.type] + PST[piece.type][pstRow][c]
      score += piece.color === perspective ? val : -val
    }
  }
  return score
}

function scoreMoveOrdering(move: Move): number {
  let score = 0
  if (move.captured) {
    score += 10 * PIECE_VALUES[move.captured] - PIECE_VALUES[move.piece]
  }
  if (move.promotion) {
    score += PIECE_VALUES[move.promotion] * 8
  }
  if (move.san.includes('#')) score += 50_000
  else if (move.san.includes('+')) score += 300
  if (move.isKingsideCastle() || move.isQueensideCastle()) score += 120
  return score
}

function minimax(
  game: Chess,
  depth: number,
  alpha: number,
  beta: number,
  maximizing: boolean,
  perspective: Color
): number {
  if (depth === 0 || game.isGameOver()) {
    const evalScore = evaluateChessBoard(game, perspective)
    if (evalScore > 90_000) return evalScore + depth * 50
    if (evalScore < -90_000) return evalScore - depth * 50
    return evalScore
  }

  const moves = game.moves({ verbose: true })
  moves.sort((a, b) => scoreMoveOrdering(b) - scoreMoveOrdering(a))

  if (maximizing) {
    let maxEval = -Infinity
    for (const move of moves) {
      game.move(move)
      const val = minimax(game, depth - 1, alpha, beta, false, perspective)
      game.undo()
      if (val > maxEval) maxEval = val
      if (val > alpha) alpha = val
      if (beta <= alpha) break
    }
    return maxEval
  }

  let minEval = Infinity
  for (const move of moves) {
    game.move(move)
    const val = minimax(game, depth - 1, alpha, beta, true, perspective)
    game.undo()
    if (val < minEval) minEval = val
    if (val < beta) beta = val
    if (beta <= alpha) break
  }
  return minEval
}

function pickRandom<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]
}

function buildChessBanter(
  move: Move,
  afterGame: Chess,
  plyCount: number
): { tactic: ChessTacticTag; expression: ExpressionId; banter: string } {
  const san = move.san
  if (afterGame.isCheckmate()) {
    return {
      tactic: 'checkmate',
      expression: '4OAO',
      banter: pickRandom([
        `將死（${san}）！這局被我拿下了，要不要再來一盤？`,
        `Checkmate（${san}）！剛才那步好像剛好走進去了呢。`,
      ]),
    }
  }
  if (afterGame.inCheck()) {
    return {
      tactic: 'check',
      expression: '6i gi a ri',
      banter: pickRandom([
        `將軍！（${san}）你的國王要搬一下位置囉～`,
        `${san} 將你一軍！看看你打算怎麼化解。`,
      ]),
    }
  }
  if (move.promotion) {
    return {
      tactic: 'promotion',
      expression: '4OAO',
      banter: `小兵走到底線升變成${PIECE_ZH_NAME[move.promotion]}啦（${san}）！`,
    }
  }
  if (move.isKingsideCastle() || move.isQueensideCastle()) {
    return {
      tactic: 'castle',
      expression: '3clever',
      banter: `王車易位（${san}），先把國王藏好再慢慢走。`,
    }
  }
  if (move.captured === 'q' || move.captured === 'r') {
    const capName = PIECE_ZH_NAME[move.captured]
    return {
      tactic: 'capture_major',
      expression: '6i gi a ri',
      banter: pickRandom([
        `這顆${capName}我悄悄收下囉（${san}）！`,
        `抓到機會吃掉你的${capName}（${san}）～`,
      ]),
    }
  }
  if (move.captured) {
    const capName = PIECE_ZH_NAME[move.captured]
    return {
      tactic: 'capture_minor',
      expression: '3clever',
      banter: pickRandom([
        `順手吃掉一顆${capName}（${san}）。`,
        `這顆${capName}我先拿走了（${san}），換你喔。`,
      ]),
    }
  }
  if (plyCount <= 6) {
    return {
      tactic: 'opening',
      expression: 'default',
      banter: pickRandom([
        `開局走 ${san}，先佔一點中間的位置。`,
        `我走 ${san} 舒展一下棋子，換你囉。`,
      ]),
    }
  }
  return {
    tactic: 'normal',
    expression: 'default',
    banter: pickRandom([
      `我走 ${san}，換你！`,
      `這步走 ${san}，慢慢看後面怎麼變化。`,
      `落子 ${san}，換你思考一下。`,
    ]),
  }
}

export function chooseChessMove(
  fen: string,
  difficulty: ChessDifficulty = 'standard'
): ChessAiChoice | null {
  const game = new Chess(fen)
  const moves = game.moves({ verbose: true })
  if (moves.length === 0) return null

  const aiColor = game.turn()
  moves.sort((a, b) => scoreMoveOrdering(b) - scoreMoveOrdering(a))

  for (const move of moves) {
    game.move(move)
    if (game.isCheckmate()) {
      const commentary = buildChessBanter(move, game, game.history().length)
      return { move, ...commentary }
    }
    game.undo()
  }

  const depth = difficulty === 'casual' ? 1 : difficulty === 'master' ? 3 : 2
  const scored: Array<{ move: Move; score: number }> = []

  let alpha = -Infinity
  const beta = Infinity

  for (const move of moves) {
    game.move(move)
    const val = minimax(game, depth - 1, alpha, beta, false, aiColor)
    game.undo()
    scored.push({ move, score: val })
    if (val > alpha && difficulty !== 'casual') {
      alpha = val
    }
  }

  scored.sort((a, b) => b.score - a.score)

  let chosen = scored[0].move
  if (difficulty === 'casual' && scored.length > 1) {
    const reasonable = scored.filter((s) => s.score >= scored[0].score - 220).slice(0, 4)
    const pool = reasonable.length > 0 ? reasonable : scored.slice(0, 2)
    chosen = pool[Math.floor(Math.random() * pool.length)].move
  } else if (difficulty === 'standard' && scored.length >= 2) {
    const nearBest = scored.filter((s) => s.score >= scored[0].score - 18).slice(0, 3)
    if (nearBest.length > 1) {
      chosen = nearBest[Math.floor(Math.random() * nearBest.length)].move
    }
  }

  const afterGame = new Chess(fen)
  afterGame.move(chosen)
  const plyCount = (afterGame.moveNumber() - 1) * 2 + (afterGame.turn() === 'b' ? 1 : 2)
  const commentary = buildChessBanter(chosen, afterGame, plyCount)
  return { move: chosen, ...commentary }
}
