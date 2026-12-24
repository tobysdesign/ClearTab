import { describe, it, expect } from 'vitest'
import { notetakerToTree, taskmasterToTree, evenToTree, presetToTree } from './panel-tree'
import { findPath, swapWidgets } from './panel-tree'
import { splitWidgetIn, moveWidget } from './panel-tree'
import { collapseForVisibility } from './panel-tree'
import type { PanelNode, WidgetId } from './panel-tree'

describe('preset to tree converters', () => {
  it('notetakerToTree puts Notes on the left and Tasks over Schedule|(Weather/Countdown) on the right', () => {
    const tree = notetakerToTree()
    expect(tree).toEqual({
      type: 'split', direction: 'row', sizes: [62, 38],
      children: [
        { type: 'widget', id: 'notes' },
        {
          type: 'split', direction: 'column', sizes: [42, 58],
          children: [
            { type: 'widget', id: 'tasks' },
            {
              type: 'split', direction: 'row', sizes: [55, 45],
              children: [
                { type: 'widget', id: 'schedule' },
                { type: 'split', direction: 'column', sizes: [50, 50], children: [{ type: 'widget', id: 'weather' }, { type: 'widget', id: 'countdown' }] },
              ],
            },
          ],
        },
      ],
    })
  })

  it('taskmasterToTree leads with Schedule (and tucked Weather) on the left and Notes in the middle', () => {
    const tree = taskmasterToTree()
    if (tree.type !== 'split') throw new Error('expected split')
    expect(findPath(tree, 'schedule')?.[0]).toBe(0)
    expect(findPath(tree, 'weather')?.[0]).toBe(0)
    expect(findPath(tree, 'notes')).toEqual([1, 0])
  })

  it('evenToTree leads with Notes and lays the rest out across columns', () => {
    const tree = evenToTree()
    if (tree.type !== 'split') throw new Error('expected split')
    expect(tree.direction).toBe('row')
    expect(tree.children[0]).toEqual({ type: 'widget', id: 'notes' })
  })

  it('presetToTree dispatches to the matching converter', () => {
    expect(presetToTree('notetaker')).toEqual(notetakerToTree())
    expect(presetToTree('even')).toEqual(evenToTree())
  })
})

describe('findPath', () => {
  it('finds the path to a deeply nested leaf', () => {
    const tree = notetakerToTree()
    expect(findPath(tree, 'weather')).toEqual([1, 1, 1, 0])
  })

  it('returns null for a widget not present in the tree', () => {
    expect(findPath({ type: 'widget', id: 'notes' }, 'tasks')).toBeNull()
  })
})

describe('swapWidgets', () => {
  it('swaps two leaves, leaving the tree shape unchanged', () => {
    const tree = notetakerToTree()
    const result = swapWidgets(tree, 'schedule', 'weather')
    expect(findPath(result, 'weather')).toEqual(findPath(tree, 'schedule'))
    expect(findPath(result, 'schedule')).toEqual(findPath(tree, 'weather'))
  })

  it('swapping notes and tasks moves notes into the tall left slot', () => {
    const tree = notetakerToTree()
    const result = swapWidgets(tree, 'notes', 'tasks')
    expect(findPath(result, 'tasks')).toEqual([0])
    expect(findPath(result, 'notes')).toEqual([1, 0])
  })

  it('is a no-op when swapping a widget with itself', () => {
    const tree = notetakerToTree()
    expect(swapWidgets(tree, 'notes', 'notes')).toEqual(tree)
  })
})

describe('splitWidgetIn', () => {
  it('dropping on the left edge of weather inserts the dragged widget to its left', () => {
    const tree = notetakerToTree()
    const result = splitWidgetIn(tree, 'countdown', 'weather', 'left')
    const weatherParentPath = findPath(result, 'weather')!.slice(0, -1)
    expect(findPath(result, 'countdown')).toEqual([...weatherParentPath, 0])
    expect(findPath(result, 'weather')).toEqual([...weatherParentPath, 1])
  })

  it('removing the dragged widget collapses its old parent split to the remaining sibling', () => {
    const tree = notetakerToTree()
    const result = splitWidgetIn(tree, 'schedule', 'notes', 'top')
    expect(findPath(result, 'weather')).toEqual([1, 1, 0])
  })
})

describe('moveWidget', () => {
  it('dispatches center drops to swapWidgets', () => {
    const tree = notetakerToTree()
    expect(moveWidget(tree, 'schedule', 'weather', 'center')).toEqual(swapWidgets(tree, 'schedule', 'weather'))
  })

  it('dispatches edge drops to splitWidgetIn', () => {
    const tree = notetakerToTree()
    expect(moveWidget(tree, 'countdown', 'weather', 'left')).toEqual(splitWidgetIn(tree, 'countdown', 'weather', 'left'))
  })

  it('is a no-op when dragging a widget onto itself', () => {
    const tree = notetakerToTree()
    expect(moveWidget(tree, 'notes', 'notes', 'center')).toEqual(tree)
  })
})

describe('collapseForVisibility', () => {
  it('returns the tree unchanged when every widget is visible', () => {
    const tree = notetakerToTree()
    expect(collapseForVisibility(tree, () => true)).toEqual(tree)
  })

  it('collapses a split to its one remaining visible child', () => {
    const tree = notetakerToTree()
    const isVisible = (id: WidgetId) => id !== 'weather'
    const result = collapseForVisibility(tree, isVisible)
    expect(findPath(result!, 'schedule')).toEqual([1, 1, 0])
    expect(findPath(result!, 'weather')).toBeNull()
  })

  it('returns null when every widget under a node is hidden', () => {
    const tree: PanelNode = {
      type: 'split', direction: 'row', sizes: [50, 50],
      children: [{ type: 'widget', id: 'schedule' }, { type: 'widget', id: 'weather' }],
    }
    expect(collapseForVisibility(tree, () => false)).toBeNull()
  })

  it('collapsing to the only visible widget returns just that leaf', () => {
    const tree = notetakerToTree()
    const isVisible = (id: WidgetId) => id === 'notes'
    expect(collapseForVisibility(tree, isVisible)).toEqual({ type: 'widget', id: 'notes' })
  })
})
