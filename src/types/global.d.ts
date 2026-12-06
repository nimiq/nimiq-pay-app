interface TaskMetadata {
  type: TaskType
  options: string[]
  id: string
  time: number
}

interface Task {
  description: string
  id: string
  metadata: TaskMetadata
  order: number
  parent_task_id: string | null
  reward_amount: number
  status: string
  task_prover_function: string
}

type TaskType = 'question' | 'text-input' | 'yt-video'

interface Toast {
  message: string
  /** Shown under `message`, which then becomes the toast's title. */
  subtitle?: string
  type?: 'success' | 'warning' | 'error' | 'spinner'
  keepOpen?: boolean
  duration?: number
  action?: { label: string, run: () => void }
  position?: 'top' | 'bottom'
  /** The id of the element the toast sits next to. */
  positionAnchor?: string
  /** Set on the toast element. */
  htmlAttributes?: Record<string, string>
  /** Called once the toast is gone, also when a newer toast replaced it before it showed. */
  onDidDismiss?: () => void
}
