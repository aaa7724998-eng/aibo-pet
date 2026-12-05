import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js'
import { MessageCircle, RotateCcw, Trophy, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { chooseChessMove, type ChessDifficulty, PIECE_ZH_NAME } from '../services/chessEngine'
import type { BoardGameStats, ExpressionId } from '../types/pet'

interface ChessBoardProps {
  petName: string
  stats: BoardGameStats
  onPetReact: (banter: string, expression: ExpressionId) => void
  onGameComplete: (winner: 'user' | 'aibo' | 'draw') => void
  onDiscussGame: (message: string) => void
}

const PIECE_GLYPH: Record<Color, Record<PieceSymbol, string>> = {
  w: { k: '♚\uFE0E', q: '♛\uFE0E', r: '♜\uFE0E', b: '♝\uFE0E', n: '♞\uFE0E', p: '♟\uFE0E' },
  b: { k: '♚\uFE0E', q: '♛\uFE0E', r: '♜\uFE0E', b: '♝\uFE0E', n: '♞\uFE0E', p: '♟\uFE0E' },
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const

export function ChessBoard({
  petName,
  stats,
  onPetReact,
  onGameComplete,
  onDiscussGame,
}: ChessBoardProps) {
  const [fen, setFen] = useState<string>(() => new Chess().fen())
  const [history, setHistory] = useState<Move[]>([])
  const [fenHistory, setFenHistory] = useState<string[]>(() => [new Chess().fen()])
  const [difficulty, setDifficulty] = useState<ChessDifficulty>('standard')
  const [userColor, setUserColor] = useState<Color>('w')
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null)
  const [pendingPromotion, setPendingPromotion] = useState<{ from: Square; to: Square } | null>(
    null
  )
  const [thinking, setThinking] = useState(false)
  const [banter, setBanter] = useState('西洋棋擺好囉！你執白先手，點你的棋子就會亮出可走的格子。')
  const [outcome, setOutcome] = useState<'user' | 'aibo' | 'draw' | null>(null)

  const aiColor: Color = userColor === 'w' ? 'b' : 'w'
  const aiTimerRef = useRef<number | null>(null)

  const clearTimer = useCallback(() => {
    if (aiTimerRef.current !== null) {
      window.clearTimeout(aiTimerRef.current)
      aiTimerRef.current = null
    }
  }, [])

  useEffect(() => () => clearTimer(), [clearTimer])

  const game = useMemo(() => new Chess(fen), [fen])
  const lastMove = history[history.length - 1] ?? null

  const legalTargets = useMemo(() => {
    if (!selectedSquare || outcome || thinking) return new Map<Square, Move[]>()
    const moves = game.moves({ square: selectedSquare, verbose: true })
    const map = new Map<Square, Move[]>()
    for (const m of moves) {
      const list = map.get(m.to) ?? []
      list.push(m)
      map.set(m.to, list)
    }
    return map
  }, [game, outcome, selectedSquare, thinking])

  const triggerAiMove = useCallback(
    (currentFen: string, currentHistory: Move[], currentFens: string[], diff: ChessDifficulty) => {
      setThinking(true)
      clearTimer()
      aiTimerRef.current = window.setTimeout(() => {
        const choice = chooseChessMove(currentFen, diff)
        setThinking(false)
        if (!choice) return

        const nextGame = new Chess(currentFen)
        const applied = nextGame.move(choice.move)
        const nextFen = nextGame.fen()
        setFen(nextFen)
        setHistory([...currentHistory, applied])
        setFenHistory([...currentFens, nextFen])
        setBanter(choice.banter)
        onPetReact(choice.banter, choice.expression)

        if (nextGame.isCheckmate()) {
          setOutcome('aibo')
          onGameComplete('aibo')
        } else if (nextGame.isDraw()) {
          setOutcome('draw')
          onGameComplete('draw')
        }
      }, 280)
    },
    [clearTimer, onGameComplete, onPetReact]
  )

  const startFreshGame = useCallback(
    (nextColor: Color = userColor, nextDiff: ChessDifficulty = difficulty) => {
      clearTimer()
      const fresh = new Chess()
      const initFen = fresh.fen()
      setFen(initFen)
      setHistory([])
      setFenHistory([initFen])
      setSelectedSquare(null)
      setPendingPromotion(null)
      setOutcome(null)
      setThinking(false)

      if (nextColor === 'b') {
        setBanter('那這次換我執白先走一步喔！')
        triggerAiMove(initFen, [], [initFen], nextDiff)
      } else {
        setBanter('新的一盤西洋棋開始，你執白先請！')
      }
    },
    [clearTimer, difficulty, triggerAiMove, userColor]
  )

  const commitUserMove = (from: Square, to: Square, promotion?: PieceSymbol) => {
    const nextGame = new Chess(fen)
    const move = nextGame.move({ from, to, promotion })
    if (!move) return
    const nextFen = nextGame.fen()
    const nextHistory = [...history, move]
    const nextFens = [...fenHistory, nextFen]
    setFen(nextFen)
    setHistory(nextHistory)
    setFenHistory(nextFens)
    setSelectedSquare(null)
    setPendingPromotion(null)

    if (nextGame.isCheckmate()) {
      setOutcome('user')
      const line = '哇，被你將死了……這步好厲害！'
      setBanter(line)
      onPetReact(line, '4OAO')
      onGameComplete('user')
      return
    }
    if (nextGame.isDraw()) {
      setOutcome('draw')
      const line = '這局和棋了耶，雙方都守得超緊！'
      setBanter(line)
      onPetReact(line, '3clever')
      onGameComplete('draw')
      return
    }

    triggerAiMove(nextFen, nextHistory, nextFens, difficulty)
  }

  const handleSquareClick = (sq: Square) => {
    if (thinking || outcome || pendingPromotion) return
    if (game.turn() !== userColor) return

    if (selectedSquare && legalTargets.has(sq)) {
      const candidates = legalTargets.get(sq) ?? []
      if (candidates.some((m) => Boolean(m.promotion))) {
        setPendingPromotion({ from: selectedSquare, to: sq })
        return
      }
      commitUserMove(selectedSquare, sq)
      return
    }

    const piece = game.get(sq)
    if (piece && piece.color === userColor) {
      setSelectedSquare(selectedSquare === sq ? null : sq)
    } else {
      setSelectedSquare(null)
    }
  }

  const handleUndo = () => {
    const stepsBack = userColor === 'w' ? 2 : 2
    if (thinking || history.length < stepsBack || fenHistory.length <= stepsBack) return
    clearTimer()
    const nextHistory = history.slice(0, -stepsBack)
    const nextFens = fenHistory.slice(0, -stepsBack)
    setHistory(nextHistory)
    setFenHistory(nextFens)
    setFen(nextFens[nextFens.length - 1])
    setSelectedSquare(null)
    setPendingPromotion(null)
    setOutcome(null)
    setBanter('好喔，讓你退回一步重新想一下。')
  }

  const displayRanks = userColor === 'w' ? RANKS : [...RANKS].reverse()
  const displayFiles = userColor === 'w' ? FILES : [...FILES].reverse()
  const kingInCheckSq = useMemo(() => {
    if (!game.inCheck()) return null
    const turn = game.turn()
    const b = game.board()
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = b[r][c]
        if (p && p.type === 'k' && p.color === turn) {
          return `${FILES[c]}${8 - r}` as Square
        }
      }
    }
    return null
  }, [game])

  const discussMsg =
    outcome === 'user'
      ? `剛才跟你下了 ${history.length} 手西洋棋我贏了耶，這局好玩嗎？`
      : outcome === 'aibo'
        ? `剛才那盤西洋棋走了 ${history.length} 手被你將死了，你什麼時候這麼會下西洋棋的！`
        : `剛跟你下了 ${history.length} 手西洋棋竟然和局了，太刺激了吧！`

  return (
    <div className="gomoku-wrap">
      <div className="game-scoreboard">
        <span className="game-score-pill">
          <Trophy size={12} /> 你勝 <strong>{stats.userWins}</strong>
        </span>
        <span className="game-score-pill">
          {petName} 勝 <strong>{stats.aiboWins}</strong>
        </span>
        <span className="game-score-pill">
          和局 <strong>{stats.draws}</strong>
        </span>
      </div>

      <div className="gomoku-top">
        <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)', flex: 1 }}>
          {(
            [
              ['casual', '輕鬆'],
              ['standard', '標準'],
              ['master', '大師'],
            ] as const
          ).map(([d, label]) => (
            <button
              key={d}
              type="button"
              className={`chip-opt ${difficulty === d ? 'selected' : ''}`}
              onClick={() => setDifficulty(d)}
              style={{ padding: '5px 6px', fontSize: 12 }}
            >
              {label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 5 }}>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: '6px 8px' }}
            onClick={handleUndo}
            disabled={thinking || history.length < 2}
            title="悔棋一步"
            aria-label="悔棋一步"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: '6px 8px' }}
            onClick={() => startFreshGame(userColor, difficulty)}
            title="重新開局"
            aria-label="重新開局"
          >
            <RotateCcw size={14} />
          </button>
        </div>
      </div>

      <div className="seg-tabs" style={{ marginTop: -2 }}>
        <button
          type="button"
          className={`seg-tab ${userColor === 'w' ? 'active' : ''}`}
          onClick={() => {
            if (userColor !== 'w') {
              setUserColor('w')
              startFreshGame('w', difficulty)
            }
          }}
        >
          ♔ 你執白先手
        </button>
        <button
          type="button"
          className={`seg-tab ${userColor === 'b' ? 'active' : ''}`}
          onClick={() => {
            if (userColor !== 'b') {
              setUserColor('b')
              startFreshGame('b', difficulty)
            }
          }}
        >
          ♚ {petName} 執白先手
        </button>
      </div>

      <div className="gomoku-banter">
        <strong>{petName}：</strong>
        {thinking ? '嗯……讓我想一下這步…' : banter}
      </div>

      {pendingPromotion && (
        <div className="chess-promo-bar">
          <span style={{ fontSize: 12, fontWeight: 700 }}>兵升變選擇：</span>
          {(['q', 'r', 'b', 'n'] as const).map((p) => (
            <button
              key={p}
              type="button"
              className="btn-secondary"
              style={{ padding: '4px 10px', fontSize: 13 }}
              onClick={() => commitUserMove(pendingPromotion.from, pendingPromotion.to, p)}
            >
              {PIECE_GLYPH[userColor][p]} {PIECE_ZH_NAME[p]}
            </button>
          ))}
        </div>
      )}

      <div className="chess-board" role="grid" aria-label="西洋棋盤">
        {displayRanks.map((rank, rIdx) =>
          displayFiles.map((file, fIdx) => {
            const sq = `${file}${rank}` as Square
            const piece = game.get(sq)
            const isLight = (rIdx + fIdx) % 2 === 0
            const isSelected = selectedSquare === sq
            const isLegal = legalTargets.has(sq)
            const isLast = lastMove?.from === sq || lastMove?.to === sq
            const isCheck = kingInCheckSq === sq

            return (
              <button
                key={sq}
                type="button"
                className={`chess-sq ${isLight ? 'light' : 'dark'} ${isSelected ? 'selected' : ''} ${
                  isLast ? 'last' : ''
                } ${isCheck ? 'check' : ''}`}
                onClick={() => handleSquareClick(sq)}
                aria-label={sq}
              >
                {fIdx === 0 && <span className="chess-rank-label">{rank}</span>}
                {rIdx === 7 && <span className="chess-file-label">{file}</span>}
                {piece && (
                  <span className={`chess-piece ${piece.color === 'w' ? 'white' : 'black'}`}>
                    {PIECE_GLYPH[piece.color][piece.type]}
                  </span>
                )}
                {isLegal && (
                  <span className={piece ? 'chess-capture-ring' : 'chess-legal-dot'} />
                )}
              </button>
            )
          })
        )}
      </div>

      <div className="field-hint" style={{ textAlign: 'center' }}>
        {outcome === 'user'
          ? '🎉 將死獲勝！'
          : outcome === 'aibo'
            ? `${petName} 獲勝！點右上角再來一盤`
            : outcome === 'draw'
              ? '這盤和局！'
              : `你執${userColor === 'w' ? '白' : '黑'} · ${petName} 執${aiColor === 'w' ? '白' : '黑'} · 已走 ${history.length} 手`}
      </div>

      {outcome && (
        <button
          type="button"
          className="btn-primary"
          style={{ width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
          onClick={() => onDiscussGame(discussMsg)}
        >
          <MessageCircle size={14} /> 跟 {petName} 聊聊這盤西洋棋
        </button>
      )}
    </div>
  )
}
