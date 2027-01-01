'use client'

import React from "react";
import { DockPanel, SimpleDropdown, SimpleDropdownItem } from "@cleartab/ui";
import { ActionButton } from "@/components/ui/action-button";
import { EditTaskForm } from "@/components/widgets/edit-task-form";
import { MobileSheet } from "../ui/mobile-sheet";
import { useTaskModal } from "@/hooks/use-task-modal";
import { useIsStacked } from "@/hooks/use-stacked-layout";
import styles from "./tasks-drawer.module.css";

// Set the popover anchor BEFORE paint (not in a post-paint effect), so the panel
// -- and its spotlight cut-out -- is positioned on the first painted frame of an
// open, instead of flashing at the previous anchor's spot for a beat first.
const useIsoLayoutEffect =
  typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

export function TasksDrawer() {
  const {
    activeTask,
    activeTaskId,
    newTaskText,
    isCreatingNew,
    isLoadingTask,
    handleModalClose,
    handleModalSave,
    handleDeleteTask,
    handleCancelTask,
  } = useTaskModal();

  // Mobile opens the editor as a full-viewport modal instead of an anchored popover.
  const isStacked = useIsStacked();

  const isOpen = !!(activeTaskId || newTaskText !== null || isCreatingNew);
  const isEditing = !!(
    (activeTask?.id && !activeTask.id.startsWith("draft-")) ||
    (activeTaskId && !activeTaskId.startsWith("draft-"))
  );

  // Grow the popover from whatever the user clicked (a task row, an add button),
  // so it's contextual to where the task sits. We record the last pressed element
  // and snapshot it when the modal opens (kept stable while open).
  const lastPointerElRef = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!(e.target instanceof HTMLElement)) return;
      // Anchor to the task CARD (or the add button), not the exact text node
      // clicked, so the popover opens in a consistent spot regardless of the
      // task's title length.
      lastPointerElRef.current =
        e.target.closest<HTMLElement>('[class*="taskRow"]') ??
        e.target.closest<HTMLElement>('[aria-label="Add task"], [aria-label="Add Task"]') ??
        e.target;
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  const [anchorEl, setAnchorEl] = React.useState<HTMLElement | null>(null);
  // The description editor is a Quill instance that's slow to build. We render the
  // content on first open and DockPanel's keepMounted keeps it warm, so every open
  // after the first is instant. One EditTaskForm (stable key) re-targets each task.
  const [hasOpened, setHasOpened] = React.useState(false);
  const wasOpenRef = React.useRef(false);
  useIsoLayoutEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setAnchorEl(lastPointerElRef.current);
      setHasOpened(true);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen]);

  // Cmd/Ctrl+Enter finishes (the editor uses plain Enter for newlines). For a new
  // task the form owns ⌘↵ — it adds the draft rather than just closing.
  React.useEffect(() => {
    if (!isOpen || isCreatingNew) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        handleModalClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, isCreatingNew, handleModalClose]);

  // Tapping the mobile nav dock closes the task modal (then the dock navigates).
  React.useEffect(() => {
    if (!isStacked) return;
    const close = () => handleModalClose();
    window.addEventListener("cleartab:close-mobile-sheets", close);
    return () => window.removeEventListener("cleartab:close-mobile-sheets", close);
  }, [isStacked, handleModalClose]);

  // Edit mode keeps the actions menu (Delete). Shared by the desktop header and
  // the mobile sheet's header slot.
  const deleteMenu = isEditing ? (
    <SimpleDropdown
      trigger={(open) => (
        <ActionButton variant="more" active={open} aria-label="More actions" />
      )}
      align="left"
      direction="up"
    >
      <SimpleDropdownItem onClick={handleDeleteTask}>Delete</SimpleDropdownItem>
    </SimpleDropdown>
  ) : null;

  // Only an unedited task can be dismissed by clicking the overlay (Esc / ✕ / Done always work).
  const [edited, setEdited] = React.useState(false);
  React.useEffect(() => {
    if (!isOpen) setEdited(false);
  }, [isOpen]);

  const formEl = (
    <EditTaskForm
      onEditedChange={setEdited}
      key="stable-task-form"
      task={activeTask}
      onClose={handleModalClose}
      onSave={handleModalSave}
      onCancel={handleCancelTask}
      initialText={newTaskText || undefined}
      isCreating={isCreatingNew}
      isLoadingTask={isLoadingTask}
      moreMenu={deleteMenu}
    />
  );

  // Mobile: a full-viewport modal matching the app's other modals — MobileSheet
  // provides the card chrome + title/Close header; the form scrolls below.
  if (isStacked) {
    return (
      <MobileSheet
        isOpen={isOpen}
        onClose={handleModalClose}
        hideHeader
        dismissible={!edited}
        className={styles.taskSheet}
        scrimClassName={styles.scrimTint}
      >
        {hasOpened && <div className={styles.taskSheetBody}>{formEl}</div>}
      </MobileSheet>
    );
  }

  return (
    <DockPanel
      isOpen={isOpen}
      onClose={handleModalClose}
      anchorEl={anchorEl}
      keepMounted
      preferredPlacement="bottom"
      anchorToTrigger
      spotlight={false}
      modal
      dismissible={!edited}
      scrimBlur="blur(1px)"
      scrimClassName={styles.scrimTint}
      className={styles.taskPopover}
    >
      {hasOpened && formEl}
    </DockPanel>
  );
}
