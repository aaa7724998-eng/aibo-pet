import { MessageCircle, RotateCcw, Trophy, Undo2 } from 'lucide-react'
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
import type { BoardGameStats, ExpressionId } from '../types/pet'

interface GomokuBoardProps {
  petName: string
  bond: number
  stats: BoardGameStats
  onPetReact: (banter: string, expression: ExpressionId) => void
  onGameComplete: (winner: 'user' | 'aibo' | 'draw') => void
  onDiscussGame: (message: string) => void
}

interface MoveRecord {
  row: number
  col: number
  stone: 1 | 2
}

const COL_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O']

export function GomokuBoard({
  petName,
  bond,
  stats,
  onPetReact,
  onGameComplete,
  onDiscussGame,
}: GomokuBoardProps) {
  const [board, setBoard] = useState<Stone[][]>(() => createEmptyBoard())
  const [history, setHistory] = useState<MoveRecord[]>([])
  const [difficulty, setDifficulty] = useState<GomokuDifficulty>('standard')
  const [userStone, setUserStone] = useState<1 | 2>(1)
  const [winner, setWinner] = useState<GomokuWinResult | null>(null)
  const [isDraw, setIsDraw] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [banter, setBanter] = useState('黑子你先走喔，我們來下一盤五子棋。')
  const aiTimerRef = useRef<number | null>(null)

  const clearAiTimer = () => {
    if (aiTimerRef.current !== null) {
      window.clearTimeout(aiTimerRef.current)
      aiTimerRef.current = null
    }
  }

  useEffect(() => clearAiTimer, [])

  const aiStone: 1 | 2 = userStone === 1 ? 2 : 1
  const lastMove = history[history.length - 1] ?? null
  const winSet = new Set((winner?.line ?? []).map(([r, c]) => `${r},${c}`))

  const startFreshGame = (nextUserStone: 1 | 2 = userStone) => {
    clearAiTimer()
    const fresh = createEmptyBoard()
    setWinner(null)
    setIsDraw(false)
    setThinking(false)
    if (nextUserStone === 2) {
      // Aibo plays Black opening at center (7, 7)
      fresh[7][7] = 1
      setBoard(fresh)
      setHistory([{ row: 7, col: 7, stone: 1 }])
      setBanter('這次換我執黑先下天元喔，你執白請接招！')
    } else {
      setBoard(fresh)
      setHistory([])
      setBanter('新的一盤開始，黑子你先請。')
    }
  }

  const handleToggleSide = (side: 1 | 2) => {
    if (side === userStone) return
    setUserStone(side)
    startFreshGame(side)
  }

  const handleUndo = () => {
    const minHist = userStone === 2 ? 3 : 2
    if (thinking || history.length < minHist) return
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
    afterUser[row][col] = userStone
    const nextHistory: MoveRecord[] = [...history, { row, col, stone: userStone }]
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
      const choice = chooseGomokuMove(afterUser, aiStone, difficulty, bond)
      if (!choice) {
        setIsDraw(true)
        setThinking(false)
        onGameComplete('draw')
        return
      }
      const afterAi = cloneBoard(afterUser)
      afterAi[choice.row][choice.col] = aiStone
      setBoard(afterAi)
      setHistory([...nextHistory, { row: choice.row, col: choice.col, stone: aiStone }])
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

  const gameFinished = Boolean(winner) || isDraw
  const discussPrompt = winner
    ? winner.winner === userStone
      ? `剛跟你下了 ${history.length} 手五子棋我贏了耶，你覺得我剛剛那步怎麼樣？`
      : `剛才那盤五子棋下了 ${history.length} 手居然輸給你了，你好會算喔！`
    : `剛跟你下了一盤 ${history.length} 手的五子棋竟然平手，超膠著的！`

  return (
    <div className="gomoku-wrap">
      {/* Persistent Scoreboard */}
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

      {/* Controls: Difficulty + Side swap + Undo/Reset */}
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

        <div style={{ display: 'flex', gap: 5 }}>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: '6px 8px' }}
            onClick={handleUndo}
            disabled={thinking || history.length < (userStone === 2 ? 3 : 2)}
            title="悔棋一步"
            aria-label="悔棋一步"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: '6px 8px' }}
            onClick={() => startFreshGame(userStone)}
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
          className={`seg-tab ${userStone === 1 ? 'active' : ''}`}
          onClick={() => handleToggleSide(1)}
        >
          ⚫ 你先手（黑子）
        </button>
        <button
          type="button"
          className={`seg-tab ${userStone === 2 ? 'active' : ''}`}
          onClick={() => handleToggleSide(2)}
        >
          ⚪ {petName} 先手（白子）
        </button>
      </div>

      <div className="gomoku-banter">
        <strong>{petName}：</strong>
        {thinking ? '嗯……我想一下喔…' : banter}
      </div>

      <div className="gomoku-coord-frame">
        <div className="gomoku-col-coords" aria-hidden="true">
          <span />
          {COL_LABELS.map((ch) => (
            <span key={ch}>{ch}</span>
          ))}
        </div>
        <div className="gomoku-board-row">
          <div className="gomoku-row-coords" aria-hidden="true">
            {Array.from({ length: BOARD_SIZE }, (_, i) => (
              <span key={i}>{i + 1}</span>
            ))}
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
                    aria-label={`${COL_LABELS[c]}${r + 1}`}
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
        </div>
      </div>

      <div className="field-hint" style={{ textAlign: 'center' }}>
        {winner
          ? winner.winner === userStone
            ? '🎉 你贏了！可以再戰一局或跟她聊聊這盤棋'
            : `${petName} 贏了！點右上角重開再來一局`
          : isDraw
            ? '這盤平手，點右上角再來一局'
            : `你是${userStone === 1 ? '黑子' : '白子'} · 已下 ${history.length} 手（${BOARD_SIZE}×${BOARD_SIZE}）`}
      </div>

      {gameFinished && (
        <button
          type="button"
          className="btn-primary"
          style={{ width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
          onClick={() => onDiscussGame(discussPrompt)}
        >
          <MessageCircle size={14} /> 跟 {petName} 聊聊這盤五子棋
        </button>
      )}
    </div>
  )
}
