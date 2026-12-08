import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  errorMessage: string | null
}

/**
 * Root React ErrorBoundary so any unexpected render exception displays a warm,
 * diagnostic recovery card instead of a silent white screen.
 */
export class AppErrorBoundary extends Component<Props, State> {
  state: State = { errorMessage: null }

  static getDerivedStateFromError(error: Error): State {
    return { errorMessage: error?.message || '發生未預期的畫面錯誤' }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[AiboPet] Uncaught render error:', error, info.componentStack)
  }

  render() {
    if (!this.state.errorMessage) return this.props.children

    return (
      <div
        style={{
          minHeight: '100dvh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          background: '#FAF6F0',
          color: '#2F2621',
          textAlign: 'center',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        <div style={{ fontSize: 34, marginBottom: 10 }}>🐾</div>
        <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>Aibo 剛剛打了一個小瞌睡</h2>
        <p style={{ margin: '0 0 16px', fontSize: 13, color: '#6E5F56', maxWidth: 320, lineHeight: 1.55 }}>
          畫面載入時遇到一點狀況（你的記憶與對話都安全留著），按下面重新喚醒就好。
        </p>
        <pre
          style={{
            margin: '0 0 18px',
            padding: '8px 12px',
            borderRadius: 10,
            background: '#EFE7DC',
            fontSize: 11,
            maxWidth: '90vw',
            overflowX: 'auto',
            color: '#7A3E32',
          }}
        >
          {this.state.errorMessage}
        </pre>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{
            border: 0,
            borderRadius: 999,
            padding: '10px 22px',
            fontSize: 14,
            fontWeight: 600,
            background: '#D97862',
            color: '#fff',
            cursor: 'pointer',
          }}
        >
          重新喚醒 Aibo
        </button>
      </div>
    )
  }
}
