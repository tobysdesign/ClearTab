'use client'

import React, {
  useState,
  useMemo,
  useRef,
  createContext,
  useContext,
  useEffect,
  useCallback,
} from "react";
import type { Task } from "@/shared/schema";
import { apiFetch } from "@/lib/api-fetch";

interface TaskModalContextValue {
  setActiveTaskId: (id: string | null) => void;
  /** Open a task we already hold in full (e.g. a list row) so the editor shows
   * instantly; the by-id fetch then revalidates it in the background. */
  openTask: (task: Task) => void;
  setNewTaskText: (text: string | null) => void;
  activeTask: Task | undefined | null;
  activeTaskId: string | null;
  newTaskText: string | null;
  isCreatingNew: boolean;
  isLoadingTask: boolean;
  handleModalClose: () => void;
  handleModalSave: (updatedTask: Task, operation: "update" | "create" | "delete") => void;
  handleDeleteTask: () => Promise<void>;
  handleCancelTask: () => Promise<void>;
  registerTaskUpdateCallback: (
    callback: (
      updatedTask: Task,
      operation: "update" | "create" | "delete",
    ) => void,
  ) => void;
  unregisterTaskUpdateCallback: (
    callback: (
      updatedTask: Task,
      operation: "update" | "create" | "delete",
    ) => void,
  ) => void;
}

const TaskModalContext = createContext<TaskModalContextValue | undefined>(
  undefined,
);

export function useTaskModal() {
  const context = useContext(TaskModalContext);
  if (context === undefined) {
    throw new Error("useTaskModal must be used within a TaskModalProvider");
  }
  return context;
}

interface TaskModalProviderProps {
  children: React.ReactNode;
}

export function TaskModalProvider({ children }: TaskModalProviderProps) {
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [newTaskText, setNewTaskText] = useState<string | null>(null);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [taskUpdateCallbacks, setTaskUpdateCallbacks] = useState<
    Set<(updatedTask: Task, operation: "update" | "create" | "delete") => void>
  >(new Set());

  // Fetch individual task data when activeTaskId changes
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const [isLoadingTask, setIsLoadingTask] = useState(false);
  // Latest activeTask, readable inside the fetch effect without a stale closure.
  // When the caller already handed us the full task (openTask, from the list row
  // which carries every field), we show it instantly and revalidate silently --
  // no loading flash, no blanking -- instead of waiting on the by-id fetch.
  const activeTaskRef = useRef<Task | null>(null);
  activeTaskRef.current = activeTask;

  useEffect(() => {
    const fetchTask = async (taskId: string) => {
      const seeded = activeTaskRef.current?.id === taskId;
      if (!seeded) setIsLoadingTask(true);
      try {
        console.log("Fetching task with ID:", taskId);
        // Fetch single task instead of all tasks for better performance
        const response = await apiFetch(`/api/tasks?id=${taskId}`);
        if (response.ok) {
          const data = await response.json();
          console.log("Task from API:", data.data);
          if (data.data || !seeded) setActiveTask(data.data || null);
        } else if (!seeded) {
          console.error("Failed to fetch task");
          setActiveTask(null);
        }
      } catch (error) {
        console.error("Error fetching task:", error);
        if (!seeded) setActiveTask(null);
      } finally {
        setIsLoadingTask(false);
      }
    };

    if (activeTaskId) {
      fetchTask(activeTaskId);
    } else if (newTaskText !== null) {
      // For new tasks, set activeTask to null immediately to open drawer
      setActiveTask(null);
      setIsCreatingNew(true);
    } else {
      setActiveTask(null);
      setIsCreatingNew(false);
    }
  }, [activeTaskId, newTaskText]);

  const registerTaskUpdateCallback = useCallback(
    (
      callback: (
        updatedTask: Task,
        operation: "update" | "create" | "delete",
      ) => void,
    ) => {
      setTaskUpdateCallbacks((prev) => {
        const next = new Set(prev);
        next.add(callback);
        return next;
      });
    },
    [],
  );

  const unregisterTaskUpdateCallback = useCallback(
    (
      callback: (
        updatedTask: Task,
        operation: "update" | "create" | "delete",
      ) => void,
    ) => {
      setTaskUpdateCallbacks((prev) => {
        const next = new Set(prev);
        next.delete(callback);
        return next;
      });
    },
    [],
  );

  const handleModalSave = useCallback(
    (updatedTask: Task, operation: "update" | "create" | "delete") => {
      // Call all registered task update callbacks with specific task data
      console.log(`🔔 handleModalSave called with operation: ${operation}, callbacks registered: ${taskUpdateCallbacks.size}`);
      taskUpdateCallbacks.forEach((callback) => {
        try {
          callback(updatedTask, operation);
        } catch (error) {
          console.error("Error calling task update callback:", error);
        }
      });

      // Update local activeTask state so props remain fresh
      if (operation !== "delete") {
        setActiveTask(updatedTask);
      }

      // Close modal after delete
      if (operation === "delete") {
        handleModalClose();
      }
    },
    [taskUpdateCallbacks],
  );

  const handleDeleteTask = async () => {
    if (!activeTask?.id) return;

    // Optimistically close modal and update UI immediately
    const taskToDelete = activeTask;
    handleModalSave(taskToDelete, "delete");

    // Delete in background
    try {
      const res = await apiFetch(`/api/tasks?id=${taskToDelete.id}`, {
        method: "DELETE",
      });

      if (!res.ok) {
        console.error("Failed to delete task");
      }
    } catch (error) {
      console.error("Error deleting task:", error);
    }
  };

  const handleCancelTask = async () => {
    // For create mode - if it's a draft task, delete it
    if (activeTask?.id && activeTask.id.startsWith("draft-")) {
      try {
        const res = await apiFetch(`/api/tasks?id=${activeTask.id}`, {
          method: "DELETE",
        });

        if (res.ok) {
          handleModalSave(activeTask, "delete");
        }
      } catch (error) {
        console.error("Error deleting draft task:", error);
      }
    }

    handleModalClose();
  };

  const handleModalClose = () => {
    setActiveTaskId(null);
    setNewTaskText(null);
    setActiveTask(null);
    setIsCreatingNew(false);
    setIsLoadingTask(false);
  };

  // Open a task we already hold in full: seed it (ref + state) so the editor
  // paints with real data immediately, then the fetch effect revalidates it.
  const openTask = useCallback((task: Task) => {
    activeTaskRef.current = task;
    setActiveTask(task);
    setActiveTaskId(task.id);
  }, []);

  const contextValue = useMemo(
    () => ({
      setActiveTaskId,
      openTask,
      setNewTaskText,
      activeTask: isCreatingNew ? null : activeTask,
      activeTaskId,
      newTaskText,
      isCreatingNew,
      isLoadingTask,
      handleModalClose,
      handleModalSave,
      handleDeleteTask,
      handleCancelTask,
      registerTaskUpdateCallback,
      unregisterTaskUpdateCallback,
    }),
    [
      activeTask,
      activeTaskId,
      newTaskText,
      isCreatingNew,
      isLoadingTask,
      handleModalSave,
      handleDeleteTask,
      handleCancelTask,
      registerTaskUpdateCallback,
      unregisterTaskUpdateCallback,
    ],
  );

  return (
    <TaskModalContext.Provider value={contextValue}>
      {children}
    </TaskModalContext.Provider>
  );
}