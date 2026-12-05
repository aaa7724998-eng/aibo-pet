import { lazy, memo, Suspense } from 'react'
import type { BoardGameStats, ExpressionId } from '../../types/pet'

const ChessBoard = lazy(() =>
  import('../ChessBoard').then((m) => ({ default: m.ChessBoard }))
)
const GomokuBoard = lazy(() =>
  import('../GomokuBoard').then((m) => ({ default: m.GomokuBoard }))
)

export type BoardGame = 'gomoku' | 'chess'

export interface BoardGamesPanelProps {
  boardGame: BoardGame
  onChangeBoardGame: (game: BoardGame) => void
  petName: string
  bond: number
  gomokuStats: BoardGameStats
  chessStats: BoardGameStats
  onGomokuReact: (banter: string, expression: ExpressionId) => void
  onGomokuComplete: (winner: 'user' | 'aibo' | 'draw') => void
  onChessComplete: (winner: 'user' | 'aibo' | 'draw') => void
  onDiscussInChat: (message: string) => void
  onClose: () => void
}

export const BoardGamesPanel = memo(function BoardGamesPanel({
  boardGame,
  onChangeBoardGame,
  petName,
  bond,
  gomokuStats,
  chessStats,
  onGomokuReact,
  onGomokuComplete,
  onChessComplete,
  onDiscussInChat,
  onClose,
}: BoardGamesPanelProps) {
  return (
    <div className="care-section">
      <div className="seg-tabs">
        <button
          type="button"
          className={`seg-tab ${boardGame === 'gomoku' ? 'active' : ''}`}
          onClick={() => onChangeBoardGame('gomoku')}
        >
          ⚫ 五子棋
        </button>
        <button
          type="button"
          className={`seg-tab ${boardGame === 'chess' ? 'active' : ''}`}
          onClick={() => onChangeBoardGame('chess')}
        >
          ♟️ 西洋棋
        </button>
      </div>

      <Suspense
        fallback={
          <div className="quota-card" style={{ textAlign: 'center', padding: '24px 12px' }}>
            棋盤準備中…
          </div>
        }
      >
        {boardGame === 'gomoku' ? (
          <GomokuBoard
            petName={petName}
            bond={bond}
            stats={gomokuStats}
            onPetReact={onGomokuReact}
            onGameComplete={onGomokuComplete}
            onDiscussGame={(msg) => {
              onClose()
              onDiscussInChat(msg)
            }}
          />
        ) : (
          <ChessBoard
            petName={petName}
            stats={chessStats}
            onPetReact={onGomokuReact}
            onGameComplete={onChessComplete}
            onDiscussGame={(msg) => {
              onClose()
              onDiscussInChat(msg)
            }}
          />
        )}
      </Suspense>
    </div>
  )
})
