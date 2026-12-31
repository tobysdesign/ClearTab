'use client'

import React from 'react'
import dynamic from 'next/dynamic'
import { EMPTY_QUILL_CONTENT } from '@/shared/schema'
import styles from './task-editor.module.css'

// Quill's chunk loads on first open. Until it's in, TaskEditor shows a static stand-in
// that looks exactly like the editor (same box, placeholder or text), so there's no
// "Loading editor…" well that flashes and then swaps for the real editor.
const loadQuill = () => import('./quill-editor').then(mod => mod.QuillEditor)
let quillLoaded = false
const QuillEditor = dynamic(
  () => loadQuill().then(mod => { quillLoaded = true; return mod }),
  { ssr: false, loading: () => null }
)

// Warm the chunk once the app is idle so the first open usually has it already.
if (typeof window !== 'undefined') {
  const warm = () => { loadQuill().then(() => { quillLoaded = true }).catch(() => {}) }
  if ('requestIdleCallback' in window) (window as any).requestIdleCallback(warm, { timeout: 3000 })
  else setTimeout(warm, 1500)
}

function plainText(content: any): string {
  return (content?.ops || [])
    .map((op: any) => (typeof op.insert === 'string' ? op.insert : ''))
    .join('')
    .replace(/\n+$/, '')
}

interface TaskEditorProps {
  initialContent?: any
  onChange?: (content: any) => void
  onBlur?: () => void
  placeholder?: string
  className?: string
  readOnly?: boolean
  /** Start at one line and grow with the text (no 120px floor) — the task sheet's details. */
  autoHeight?: boolean
}

export function TaskEditor({
  initialContent,
  onChange,
  onBlur,
  placeholder = "Describe the task...",
  className,
  readOnly = false,
  autoHeight = false,
}: TaskEditorProps) {
  const wrapClass = `${styles.taskEditorWrapper} ${autoHeight ? styles.autoHeight : ''} ${className || ''}`
  // Use a ref to avoid re-renders on every keystroke
  const contentRef = React.useRef(initialContent || EMPTY_QUILL_CONTENT)

  // Update ref when initialContent changes
  React.useEffect(() => {
    if (initialContent) {
      contentRef.current = initialContent
    }
  }, [initialContent])

  const handleChange = React.useCallback((content: any) => {
    contentRef.current = content
    onChange?.(content)
  }, [onChange])

  const [ready, setReady] = React.useState(quillLoaded)
  React.useEffect(() => {
    if (ready) return
    let cancelled = false
    loadQuill().then(() => {
      quillLoaded = true
      if (!cancelled) setReady(true)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [ready])

  if (!ready) {
    const text = plainText(initialContent)
    return (
      <div className={wrapClass}>
        <div className={styles.taskEditorStandIn} aria-hidden="true">
          {text ? text : <span className={styles.taskEditorStandInPlaceholder}>{placeholder}</span>}
        </div>
      </div>
    )
  }

  return (
    <div className={wrapClass}>
      <QuillEditor
        key={`task-editor-${readOnly ? 'readonly' : 'editable'}`}
        value={contentRef.current}
        onChange={handleChange}
        onBlur={onBlur}
        placeholder={placeholder}
        readOnly={readOnly}
        editable={!readOnly}
        className={styles.taskEditorBase}
      />
    </div>
  )
}