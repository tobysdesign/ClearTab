'use client'

// Icons replaced with ASCII placeholders
import React, { useEffect, useState, useTransition } from 'react'
import type { Task } from '@/shared/schema'
import { useDebounce } from '@/hooks/use-debounce'
import dynamic from 'next/dynamic'
import { EMPTY_QUILL_CONTENT, type QuillDelta } from '@/shared/schema'

// Module-level Set to track forms that are creating tasks (survives React StrictMode remounts)
const creatingForms = new Set<string>();
// Temp ids ('creating-…') of in-flight creates whose task was closed while still empty. The create's
// own .then checks THIS (per-create) instead of a single shared flag, so discarding one abandoned
// empty task never affects a different new task created on the same kept-mounted form.
const pendingDiscards = new Set<string>();

// Removed Popover components and formatDateSmart as they're no longer needed
import { TaskEditor } from '@/components/ui/task-editor'
import { PriorityPill } from '@/components/ui/priority-pill'
import { DueByPill } from '@/components/ui/due-by-pill'
import { ActionButton } from '@/components/ui/action-button'
import { AddIcon } from '@/components/icons'
import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useToast, Tooltip, TooltipTrigger, TooltipContent } from '@cleartab/ui'
import styles from './edit-task-form.module.css'

/** The checkbox glyph inside the Mark Complete / Incomplete buttons. The check
 *  path draws in (complete) or out (incomplete) on hover via stroke-dashoffset —
 *  direction is set by the parent button class. */
function CompletionCheckbox() {
  const d = 'M1 4.7L4.2 7.8L11 1'
  return (
    <span className={styles.checkbox}>
      <svg className={styles.checkmark} viewBox="0 0 12 9" fill="none" aria-hidden="true">
        {/* Static, faint check — always present so the box never reads fully empty. */}
        <path
          className={styles.checkStatic}
          d={d}
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Animated check — draws in (complete) or out (reopen) on hover. */}
        <path
          className={styles.checkAnimated}
          d={d}
          pathLength={1}
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  )
}
import { apiFetch } from '@/lib/api-fetch'
// API functions for tasks
async function updateTaskAPI(task: Partial<Task> & { id: string }): Promise<Task> {
  console.log('updateTaskAPI called with:', task);
  const res = await apiFetch(`/api/tasks`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(task),
  })

  console.log('Update API response status:', res.status);

  if (!res.ok) {
    const errorBody = await res.json();
    console.error('Update API error response:', errorBody);
    throw new Error('Failed to update task')
  }
  const response = await res.json()
  console.log('Update API success response:', response);
  return response.data
}

async function createTaskAPI(taskData: Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'userId'>): Promise<Task> {
  console.log('createTaskAPI called with:', taskData);
  const res = await apiFetch('/api/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(taskData),
  })

  console.log('API response status:', res.status);

  if (!res.ok) {
    const errorBody = await res.json();
    console.error('API error response:', errorBody);
    throw new Error(errorBody.error || 'Failed to create task')
  }
  const response = await res.json()
  console.log('API success response:', response);
  return response.data
}
// Removed StatusDropdown and Select/SelectItem as priority is now a boolean
// import { StatusDropdown } from '@/components/ui/status-dropdown'
// import { Select, SelectItem } from '@/components/ui/select'

const EditorComponent = dynamic(
  () => import('@/components/ui/editor').then(mod => mod.Editor),
  {
    ssr: false,
    loading: () => <p>Loading editor...</p>,
  },
)

interface EditTaskFormProps {
  task?: Task | null
  onClose?: () => void
  onSave?: (updatedTask: Task, operation: 'update' | 'create' | 'delete') => void
  onCancel?: () => void // Add cancel handler for deleting draft tasks
  initialText?: string; // Add prop for initial description from editor selection
  isCreating?: boolean;
  isLoadingTask?: boolean; // Add loading state prop
  moreMenu?: React.ReactNode; // The "⋮" actions menu (Delete), shown bottom-left when editing
}

const taskSchema = z.object({
  title: z.string().min(1, 'Title is required'),
  content: z.any().optional(), // Use QuillDelta for content
  isCompleted: z.boolean().default(false),
  isHighPriority: z.boolean().default(false), // Use isHighPriority instead of priority
  dueDate: z.date().optional().nullable(),
})

type TaskFormValues = z.infer<typeof taskSchema>

export function EditTaskForm({
  task,
  onClose,
  onSave,
  onCancel,
  initialText = '',
  isCreating = false,
  isLoadingTask = false,
  moreMenu,
}: EditTaskFormProps) {
  const initialDescription = initialText;
  const { toast } = useToast();
  const [isPending, startTransition] = useTransition();
  const [lastSaveResult, setLastSaveResult] = useState<any>(null);
  const [localTitle, setLocalTitle] = useState<string>('');

  // Ref-based state for robust auto-saving like Notes
  const isSavingRef = React.useRef<boolean>(false);
  const ongoingSaveRef = React.useRef<Promise<void> | null>(null);
  const createdTaskIdRef = React.useRef<string | null>(null);
  const hasInitializedRef = React.useRef<boolean>(false);
  const backgroundSaveTimeoutRef = React.useRef<NodeJS.Timeout | null>(null);

  // Initialize content with either the task content or the selected text from editor
  const initialContent = React.useMemo(() => {
    return task?.content ||
      (initialDescription ? { ops: [{ insert: initialDescription }, { insert: '\n' }] } : EMPTY_QUILL_CONTENT);
  }, [task?.id, initialDescription]);

  const [currentContent, setCurrentContent] = useState<QuillDelta>(
    JSON.parse(JSON.stringify(initialContent))
  );

  // Generate initial title from the first line of the content if available
  const getInitialTitle = () => {
    if (task?.title) return task.title;
    if (initialDescription) {
      const firstLine = initialDescription.split('\n')[0];
      return firstLine.length > 50 ? firstLine.substring(0, 50) + '...' : firstLine;
    }
    return '';
  };

  // The true source of truth for background saves
  const taskDataRef = React.useRef({
    title: task?.title || '',
    content: JSON.parse(JSON.stringify(initialContent)),
    isCompleted: task?.isCompleted || false,
    isHighPriority: task?.isHighPriority || false,
    dueDate: task?.dueDate ? (typeof task.dueDate === 'string' ? new Date(task.dueDate) : task.dueDate) : null,
  });

  // Keep form in sync for UI purposes
  const form = useForm<TaskFormValues>({
    resolver: zodResolver(taskSchema),
    defaultValues: taskDataRef.current,
  })

  // Use a ref to track if we've already initialized this task
  const initializedTaskId = React.useRef<string | null>(null);

  useEffect(() => {
    // Only reset form if we haven't initialized this task yet
    // AND it's not the task we just created (prevents reset after initial save)
    if (task && task.id !== initializedTaskId.current && task.id !== createdTaskIdRef.current) {
      console.log('EditTaskForm: Adopting truly NEW task:', task.id)

      initializedTaskId.current = task.id;

      // Convert string dates to Date objects if needed
      const taskDueDate = task.dueDate ? (typeof task.dueDate === 'string' ? new Date(task.dueDate) : task.dueDate) : null;

      const newData = {
        title: task.title || '',
        content: task.content || EMPTY_QUILL_CONTENT,
        isCompleted: task.isCompleted || false,
        isHighPriority: task.isHighPriority || false,
        dueDate: taskDueDate,
      };

      // CRITICAL: Flush any pending changes to the PREVIOUS task before switching
      if (backgroundSaveTimeoutRef.current) {
        console.log('🔧 EditTaskForm - Flushing pending save before task switch');
        clearTimeout(backgroundSaveTimeoutRef.current);
        onSubmit();
      }

      form.reset(newData)
      setLocalTitle(task.title || '')
      setCurrentContent(JSON.parse(JSON.stringify(task.content || EMPTY_QUILL_CONTENT)))
      taskDataRef.current = JSON.parse(JSON.stringify(newData));
    } else if (initialDescription && initializedTaskId.current === null) {
      console.log('EditTaskForm: Setting up form for new task from description')
      initializedTaskId.current = 'new-task';

      form.reset({
        title: getInitialTitle(),
        content: initialContent,
        isCompleted: false,
        isHighPriority: false, // Default for new tasks
        dueDate: null, // Optional - no default date for new tasks
      });
      setLocalTitle(getInitialTitle());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id, initialDescription]) // Only run when task ID or initialDescription changes

  // Create task immediately when form opens for new task
  useEffect(() => {
    // Use a stable key for new task forms
    const formKey = 'new-task-form';

    // Only create if this is a new task (no task.id) and we haven't created one yet
    if (!task?.id && !createdTaskIdRef.current && isCreating && !creatingForms.has(formKey)) {
      console.log('🆕 Creating initial task immediately');

      // This form is kept mounted and reused across tasks, and taskDataRef isn't cleared on close —
      // so a fresh "+ Add task" would otherwise inherit the previously edited task's title/content.
      // Reset to blank before snapshotting (unless we're seeding from selected editor text).
      if (!initialDescription) {
        const blank = {
          title: '',
          content: JSON.parse(JSON.stringify(EMPTY_QUILL_CONTENT)),
          isCompleted: false,
          isHighPriority: false,
          dueDate: null,
        };
        taskDataRef.current = JSON.parse(JSON.stringify(blank));
        form.reset(blank);
        setLocalTitle('');
        setCurrentContent(JSON.parse(JSON.stringify(EMPTY_QUILL_CONTENT)));
      }

      // Mark this form as creating (survives StrictMode remount)
      creatingForms.add(formKey);
      hasInitializedRef.current = true;
      const tempId = 'creating-' + Date.now();
      createdTaskIdRef.current = tempId;

      const initialData = {
        title: taskDataRef.current.title || 'Untitled Task',
        content: taskDataRef.current.content,
        isCompleted: taskDataRef.current.isCompleted,
        isHighPriority: taskDataRef.current.isHighPriority,
        dueDate: taskDataRef.current.dueDate,
        order: null,
      };

      createTaskAPI(initialData)
        .then((result) => {
          // Clean up the form key from the Set
          creatingForms.delete(formKey);

          // This exact task was closed while still empty (its temp id was marked) -- discard the
          // created result instead of keeping it. Per-create, so it can't affect another new task.
          if (pendingDiscards.has(tempId)) {
            pendingDiscards.delete(tempId);
            createdTaskIdRef.current = null;
            apiFetch(`/api/tasks?id=${result.id}`, { method: 'DELETE' }).catch(() => {});
            return;
          }

          createdTaskIdRef.current = result.id;
          console.log('✅ Initial task created with ID:', result.id);

          // Notify parent
          if (onSave) {
            onSave(result, 'create');
          }

          // Execute any queued save
          onSubmit();
        })
        .catch((error) => {
          console.error('Failed to create initial task:', error);
          // Reset on error so user can try again
          createdTaskIdRef.current = null;
          creatingForms.delete(formKey);
        });
    }
    // Re-run when a new-task session begins. This form is kept mounted (stable key, re-targeted per
    // task), so a `[]` effect would only ever create the FIRST task opened — every new task after
    // that got no server id and silently failed every save. Depending on isCreating/task?.id lets
    // it create each new task; the createdTaskIdRef + creatingForms guards still prevent duplicates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCreating, task?.id]);

  // Reset the initialized task ref when the component unmounts or task changes
  useEffect(() => {
    // Reset created task ID when switching tasks
    if (task?.id) {
      createdTaskIdRef.current = null;
    }

    return () => {
      const createdId = createdTaskIdRef.current;
      const hadPendingSave = !!backgroundSaveTimeoutRef.current;

      initializedTaskId.current = null;
      createdTaskIdRef.current = null;
      hasInitializedRef.current = false;
      if (backgroundSaveTimeoutRef.current) {
        clearTimeout(backgroundSaveTimeoutRef.current);
        backgroundSaveTimeoutRef.current = null;
      }

      // A brand-new task the user never actually filled in shouldn't be saved.
      const contentText = (taskDataRef.current.content?.ops || [])
        .map((op: any) => (typeof op.insert === 'string' ? op.insert : ''))
        .join('')
        .trim();
      const isEmptyNew =
        isCreating && !taskDataRef.current.title?.trim() && !contentText;

      if (isEmptyNew) {
        if (createdId && !createdId.startsWith('creating-')) {
          // Already created on the server: delete it and drop it from the list
          console.log('🗑️ EditTaskForm - Discarding empty new task on close');
          apiFetch(`/api/tasks?id=${createdId}`, { method: 'DELETE' }).catch(() => {});
          onSave?.({ id: createdId } as Task, 'delete');
        } else if (createdId) {
          // Initial create still in flight: mark THIS create's temp id so its .then discards it.
          pendingDiscards.add(createdId);
        }
        return;
      }

      // CRITICAL: Flush any pending changes on unmount
      if (hadPendingSave) {
        console.log('🔧 EditTaskForm - Flushing pending save on unmount');
        onSubmit();
      }
    };
  }, [task?.id]);

  useEffect(() => {
    // Only call onSave for new task creation, not for updates
    if (lastSaveResult?.data?.success && !task && lastSaveResult.data.task) {
      onSave?.(lastSaveResult.data.task, 'create')
    } else if (lastSaveResult?.data?.error) {
      console.error('Server error:', lastSaveResult.data.error)
    }
  }, [lastSaveResult, onSave, task])

  // Background save system like notes widget


  const onSubmit = async (values?: TaskFormValues) => {
    // Capture the target ID for this snapshot immediately
    const targetId = task?.id || createdTaskIdRef.current;

    // Capture snapshot of the current state from Ref
    const snapshot = {
      id: targetId, // Include ID in snapshot to ensure we save to the correct task
      title: taskDataRef.current.title || 'Untitled Task',
      content: JSON.parse(JSON.stringify(taskDataRef.current.content)),
      isCompleted: taskDataRef.current.isCompleted,
      isHighPriority: taskDataRef.current.isHighPriority,
      dueDate: taskDataRef.current.dueDate,
      order: task?.order || null,
    };

    console.log('🔧 EditTaskForm chaining save for:', snapshot.title);

    const runSave = async () => {
      const idToUpdate = snapshot.id;

      if (!idToUpdate) {
        console.log('🔧 EditTaskForm - No target ID in snapshot, skipping save');
        return;
      }

      // If we're still creating with a temp ID, we shouldn't really be here 
      // but let's be safe and wait or skip if it's 'creating-'
      if (typeof idToUpdate === 'string' && idToUpdate.startsWith('creating-')) {
        console.log('🔧 EditTaskForm - Waiting for initial creation to finish...');
        return;
      }

      isSavingRef.current = true;
      try {
        let result;
        // Check if it's a "real" ID or if we're technically in create mode still 
        // (though in this new system, tasks are created on mount usually)
        if (idToUpdate && !idToUpdate.startsWith('creating-')) {
          console.log('Updating task in snapshot:', idToUpdate);
          result = await updateTaskAPI({ ...snapshot, id: idToUpdate });
        } else {
          console.log('Creating new task from snapshot');
          result = await createTaskAPI(snapshot);
          createdTaskIdRef.current = result.id;
          initializedTaskId.current = result.id;
        }

        console.log('Save successful:', result.id);

        // Update tracking ref with the saved state to prevent unnecessary re-saves if needed
        // (though we usually want to trust the server result)

        if (onSave) {
          onSave(result, targetId ? 'update' : 'create');
        }

        setLastSaveResult({ data: { success: true, data: result } });
      } catch (error) {
        console.error('Failed to save task:', error);
        setLastSaveResult({ data: { success: false, error: (error as Error).message } });
      } finally {
        isSavingRef.current = false;
      }
    };

    // Chain the save operation like NotesWidget
    const previous = ongoingSaveRef.current ?? Promise.resolve();
    const chainedSave = previous
      .catch(() => undefined) // ensure chain continues
      .then(() => runSave());

    ongoingSaveRef.current = chainedSave.finally(() => {
      if (ongoingSaveRef.current === chainedSave) {
        ongoingSaveRef.current = null;
      }
    });

    return chainedSave;
  };

  // Define scheduleBackgroundSave AFTER onSubmit to avoid circular dependency
  const scheduleBackgroundSave = React.useCallback(() => {
    // Clear any existing timeout
    if (backgroundSaveTimeoutRef.current) {
      clearTimeout(backgroundSaveTimeoutRef.current);
    }

    // Check if we have a real ID (not temp 'creating-...' ID)
    const hasRealId = task?.id || (createdTaskIdRef.current && !createdTaskIdRef.current.startsWith('creating-'));
    const delay = 500; // PARITY WITH NOTES: always use 500ms

    // Schedule save for later (longer delay for new tasks)
    backgroundSaveTimeoutRef.current = setTimeout(() => {
      console.log('🔧 EditTaskForm - Background save triggered');
      onSubmit();
    }, delay);
  }, [onSubmit, task?.id]);

  // Define handleFormChange after all dependencies are available
  const handleFormChange = React.useCallback((forceSubmit = false) => {
    console.log('🔧 EditTaskForm handleFormChange - forceSubmit:', forceSubmit);

    if (forceSubmit) {
      // Cancel background save and save immediately for critical actions
      if (backgroundSaveTimeoutRef.current) {
        clearTimeout(backgroundSaveTimeoutRef.current);
      }
      console.log('🔧 EditTaskForm - Force submit, saving immediately');
      onSubmit();
    } else {
      // Schedule background save for all changes
      console.log('🔧 EditTaskForm - Scheduling background save');
      scheduleBackgroundSave();
    }
  }, [onSubmit, scheduleBackgroundSave]);

  // Use onChange for editor, with background save like notes widget
  const handleEditorChange = (content: QuillDelta) => {
    console.log('🔧 EditTaskForm Editor content changed');

    // Update ref first - this is our source of truth
    taskDataRef.current.content = content;

    // Update state for UI and schedule background save
    setCurrentContent(content);
    form.setValue('content', content, { shouldDirty: true });
    scheduleBackgroundSave();
  };

  // Toggle completion; marking complete raises a toast (matches the Figma).
  const setCompleted = (value: boolean) => {
    taskDataRef.current.isCompleted = value;
    form.setValue('isCompleted', value, { shouldDirty: true });
    handleFormChange(true);
    if (value) {
      toast({ title: 'Task marked complete!' });
    }
  };

  const isCompleted = form.watch('isCompleted');

  // After a click the cursor usually stays on the button, which would instantly replay the hover
  // preview (showing the OPPOSITE state) right as you toggle — looks like it bounced back. Suppress
  // the hover preview until the mouse actually leaves and re-enters, so it only previews a fresh hover.
  const [suppressHoverPreview, setSuppressHoverPreview] = useState(false);

  return (
    <div className={styles.formContainer}>
      {/* X close floats top-right; the title starts at the top beside it (Figma). */}
      <Tooltip>
        <TooltipTrigger asChild>
          <ActionButton
            variant="close"
            onClick={onClose}
            aria-label="Close"
            className={styles.closeButton}
          />
        </TooltipTrigger>
        <TooltipContent>Close</TooltipContent>
      </Tooltip>

      <div className={styles.formContent}>
        {isLoadingTask ? (
          <div className={styles.formFields}>
            <div className={styles.skeletonField}></div>
            <div className={styles.skeletonEditor}></div>
          </div>
        ) : (
          <form className={styles.formFields}>
            {/* A soft-wrapping, auto-growing textarea so a long title wraps
                (several lines) like the Figma rather than scrolling on one line.
                Enter drops into the description instead of adding a newline. */}
            <textarea
              data-note-title
              ref={(el) => {
                if (el) {
                  el.style.height = 'auto';
                  el.style.height = el.scrollHeight + 'px';
                }
              }}
              rows={1}
              wrap="soft"
              value={localTitle}
              onChange={(e) => {
                const newTitle = e.target.value;
                setLocalTitle(newTitle);
                taskDataRef.current.title = newTitle;
                form.setValue('title', newTitle, { shouldDirty: false });
                const el = e.target as HTMLTextAreaElement;
                el.style.height = 'auto';
                el.style.height = el.scrollHeight + 'px';
                handleFormChange(); // Schedule background save
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  const panel = (e.currentTarget as HTMLElement).closest(
                    `.${styles.formContainer}`,
                  );
                  const editor = (panel ?? document).querySelector('.ql-editor') as HTMLElement | null;
                  editor?.focus();
                }
              }}
              onBlur={() => {
                // Save immediately on blur
                if (backgroundSaveTimeoutRef.current) {
                  clearTimeout(backgroundSaveTimeoutRef.current);
                }
                form.setValue('title', localTitle, { shouldDirty: true });
                onSubmit();
              }}
              placeholder="Task title"
              className={styles.titleInput}
            />

            <TaskEditor
              key={`task-editor-${task?.id || 'new'}`}
              initialContent={currentContent}
              onChange={handleEditorChange}
              onBlur={() => {
                // Save immediately on blur only for existing tasks
                if (backgroundSaveTimeoutRef.current) {
                  clearTimeout(backgroundSaveTimeoutRef.current);
                }
                // Only save on blur if task exists, otherwise let background save handle it
                if (task?.id || createdTaskIdRef.current) {
                  onSubmit();
                }
              }}
              placeholder="Description of task"
              className={styles.taskEditor}
            />
          </form>
        )}
      </div>

      {/* Pills row (Priority + Due by), then the footer actions. */}
      <div className={styles.bottomBar}>
        <div className={styles.pillsRow}>
          <PriorityPill
            active={form.watch('isHighPriority')}
            onChange={(active) => {
              taskDataRef.current.isHighPriority = active;
              form.setValue('isHighPriority', active, { shouldDirty: true });
              handleFormChange(true);
            }}
          />
          <DueByPill
            date={form.watch('dueDate') || undefined}
            onSelect={(date) => {
              const newDate = date || null;
              taskDataRef.current.dueDate = newDate;
              form.setValue('dueDate', newDate, { shouldDirty: true });
              handleFormChange(true);
            }}
          />
        </div>

        <div className={styles.footer}>
          <div className={styles.footerLeft}>{moreMenu}</div>
          <div className={styles.footerRight}>
            {isCreating ? (
              <button
                type="button"
                className={`${styles.footerBtn} ${styles.primaryBtn}`}
                onClick={onClose}
              >
                <AddIcon size={18} />
                <span>Add task</span>
                <kbd className={styles.shortcutHint} aria-hidden="true">⌘↵</kbd>
              </button>
            ) : (
              // One persistent button so the fill/border transition smoothly
              // (CSS) and the label crossfades, rather than two buttons swapping.
              <button
                type="button"
                className={`${styles.footerBtn} ${styles.completeToggle} ${
                  isCompleted
                    ? `${styles.tertiaryBtn} ${styles.markIncomplete}`
                    : `${styles.primaryBtn} ${styles.markComplete}`
                } ${suppressHoverPreview ? styles.suppressHoverPreview : ''}`}
                onClick={() => {
                  setCompleted(!isCompleted);
                  setSuppressHoverPreview(true);
                }}
                onMouseLeave={() => setSuppressHoverPreview(false)}
              >
                <CompletionCheckbox />
                <span className={`${styles.toggleLabel} ${isCompleted ? styles.labelDone : ''}`}>
                  Task Completed
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
