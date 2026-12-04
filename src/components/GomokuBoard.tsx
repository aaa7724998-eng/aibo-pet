import { RotateCcw, Undo2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  BOARD_SIZE,
  checkWinner,
  chooseGomokuMove,
  cloneBoard,
  createEmptyBoard,
  getGomokuUserWinLine,
  type GomokuDifficulty,
  type GomokuWinResult,
  isBoardFull,
  type Stone,
} from '../services/gomokuEngine'
import type { ExpressionId } from '../types/pet'

interface GomokuBoardProps {
  petName: string
  bond: number
  onPetReact: (banter: string, expression: ExpressionId) => void
  onGameComplete: (winner: 'user' | 'aibo' | 'draw') => void
}

interface MoveRecord {
  row: number
  col: number
  stone: 1 | 2
}

export function GomokuBoard({ petName, bond, onPetReact, onGameComplete }: GomokuBoardProps) {
  const [board, setBoard] = useState<Stone[][]>(() => createEmptyBoard())
  const [history, setHistory] = useState<MoveRecord[]>([])
  const [difficulty, setDifficulty] = useState<GomokuDifficulty>('standard')
  const [winner, setWinner] = useState<GomokuWinResult | null>(null)
  const [isDraw, setIsDraw] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [banter, setBanter] = useState(`黑子你先走喔，我們來下一盤五子棋。`)
  const aiTimerRef = useRef<number | null>(null)

  const clearAiTimer = () => {
    if (aiTimerRef.current !== null) {
      window.clearTimeout(aiTimerRef.current)
      aiTimerRef.current = null
    }
  }

  useEffect(() => clearAiTimer, [])

  const lastMove = history[history.length - 1] ?? null
  const winSet = new Set((winner?.line ?? []).map(([r, c]) => `${r},${c}`))

  const resetGame = () => {
    clearAiTimer()
    setBoard(createEmptyBoard())
    setHistory([])
    setWinner(null)
    setIsDraw(false)
    setThinking(false)
    setBanter('新的一盤開始，黑子你先請。')
  }

  const handleUndo = () => {
    if (thinking || history.length < 2) return
    clearAiTimer()
    const trimmed = history.slice(0, -2)
    const nextBoard = createEmptyBoard()
    for (const m of trimmed) {
      nextBoard[m.row][m.col] = m.stone
    }
    setBoard(nextBoard)
    setHistory(trimmed)
    setWinner(null)
    setIsDraw(false)
    setBanter('好啦，讓你悔一步。')
  }

  const handleCellClick = (row: number, col: number) => {
    if (thinking || winner || isDraw || board[row][col] !== 0) return

    const afterUser = cloneBoard(board)
    afterUser[row][col] = 1
    const nextHistory: MoveRecord[] = [...history, { row, col, stone: 1 }]
    setBoard(afterUser)
    setHistory(nextHistory)

    const userWin = checkWinner(afterUser, row, col)
    if (userWin) {
      setWinner(userWin)
      const react = getGomokuUserWinLine(bond)
      setBanter(react.banter)
      onPetReact(react.banter, react.expression)
      onGameComplete('user')
      return
    }

    if (isBoardFull(afterUser)) {
      setIsDraw(true)
      setBanter('平手耶，棋盤都下滿了。')
      onGameComplete('draw')
      return
    }

    setThinking(true)
    clearAiTimer()
    aiTimerRef.current = window.setTimeout(() => {
      aiTimerRef.current = null
      const choice = chooseGomokuMove(afterUser, 2, difficulty, bond)
      if (!choice) {
        setIsDraw(true)
        setThinking(false)
        onGameComplete('draw')
        return
      }
      const afterAi = cloneBoard(afterUser)
      afterAi[choice.row][choice.col] = 2
      setBoard(afterAi)
      setHistory([...nextHistory, { row: choice.row, col: choice.col, stone: 2 }])
      setBanter(choice.banter)
      onPetReact(choice.banter, choice.expression)
      setThinking(false)

      const aiWin = checkWinner(afterAi, choice.row, choice.col)
      if (aiWin) {
        setWinner(aiWin)
        onGameComplete('aibo')
      } else if (isBoardFull(afterAi)) {
        setIsDraw(true)
        onGameComplete('draw')
      }
    }, 240)
  }

  return (
    <div className="gomoku-wrap">
      <div className="gomoku-top">
        <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)', flex: 1 }}>
          {(
            [
              ['casual', '輕鬆'],
              ['standard', '標準'],
              ['master', '認真'],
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

        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: '6px 9px' }}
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
            style={{ padding: '6px 9px' }}
            onClick={resetGame}
            title="重新開局"
            aria-label="重新開局"
          >
            <RotateCcw size={14} />
          </button>
        </div>
      </div>

      <div className="gomoku-banter">
        <strong>{petName}：</strong>
        {thinking ? '嗯……我想一下喔…' : banter}
      </div>

      <div className="gomoku-board" role="grid" aria-label="十五路五子棋盤">
        {board.map((rowArr, r) =>
          rowArr.map((cell, c) => {
            const isLast = lastMove?.row === r && lastMove?.col === c
            const isWinCell = winSet.has(`${r},${c}`)
            const isStar =
              (r === 3 || r === 7 || r === 11) && (c === 3 || c === 7 || c === 11)
            return (
              <button
                key={`${r}_${c}`}
                type="button"
                className={`gomoku-cell ${isWinCell ? 'win' : ''}`}
                onClick={() => handleCellClick(r, c)}
                disabled={thinking || Boolean(winner) || isDraw || cell !== 0}
                aria-label={`第 ${r + 1} 列第 ${c + 1} 行`}
              >
                {isStar && cell === 0 && <span className="gomoku-star" />}
                {cell !== 0 && (
                  <span
                    className={`gomoku-stone ${cell === 1 ? 'black' : 'white'} ${
                      isLast ? 'last' : ''
                    }`}
                  />
                )}
              </button>
            )
          })
        )}
      </div>

      <div className="field-hint" style={{ textAlign: 'center' }}>
        {winner
          ? winner.winner === 1
            ? '🎉 你贏了！點右上角重開再戰一局'
            : `${petName} 贏了！點右上角重開再來一局`
          : isDraw
            ? '這盤平手，點右上角再來一局'
            : `你是黑子 · ${petName} 是白子 · 已下 ${history.length} 手（${BOARD_SIZE}×${BOARD_SIZE}）`}
      </div>
    </div>
  )
}
