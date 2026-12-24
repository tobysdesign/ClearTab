export type WidgetId = 'notes' | 'schedule' | 'weather' | 'countdown' | 'tasks'

export interface WidgetState {
  id: WidgetId
  isVisible: boolean
  dimensions?: {
    width?: number
    height?: number
  }
} 