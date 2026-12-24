import type { WidgetId } from '@/hooks/use-beta-widgets'
export type { WidgetId } from '@/hooks/use-beta-widgets'

export type PanelDirection = 'row' | 'column'

export type PanelNode =
  | { type: 'widget'; id: WidgetId }
  | {
      type: 'split'
      direction: PanelDirection
      sizes: [number, number]
      children: [PanelNode, PanelNode]
      // Optional fixed pixel height per child (column splits only): pins that panel to a
      // constant height at any viewport, the other child fills the rest. Used for
      // Minimal's fixed mini utility bar. A pinned panel is not drag-resizable.
      fixedHeightPx?: [number | null, number | null]
    }

export type DropZone = 'center' | 'top' | 'bottom' | 'left' | 'right'

function widgetNode(id: WidgetId): PanelNode {
  return { type: 'widget', id }
}

function splitNode(direction: PanelDirection, sizes: [number, number], children: [PanelNode, PanelNode]): PanelNode {
  return { type: 'split', direction, sizes, children }
}

// A column split with one (or both) child pinned to a fixed pixel height, which also forces
// that child under the ~120px "mini" threshold so it renders as a mini widget. `sizes` are
// nominal — the pin drives the real height (see AdaptivePanel in beta-adaptive-grid).
function pinnedColumn(
  sizes: [number, number],
  fixedHeightPx: [number | null, number | null],
  children: [PanelNode, PanelNode],
): PanelNode {
  return { type: 'split', direction: 'column', sizes, fixedHeightPx, children }
}

// Mini-widget pin heights (both < the 120px mini threshold). Tunable.
const WEATHER_MINI_PX = 112
const COUNTDOWN_MINI_PX = 96

// Layout 1: Notes fills ~two-thirds on the left; the right third stacks Tasks on top of a
// Schedule | (Weather over Countdown) row.
export function notetakerToTree(): PanelNode {
  return splitNode('row', [62, 38], [
    widgetNode('notes'),
    splitNode('column', [42, 58], [
      widgetNode('tasks'),
      splitNode('row', [55, 45], [
        widgetNode('schedule'),
        splitNode('column', [50, 50], [widgetNode('weather'), widgetNode('countdown')]),
      ]),
    ]),
  ])
}

// Layout 3: Schedule (narrow) | Notes (wide) | Tasks (narrow). Weather and Countdown are in the
// tree but hidden by this preset's default visibility — Weather tucked (pinned mini) above
// Schedule, Countdown (pinned mini) below Tasks — so with them off the tree collapses to the
// clean three columns, and toggling either on restores the Layout-2 pairing.
export function taskmasterToTree(): PanelNode {
  return splitNode('row', [25, 75], [
    pinnedColumn([18, 82], [WEATHER_MINI_PX, null], [widgetNode('weather'), widgetNode('schedule')]),
    splitNode('row', [67, 33], [
      widgetNode('notes'),
      pinnedColumn([82, 18], [null, COUNTDOWN_MINI_PX], [widgetNode('tasks'), widgetNode('countdown')]),
    ]),
  ])
}

// Layout 2: three columns — Notes, then Weather (pinned mini) over Schedule, then Tasks over
// Countdown (pinned mini). All five widgets visible by default.
export function evenToTree(): PanelNode {
  return splitNode('row', [42, 58], [
    widgetNode('notes'),
    splitNode('row', [50, 50], [
      pinnedColumn([18, 82], [WEATHER_MINI_PX, null], [widgetNode('weather'), widgetNode('schedule')]),
      pinnedColumn([82, 18], [null, COUNTDOWN_MINI_PX], [widgetNode('tasks'), widgetNode('countdown')]),
    ]),
  ])
}

export function presetToTree(preset: 'notetaker' | 'even' | 'taskmaster'): PanelNode {
  switch (preset) {
    case 'notetaker': return notetakerToTree()
    case 'taskmaster': return taskmasterToTree()
    case 'even': return evenToTree()
  }
}

export function findPath(tree: PanelNode, id: WidgetId): number[] | null {
  if (tree.type === 'widget') {
    return tree.id === id ? [] : null
  }
  const leftPath = findPath(tree.children[0], id)
  if (leftPath) return [0, ...leftPath]
  const rightPath = findPath(tree.children[1], id)
  if (rightPath) return [1, ...rightPath]
  return null
}

function getNodeAtPath(tree: PanelNode, path: number[]): PanelNode {
  let node = tree
  for (const step of path) {
    if (node.type !== 'split') throw new Error('Invalid path into panel tree')
    node = node.children[step]
  }
  return node
}

function setNodeAtPath(tree: PanelNode, path: number[], replacement: PanelNode): PanelNode {
  if (path.length === 0) return replacement
  if (tree.type !== 'split') throw new Error('Invalid path into panel tree')
  const [step, ...rest] = path
  const children = [...tree.children] as [PanelNode, PanelNode]
  children[step] = setNodeAtPath(children[step], rest, replacement)
  return { ...tree, children }
}

export function swapWidgets(tree: PanelNode, draggedId: WidgetId, targetId: WidgetId): PanelNode {
  const draggedPath = findPath(tree, draggedId)
  const targetPath = findPath(tree, targetId)
  if (!draggedPath || !targetPath) return tree
  let next = setNodeAtPath(tree, draggedPath, widgetNode(targetId))
  next = setNodeAtPath(next, targetPath, widgetNode(draggedId))
  return next
}

function removeAtPath(tree: PanelNode, path: number[]): PanelNode {
  if (path.length === 0) throw new Error('Cannot remove the root node')
  const parentPath = path.slice(0, -1)
  const removedIndex = path[path.length - 1]
  const siblingIndex = removedIndex === 0 ? 1 : 0
  const parent = getNodeAtPath(tree, parentPath)
  if (parent.type !== 'split') throw new Error('Invalid path into panel tree')
  const sibling = parent.children[siblingIndex]
  return setNodeAtPath(tree, parentPath, sibling)
}

function insertAsSplit(
  tree: PanelNode,
  targetPath: number[],
  draggedNode: PanelNode,
  edge: 'top' | 'bottom' | 'left' | 'right',
): PanelNode {
  const targetNode = getNodeAtPath(tree, targetPath)
  const direction: PanelDirection = edge === 'top' || edge === 'bottom' ? 'column' : 'row'
  const draggedFirst = edge === 'top' || edge === 'left'
  const children: [PanelNode, PanelNode] = draggedFirst ? [draggedNode, targetNode] : [targetNode, draggedNode]
  return setNodeAtPath(tree, targetPath, splitNode(direction, [50, 50], children))
}

export function splitWidgetIn(
  tree: PanelNode,
  draggedId: WidgetId,
  targetId: WidgetId,
  edge: 'top' | 'bottom' | 'left' | 'right',
): PanelNode {
  const draggedPath = findPath(tree, draggedId)
  if (!draggedPath) return tree
  const afterRemoval = removeAtPath(tree, draggedPath)
  const targetPath = findPath(afterRemoval, targetId)
  if (!targetPath) return tree
  return insertAsSplit(afterRemoval, targetPath, widgetNode(draggedId), edge)
}

export function moveWidget(tree: PanelNode, draggedId: WidgetId, targetId: WidgetId, zone: DropZone): PanelNode {
  if (draggedId === targetId) return tree
  if (zone === 'center') return swapWidgets(tree, draggedId, targetId)
  return splitWidgetIn(tree, draggedId, targetId, zone)
}

export function collapseForVisibility(
  node: PanelNode,
  isVisible: (id: WidgetId) => boolean,
): PanelNode | null {
  if (node.type === 'widget') {
    return isVisible(node.id) ? node : null
  }
  const left = collapseForVisibility(node.children[0], isVisible)
  const right = collapseForVisibility(node.children[1], isVisible)
  if (left && right) return { ...node, children: [left, right] }
  if (left) return left
  if (right) return right
  return null
}

// Drop any widget node whose id is no longer known — e.g. a removed widget (like the old
// 'recorder') left behind in a saved custom layout — collapsing the split around it the same
// way collapseForVisibility does for hidden widgets. Returns null if nothing known remains.
export function pruneUnknownWidgets(
  node: PanelNode,
  isKnown: (id: string) => boolean,
): PanelNode | null {
  if (node.type === 'widget') return isKnown(node.id) ? node : null
  const left = pruneUnknownWidgets(node.children[0], isKnown)
  const right = pruneUnknownWidgets(node.children[1], isKnown)
  if (left && right) return { ...node, children: [left, right] }
  return left ?? right ?? null
}

// All widget ids under a subtree.
export function leavesOf(node: PanelNode): WidgetId[] {
  if (node.type === 'widget') return [node.id]
  return [...leavesOf(node.children[0]), ...leavesOf(node.children[1])]
}

function visibleLeavesKey(node: PanelNode, isVisible: (id: WidgetId) => boolean): string {
  return leavesOf(node).filter(isVisible).sort().join(',')
}

// A resized split is identified in the rendered (collapsed) tree by the set of visible
// widgets on each side of its divider. collapseForVisibility can shorten paths when a whole
// side is hidden, so we match the stored tree by that visible-leaf signature rather than a
// path. Returns the SAME tree reference when nothing matches or the sizes are unchanged, so
// callers can detect a no-op (and avoid forking a preset into a custom layout needlessly).
export function setSizesByVisibleLeaves(
  tree: PanelNode,
  isVisible: (id: WidgetId) => boolean,
  leftLeaves: WidgetId[],
  rightLeaves: WidgetId[],
  sizes: [number, number],
): PanelNode {
  const wanted = [...leftLeaves].sort().join(',') + '|' + [...rightLeaves].sort().join(',')
  const EPS = 0.5 // ignore sub-pixel/rounding-only "changes"

  const recurse = (node: PanelNode): PanelNode => {
    if (node.type === 'widget') return node
    const key = visibleLeavesKey(node.children[0], isVisible) + '|' + visibleLeavesKey(node.children[1], isVisible)
    if (key === wanted) {
      if (Math.abs(node.sizes[0] - sizes[0]) < EPS && Math.abs(node.sizes[1] - sizes[1]) < EPS) {
        return node // no meaningful change
      }
      return { ...node, sizes: [sizes[0], sizes[1]] }
    }
    const left = recurse(node.children[0])
    const right = recurse(node.children[1])
    if (left === node.children[0] && right === node.children[1]) return node
    return { ...node, children: [left, right] }
  }

  return recurse(tree)
}
