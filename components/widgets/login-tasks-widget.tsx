"use client";

import React, { useEffect, useRef, useState } from "react";
import type { Task } from "@/shared/schema";
import { WidgetContainer, WidgetContent } from "@cleartab/ui";

import { Checkbox } from "@/components/ui/checkbox";
import { motion, AnimatePresence } from "framer-motion";
import { formatDateSmart } from "@/lib/date-utils";
import { LabelImportantIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { ClientOnly } from "@/components/ui/safe-motion";
import { AddButton } from "@/components/ui/add-button";
import tasksStyles from "./tasks-widget.module.css";

// Mock tasks — all open (the Todo tab). Completed tasks live in the Complete tab,
// so they never sit here; the beat below checks one off and it leaves the list.
const DAY = 86_400_000;
const task = (
  id: string,
  title: string,
  days: number,
  isHighPriority = false,
): Task =>
  ({
    id,
    title,
    content: { ops: [{ insert: `${title}\n` }] } as Task["content"],
    isCompleted: false,
    isHighPriority,
    dueDate: new Date(Date.now() + days * DAY),
    createdAt: new Date(),
    updatedAt: new Date(),
    userId: "demo",
    order: Number(id),
  }) as Task;

const mockTasks: Task[] = [
  task("1", "Find passport", 2, true),
  task("2", "Book flights to Tokyo", 3),
  task("3", "Reserve ryokan in Hakone", 5),
  task("4", "Buy JR Rail pass", 6, true),
  task("5", "Plan Kyoto day trips", 8),
  task("6", "Confirm Osaka hotel", 9),
  task("7", "Pack camera gear", 12),
];

function TaskItem({ task, completing = false }: { task: Task; completing?: boolean }) {
  // `completing` is the scripted "just ticked off" state: the box checks and the
  // title strikes through for a beat before the card animates out of the Todo tab.
  const checked = task.isCompleted || completing;
  return (
    <motion.div
      key={task.id}
      layoutId={`card-${task.id}`}
      initial={{ y: 20, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ x: -40, opacity: 0, transition: { duration: 0.35 } }}
      className={cn("widget-list-item widget-list-item--tasks")}
      style={{ pointerEvents: "none" }}
    >
      <div className={tasksStyles.tasksContent}>
        <div className={tasksStyles.tasksContentLeft}>
          <Checkbox
            id={`task-${task.id}`}
            checked={checked}
            onCheckedChange={() => {}}
          />
          <h3
            className={cn(
              tasksStyles.taskTitle,
              checked
                ? tasksStyles.taskTitleCompleted
                : tasksStyles.taskTitleIncomplete,
            )}
          >
            {task.title}
          </h3>
        </div>
        <div className={tasksStyles.tasksContentRight}>
          {task.isHighPriority && (
            <LabelImportantIcon
              size={16}
              className={tasksStyles.taskPriorityIndicator}
            />
          )}
          {task.dueDate && (
            <span
              className={cn(
                tasksStyles.taskDueDate,
                new Date(task.dueDate) < new Date() &&
                  tasksStyles.taskDueDateOverdue,
              )}
            >
              {formatDateSmart(task.dueDate)}
            </span>
          )}
        </div>
      </div>
    </motion.div>
  );
}

export function LoginTasksWidget({ active = false }: { active?: boolean } = {}) {
  // While the camera holds on this card, tick tasks off one at a time: the box
  // checks + strikes (`completingId`), then the card leaves the Todo tab
  // (`removedIds`). When the list empties it resets and the beat loops.
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const removedRef = useRef<string[]>([]);
  removedRef.current = removedIds;

  useEffect(() => {
    if (!active) {
      setRemovedIds([]);
      setCompletingId(null);
      return;
    }
    const timers: ReturnType<typeof setTimeout>[] = [];
    const step = () => {
      const next = mockTasks.find((t) => !removedRef.current.includes(t.id));
      if (!next) {
        timers.push(setTimeout(() => setRemovedIds([]), 900));
        timers.push(setTimeout(step, 2000));
        return;
      }
      setCompletingId(next.id);
      timers.push(
        setTimeout(() => {
          setCompletingId(null);
          setRemovedIds((prev) => [...prev, next.id]);
          timers.push(setTimeout(step, 1300));
        }, 950),
      );
    };
    timers.push(setTimeout(step, 1400));
    return () => timers.forEach(clearTimeout);
  }, [active]);

  const visibleTasks = mockTasks.filter((t) => !removedIds.includes(t.id));

  return (
    <WidgetContainer>
      <div className="widget-header widget-flex-between">
        <h2 className="widget-title">Tasks</h2>
        <div className={tasksStyles.taskTabs} aria-hidden>
          <span className={cn(tasksStyles.taskTab, tasksStyles.taskTabActive)}>Todo</span>
          <span className={tasksStyles.taskTab}>Complete</span>
        </div>
        <AddButton onClick={() => {}} tooltip="Add task" />
      </div>
      <WidgetContent>
        <div className={tasksStyles.tasksContainer}>
          <div className="ListContent">
            <ClientOnly>
              <motion.div
                initial="hidden"
                animate="visible"
                variants={{
                  hidden: { opacity: 0 },
                  visible: {
                    opacity: 1,
                    transition: { staggerChildren: 0.1 },
                  },
                }}
              >
                <AnimatePresence>
                  {visibleTasks.map((task) => (
                    <TaskItem key={task.id} task={task} completing={task.id === completingId} />
                  ))}
                </AnimatePresence>
              </motion.div>
            </ClientOnly>
          </div>
        </div>
      </WidgetContent>
    </WidgetContainer>
  );
}
