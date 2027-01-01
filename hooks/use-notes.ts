import { useState, useCallback, useRef } from 'react'
import type { Note } from '@/shared/schema'
import type { ActionResponse } from '@/types/actions'
import { api } from '@/lib/api-client'
import { publishSync } from '@/lib/live-sync'
import { discardEntry, getPendingEntry } from '@/lib/save-outbox'

async function fetchNotesOnce(): Promise<Note[]> {
  const res = await api.get('/api/notes');
  if (!res.ok) {
    const errorText = await res.text();
    console.error(`Network response was not ok: ${res.status} ${res.statusText}`, errorText);
    throw new Error(`Network response was not ok: ${res.status} ${res.statusText}`);
  }
  const body: ActionResponse<Note[]> = await res.json();
  if (body.success) {
    // Edits still waiting in the save outbox (failed / offline / from a closed tab) win over
    // the server copy until they're sent — so they never seem to vanish.
    return (body.data || []).map((note) => {
      const pending = getPendingEntry('note', note.id)
      return pending ? ({ ...note, ...pending.payload } as Note) : note
    });
  }
  console.error("Failed to fetch notes:", body.error);
  throw new Error(body.error || 'Failed to fetch notes');
}

async function getNotes(): Promise<Note[]> {
  try {
    let notes: Note[];
    try {
      notes = await fetchNotesOnce();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 900));
      notes = await fetchNotesOnce();
    }
    try {
      window.localStorage.setItem('cleartab_cached_notes_v1', JSON.stringify(notes));
    } catch {
      // Ignore storage errors
    }
    return notes;
  } catch (error) {
    console.error("Error in getNotes:", error);
    try {
      const cachedRaw = window.localStorage.getItem('cleartab_cached_notes_v1');
      if (cachedRaw) {
        const cachedNotes = JSON.parse(cachedRaw);
        if (Array.isArray(cachedNotes)) return cachedNotes;
      }
    } catch {
      // Ignore cache read errors
    }
    return [];
  }
}

async function createNote(newNote: Partial<Note> & { temporaryId?: string }): Promise<Note> {
  const res = await api.post('/api/notes', newNote)
  if (!res.ok) {
    throw new Error('Network response was not ok')
  }
  const body: ActionResponse<Note> = await res.json()
  if (body.success && body.data) {
    return body.data
  }
  throw new Error(body.error || 'Failed to create note')
}

async function updateNote(
  updatedNote: Partial<Note> & { id: string }
): Promise<Note> {
  const { id, ...data } = updatedNote
  const res = await api.put(`/api/notes`, { noteId: id, ...data })

  if (!res.ok) {
    const errorText = await res.text()
    console.error(`Failed to update note: ${res.status} ${res.statusText}`, errorText)
    throw new Error(`Failed to update note: ${errorText}`)
  }

  const body: ActionResponse<Note> = await res.json()
  if (body.success && body.data) {
    return body.data
  }

  throw new Error(body.error || 'Failed to update note')
}

async function deleteNote(id: string): Promise<{ id: string }> {
  const res = await api.delete(`/api/notes?id=${encodeURIComponent(id)}`)
  if (!res.ok) {
    const errorText = await res.text()
    console.error(`Failed to delete note: ${res.status} ${res.statusText}`, errorText)
    throw new Error(`Failed to delete note: ${errorText}`)
  }
  const body = await res.json()
  if (!body.success) {
    throw new Error(body.error || 'Failed to delete note')
  }
  return { id }
}

const updatedMs = (n?: Partial<Note> | null) =>
  n?.updatedAt ? new Date(n.updatedAt as unknown as string).getTime() || 0 : 0

function getInitialCachedNotes(): Note[] {
  if (typeof window === 'undefined') return []
  try {
    const cachedRaw = window.localStorage.getItem('cleartab_cached_notes_v1')
    if (cachedRaw) {
      const parsed = JSON.parse(cachedRaw)
      if (Array.isArray(parsed) && parsed.length > 0) return parsed
    }
  } catch {}
  return []
}

export function useNotes() {
  const [notes, setNotes] = useState<Note[]>(getInitialCachedNotes)
  const initialHadNotes = useRef(notes.length > 0)
  const [isLoadingNotes, setIsLoadingNotes] = useState(!initialHadNotes.current)
  const [notesError, setNotesError] = useState<Error | null>(null)
  const hasLoadedOnceRef = useRef(initialHadNotes.current)

  // Load notes on mount or refresh silently when a note is created elsewhere
  const loadNotes = useCallback(async () => {
    if (!hasLoadedOnceRef.current) {
      setIsLoadingNotes(true)
    }
    setNotesError(null)
    try {
      const data = await getNotes()
      setNotes(data)
      hasLoadedOnceRef.current = true
    } catch (error) {
      console.error('Error loading notes:', error)
      setNotesError(error as Error)
    } finally {
      setIsLoadingNotes(false)
    }
  }, [])

  // Create note locally first, then sync to server
  const createNoteMutation = {
    mutate: async (newNote: Partial<Note> & { temporaryId?: string }) => {
      try {
        const savedNote = await createNote(newNote)
        // Stamp the draft's id (passed as temporaryId) as a stable client key so the
        // sidebar list keeps the SAME element across the draft→saved swap — no remount,
        // no visual jump. Loaded notes have no _clientKey and key by their real id.
        const withKey = { ...savedNote, _clientKey: newNote.temporaryId ?? savedNote.id } as Note
        // (An idempotent retry can return a note that's already listed — don't add it twice.)
        setNotes(prev => [withKey, ...prev.filter(n => n.id !== withKey.id)])
        publishSync<Note>({ kind: 'notes', op: 'upsert', item: savedNote })
        return withKey
      } catch (error) {
        throw error
      }
    }
  }

  // Update note locally first, then sync to server
  const updateNoteMutation = {
    mutate: async (updatedNote: Partial<Note> & { id: string }) => {
      try {
        const savedNote = await updateNote(updatedNote)
        setNotes(prev => prev.map(note =>
          // Preserve the stable client key so later saves don't remount the list item
          note.id === updatedNote.id
            ? ({ ...savedNote, _clientKey: (note as Note & { _clientKey?: string })._clientKey } as Note)
            : note
        ))
        publishSync<Note>({ kind: 'notes', op: 'upsert', item: savedNote })
        return savedNote
      } catch (error) {
        throw error
      }
    }
  }

  // Delete note - only remove from UI after successful server deletion
  const deleteNoteMutation = {
    mutate: async (id: string) => {
      // Delete from server first
      await deleteNote(id)
      // Only remove from UI if server deletion succeeded
      setNotes(prev => prev.filter(note => note.id !== id))
      discardEntry('note', id) // nothing left to retry for a deleted note
      publishSync({ kind: 'notes', op: 'delete', id })
      return { id }
    }
  }

  const removeNoteOptimistic = useCallback((noteId: string) => {
    setNotes(prev => prev.filter(note => note.id !== noteId))
  }, [])

  const insertNoteAtIndex = useCallback((note: Note, index: number) => {
    setNotes(prev => {
      const next = [...prev]
      const safeIndex = Math.max(0, Math.min(index, next.length))
      next.splice(safeIndex, 0, note)
      return next
    })
  }, [])

  // Optimistic update - immediately update UI without API call
  const updateNoteOptimistic = useCallback((noteId: string, updates: Partial<Note>) => {
    setNotes(prev => prev.map(note => 
      note.id === noteId ? { ...note, ...updates } : note
    ))
  }, [])

  // Live sync: apply a note saved in another tab (insert or replace, keeping our list key).
  const applyRemoteNote = useCallback((remote: Note) => {
    setNotes(prev => {
      const i = prev.findIndex(n => n.id === remote.id)
      if (i === -1) return [remote, ...prev]
      if (updatedMs(prev[i]) > updatedMs(remote)) return prev // we already have a newer version
      const next = [...prev]
      next[i] = { ...remote, _clientKey: (prev[i] as Note & { _clientKey?: string })._clientKey } as Note
      return next
    })
  }, [])

  // Live sync: silently fetch the server's list (no loading state, no cache fallback). Returns
  // null on failure so callers can leave the current list alone.
  const fetchNotesSilently = useCallback(async (): Promise<Note[] | null> => {
    try {
      const data = await fetchNotesOnce()
      try {
        window.localStorage.setItem('cleartab_cached_notes_v1', JSON.stringify(data))
      } catch {}
      return data
    } catch {
      return null
    }
  }, [])

  // Live sync: replace the list with the server's, except the notes `keepLocal` returns true
  // for (the one being edited, ones mid-undo-delete), and keep brand-new local notes the fetch
  // may have raced past. List keys (_clientKey) are preserved so rows don't remount.
  const reconcileNotes = useCallback(
    (server: Note[], opts: { keepLocal?: (id: string) => boolean; exclude?: Set<string> } = {}) => {
      setNotes(prev => {
        const prevById = new Map(prev.map(n => [n.id, n]))
        const serverIds = new Set(server.map(n => n.id))
        const merged: Note[] = []
        for (const n of server) {
          if (opts.exclude?.has(n.id)) continue
          const local = prevById.get(n.id) as (Note & { _clientKey?: string }) | undefined
          if (local && (opts.keepLocal?.(n.id) || updatedMs(local) > updatedMs(n))) merged.push(local)
          else merged.push(local?._clientKey ? ({ ...n, _clientKey: local._clientKey } as Note) : n)
        }
        // A note created moments ago may be missing from a fetch that started before it saved.
        const recent = prev.filter(n => {
          if (serverIds.has(n.id) || opts.exclude?.has(n.id)) return false
          const created = n.createdAt ? new Date(n.createdAt as unknown as string).getTime() : 0
          return Date.now() - created < 15_000
        })
        return [...recent, ...merged]
      })
    },
    [],
  )

  return {
    notes,
    applyRemoteNote,
    fetchNotesSilently,
    reconcileNotes,
    isLoadingNotes,
    notesError,
    loadNotes,
    createNote: createNoteMutation,
    updateNote: updateNoteMutation,
    deleteNote: deleteNoteMutation,
    updateNoteOptimistic,
    removeNoteOptimistic,
    insertNoteAtIndex,
  }
}
