/*
 * Copyright 2021-Present The Open Workflow Specification Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { MoveDestination, MoveDestinationKind } from "../../core/moveDestinations";
import type { MoveTaskPosition } from "../../core/workflowEditing";

/** A rectangle in absolute flow coordinates. */
export type FlowBounds = { x: number; y: number; width: number; height: number };

/**
 * A node rectangle in absolute flow coordinates, gathered from React Flow's internal node
 * lookup rather than the DOM — with `onlyRenderVisibleElements`, off-screen nodes have no
 * DOM to measure.
 */
export type FlowRect = FlowBounds & { id: string };

/** A position in absolute flow coordinates. */
export type FlowPoint = { x: number; y: number };

/**
 * The axis along which the siblings of a destination list stack, and therefore the
 * axis the pointer position is compared on to locate an insertion gap.
 */
export type InsertionAxis = "x" | "y";

/** Space kept between an insertion line and geometry it would otherwise touch, in flow units. */
export const INSERTION_LINE_MARGIN = 16;

/** Minimum span of the insertion line along its cross axis, in flow units. */
export const INSERTION_LINE_MIN_SPAN = 48;

/** Rendered thickness of the insertion line, in flow units. */
export const INSERTION_LINE_THICKNESS = 3;

/** How far past the workflow's top-level tasks the root list still counts as a drop zone. */
export const ROOT_DROP_ZONE_MARGIN = 60;

/**
 * Returns the insertion axis of a destination kind: fork branches are parallel columns
 * laid out side by side, every other list stacks vertically (ELK `DOWN` direction).
 */
export function insertionAxisForDestinationKind(kind: MoveDestinationKind): InsertionAxis {
  return kind === "fork-branches" ? "x" : "y";
}

/** Whether a point lies inside (or on the border of) a rectangle. */
export function rectContainsPoint(rect: FlowBounds, point: FlowPoint): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

/** The smallest rectangle covering every input rectangle, inflated by `margin`. */
export function unionRects(rects: readonly FlowBounds[], margin = 0): FlowBounds | null {
  if (rects.length === 0) return null;

  const minX = Math.min(...rects.map((rect) => rect.x)) - margin;
  const minY = Math.min(...rects.map((rect) => rect.y)) - margin;
  const maxX = Math.max(...rects.map((rect) => rect.x + rect.width)) + margin;
  const maxY = Math.max(...rects.map((rect) => rect.y + rect.height)) + margin;

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Finds the innermost destination container whose rendered rectangle contains the
 * pointer, in absolute flow coordinates.
 *
 * Containers nest (a `do` inside a `try` inside the root), so several destinations can
 * contain the pointer at once; the smallest one is the innermost and wins — that is
 * where the user's pointer visually is. The workflow root is never returned: it has no
 * rectangle of its own and serves as the caller's fallback.
 *
 * @param pointer - Pointer position in absolute flow coordinates.
 * @param destinations - Every enumerated destination of the current model.
 * @param rectOf - Lookup of a container node id to its rendered rectangle.
 * @returns The innermost containing destination, or `undefined` when the pointer lies
 *   outside every container (the root list, if the caller decides so).
 */
export function findDestinationUnderPointer(
  pointer: FlowPoint,
  destinations: readonly MoveDestination[],
  rectOf: (nodeId: string) => FlowRect | undefined,
): MoveDestination | undefined {
  let innermost: { destination: MoveDestination; area: number } | undefined;

  for (const destination of destinations) {
    if (destination.containerNodeId === null) {
      continue; // The root is the fallback, never a hit-test candidate.
    }

    const rect = rectOf(destination.containerNodeId);
    if (rect === undefined || !rectContainsPoint(rect, pointer)) {
      continue;
    }

    const area = rect.width * rect.height;
    if (innermost === undefined || area < innermost.area) {
      innermost = { destination, area };
    }
  }

  return innermost?.destination;
}

/** Where a rendered child starts along an axis. */
function rectStart(rect: FlowBounds, axis: InsertionAxis): number {
  return axis === "y" ? rect.y : rect.x;
}

/** Where a rendered child ends along an axis. */
function rectEnd(rect: FlowBounds, axis: InsertionAxis): number {
  return axis === "y" ? rect.y + rect.height : rect.x + rect.width;
}

/** The centre of a rendered child along an axis. */
function rectCenter(rect: FlowBounds, axis: InsertionAxis): number {
  return (rectStart(rect, axis) + rectEnd(rect, axis)) / 2;
}

/** Where a rendered child starts along the cross axis (the axis the insertion line runs across). */
function rectCrossStart(rect: FlowBounds, axis: InsertionAxis): number {
  return axis === "y" ? rect.x : rect.y;
}

/** Where a rendered child ends along the cross axis. */
function rectCrossEnd(rect: FlowBounds, axis: InsertionAxis): number {
  return axis === "y" ? rect.x + rect.width : rect.y + rect.height;
}

/**
 * Locates the insertion gap a pointer falls into, among children sorted along the
 * insertion axis.
 *
 * The gap is the index the moved task would occupy: `0` places it before the first
 * child, `children.length` after the last one, and any value in between lands the task
 * between `children[gap - 1]` and `children[gap]`. A child whose centre the pointer
 * has not passed yet stays below the gap.
 */
function findInsertionGap(
  pointerAlong: number,
  childrenSorted: readonly FlowRect[],
  axis: InsertionAxis,
): number {
  let gap = 0;
  for (const child of childrenSorted) {
    if (pointerAlong > rectCenter(child, axis)) {
      gap++;
    } else {
      break;
    }
  }
  return gap;
}

/** The span the insertion line covers along the cross axis (the line runs across the siblings). */
function crossAxisSpan(
  children: readonly FlowRect[],
  containerRect: FlowBounds | null,
  pointer: FlowPoint,
  axis: InsertionAxis,
): { start: number; end: number } {
  if (children.length === 0) {
    if (containerRect !== null) {
      return { start: rectCrossStart(containerRect, axis), end: rectCrossEnd(containerRect, axis) };
    }
    // An empty root has no geometry of its own: a short line centred on the pointer.
    const center = axis === "y" ? pointer.x : pointer.y;
    return {
      start: center - INSERTION_LINE_MIN_SPAN / 2,
      end: center + INSERTION_LINE_MIN_SPAN / 2,
    };
  }

  let start =
    Math.min(...children.map((child) => rectCrossStart(child, axis))) - INSERTION_LINE_MARGIN;
  let end = Math.max(...children.map((child) => rectCrossEnd(child, axis))) + INSERTION_LINE_MARGIN;

  // Keep the line inside its container: outside it would overlap the container border.
  if (containerRect !== null) {
    start = Math.max(start, rectCrossStart(containerRect, axis));
    end = Math.min(end, rectCrossEnd(containerRect, axis));
  }

  if (end - start < INSERTION_LINE_MIN_SPAN) {
    const middle = (start + end) / 2;
    start = middle - INSERTION_LINE_MIN_SPAN / 2;
    end = middle + INSERTION_LINE_MIN_SPAN / 2;
  }

  return { start, end };
}

/**
 * The insertion feedback of a pointer hovering one destination list: where the task
 * would land, and the rectangle the insertion line occupies in absolute flow
 * coordinates (a horizontal bar for vertical lists, a vertical bar between fork
 * branches).
 */
export type StructuralInsertion = {
  /** The `position` argument `moveTask` would receive for this drop. */
  position: MoveTaskPosition;
  /** Absolute flow rectangle the ghost insertion-line node occupies. */
  lineRect: FlowRect;
  /** The axis the list stacks along; the line runs across it. */
  axis: InsertionAxis;
};

/**
 * Computes where a task dropped at `pointer` would land inside a destination list,
 * from the rendered geometry of the list's children.
 *
 * `children` must contain only the destination's rendered task nodes: they are both
 * the geometry the gaps are measured against and the pool of `{ after }` anchors, while
 * entry/exit terminals and the dragged task (and its subtree — its rectangle follows
 * the pointer and would be its own neighbour) are excluded by the caller.
 *
 * @param destination - The destination list the pointer hovers.
 * @param pointer - Pointer position in absolute flow coordinates.
 * @param children - Rendered child task rectangles of the destination list.
 * @param containerRect - The container's rectangle, `null` for the workflow root.
 * @returns The insertion position and the insertion-line rectangle.
 */
export function computeInsertion(
  destination: MoveDestination,
  pointer: FlowPoint,
  children: readonly FlowRect[],
  containerRect: FlowBounds | null,
): StructuralInsertion {
  const axis = insertionAxisForDestinationKind(destination.kind);
  const pointerAlong = axis === "y" ? pointer.y : pointer.x;
  const childrenSorted = [...children].sort((a, b) => rectStart(a, axis) - rectStart(b, axis));
  const gap = findInsertionGap(pointerAlong, childrenSorted, axis);

  // The anchor is the task sibling immediately above the gap; without one the task
  // lands at the start of the list, and in an empty list at its (only) end.
  let position: MoveTaskPosition = "end";
  if (gap === 0) {
    position = childrenSorted.length === 0 ? "end" : "start";
  } else {
    position = { after: childrenSorted[gap - 1]!.id };
  }

  // Gap bounds along the insertion axis: between two children when the gap is
  // interior, between the container edge (or a thin margin, at the root) and the
  // first/last child otherwise.
  const first = childrenSorted[0];
  const last = childrenSorted[childrenSorted.length - 1];
  let gapStart: number;
  let gapEnd: number;

  if (first === undefined || last === undefined) {
    if (containerRect === null) {
      // An empty root has no geometry: a short bar at the pointer.
      gapStart = pointerAlong - INSERTION_LINE_MARGIN / 2;
      gapEnd = pointerAlong + INSERTION_LINE_MARGIN / 2;
    } else {
      // An empty container: the line sits a third of the way into it, past its header.
      const span = rectEnd(containerRect, axis) - rectStart(containerRect, axis);
      gapStart = rectStart(containerRect, axis) + span / 3;
      gapEnd = gapStart + span / 3;
    }
  } else if (gap === 0) {
    gapEnd = rectStart(first, axis);
    gapStart =
      containerRect === null ? gapEnd - INSERTION_LINE_MARGIN : rectStart(containerRect, axis);
  } else if (gap === childrenSorted.length) {
    gapStart = rectEnd(last, axis);
    gapEnd =
      containerRect === null ? gapStart + INSERTION_LINE_MARGIN : rectEnd(containerRect, axis);
  } else {
    const above = childrenSorted[gap - 1]!;
    const below = childrenSorted[gap]!;
    gapStart = rectEnd(above, axis);
    gapEnd = rectStart(below, axis);
  }

  const along = (gapStart + gapEnd) / 2;
  const span = crossAxisSpan(childrenSorted, containerRect, pointer, axis);

  return {
    axis,
    position,
    lineRect:
      axis === "y"
        ? {
            id: destination.parentId,
            x: span.start,
            y: along,
            width: span.end - span.start,
            height: 0,
          }
        : {
            id: destination.parentId,
            x: along,
            y: span.start,
            width: 0,
            height: span.end - span.start,
          },
  };
}
