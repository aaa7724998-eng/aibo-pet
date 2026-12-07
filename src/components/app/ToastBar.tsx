export function ToastBar({ message }: { message?: string | null }) {
  if (!message) return null
  return (
    <div className="toast-bar" role="status">
      {message}
    </div>
  )
}
