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

import * as React from "react";
import * as RF from "@xyflow/react";
import {
  checkMoveTask,
  enumerateMoveDestinations,
  moveTask,
  type MoveDestination,
  type MoveTaskCheck,
  type MoveTaskRefusalReason,
  type MoveTaskWarning,
} from "../../core";
import { useDiagramEditorContext } from "../../store/DiagramEditorContext";
import { useDraftChanges } from "@/side-panel/EditSession";
import type { BaseNodeData } from "../nodes/Nodes";
import {
  computeInsertion,
  findDestinationUnderPointer,
  rectContainsPoint,
  unionRects,
  ROOT_DROP_ZONE_MARGIN,
  type FlowPoint,
  type FlowRect,
  type StructuralInsertion,
} from "./structuralDrag";

/**
 * Live state of an active structural drag, for the diagram's drop feedback.
 */
export type StructuralDragState = {
  /** The dragged task's node id, which is its non-indexed editor task id. */
  taskId: string;
  /** Destination list under the pointer; `null` outside every drop zone. */
  destination: MoveDestination | null;
  /** Insertion feedback while the drop under the pointer would be allowed. */
  insertion: StructuralInsertion | null;
  /** Why the move under the pointer would be refused, when it would. */
  refusal: MoveTaskRefusalReason | null;
};

/** The controller returned by {@link useStructuralNodeDrag}. */
export type StructuralNodeDragController = {
  /** Whether React Flow node dragging is on: not read-only, no stale content, no dirty
   * task draft, and at most one node selected (multi-node drags are out of scope). */
  isNodeDragEnabled: boolean;
  onNodeDragStart: RF.OnNodeDrag;
  onNodeDrag: RF.OnNodeDrag;
  onNodeDragStop: RF.OnNodeDrag;
  /** The active drag's live state, `null` while no drag is in progress. */
  dragState: StructuralDragState | null;
  /** Warnings of the most recent committed move (references the move had to cut). */
  lastMoveWarnings: MoveTaskWarning[];
  dismissMoveWarnings: () => void;
};

/**
 * What a pointer position would mean as a drop: the hovered destination, the insertion
 * the geometry implies, and whether `checkMoveTask` accepts the move.
 */
type DropUnderPointer = {
  destination: MoveDestination | null;
  insertion: StructuralInsertion | null;
  refusal: MoveTaskRefusalReason | null;
  check: MoveTaskCheck | null;
};

const NO_DROP: DropUnderPointer = {
  destination: null,
  insertion: null,
  refusal: null,
  check: null,
};

/** Data held for the lifetime of one drag gesture. */
type ActiveDrag = {
  taskId: string;
  /** Pre-drag position and extent of the dragged node, restored when nothing is committed. */
  snapshot: { position: RF.XYPosition; extent: RF.Node["extent"] };
  /** Destinations of the model as it was when the drag started. */
  destinations: MoveDestination[];
  rootDestination: MoveDestination | undefined;
  /** Root drop zone captured before any movement, so it does not follow the pointer. */
  rootDropRect: FlowRect | null;
};

/** Pointer position in screen coordinates, from a mouse or touch drag event. */
function screenPointerOfEvent(event: MouseEvent | TouchEvent): RF.XYPosition {
  if ("clientX" in event) {
    return { x: event.clientX, y: event.clientY };
  }
  const touch = event.touches[0] ?? event.changedTouches[0];
  return { x: touch?.clientX ?? 0, y: touch?.clientY ?? 0 };
}

/**
 * A copy of `node` with its `extent` set to `extent`, the property omitted when it is
 * `undefined` — under `exactOptionalPropertyTypes` an explicit `undefined` is not
 * assignable, and an omitted extent is exactly the "no clamp" semantics the drag needs.
 */
function withExtent(node: RF.Node, extent: RF.Node["extent"]): RF.Node {
  const { extent: _previousExtent, ...rest } = node;
  return extent === undefined ? rest : { ...rest, extent };
}

const taskReferenceOf = (data: RF.Node["data"]): string | undefined =>
  (data as Partial<BaseNodeData> | undefined)?.taskReference;

/**
 * The structural drag gesture: moving a task node reorders or re-parents it in the
 * workflow model — the diagram is never repositioned cosmetically.
 *
 * The gesture resolves every pointer position against the rendered geometry (React
 * Flow's internal node lookup — nodes off screen have no DOM), shows where the task
 * would land, and on drop runs {@link moveTask} and commits the result through
 * `commitWorkflow`, so the canvas is rebuilt by a full ELK re-layout and the move lands
 * in undo history. A drop that would refuse (name conflict, destination inside the
 * dragged subtree, or no destination at all) restores the pre-drag position instead.
 *
 * React Flow only supplies the gesture: `nodesDraggable` must be wired to
 * {@link StructuralNodeDragController.isNodeDragEnabled} and the three handlers to the
 * matching `<ReactFlow>` props. Drags are disabled in read-only mode, while the
 * content is stale, while a task form holds unsaved changes (a move would silently
 * invalidate the open draft), and when several nodes are selected.
 */
export function useStructuralNodeDrag(): StructuralNodeDragController {
  const { model, nodes, isReadOnly, isContentStale, setNodes, setSelectedNodeId, commitWorkflow } =
    useDiagramEditorContext();
  const { hasChanges: hasDirtyDraft } = useDraftChanges();
  const reactFlowInstance = RF.useReactFlow();

  const [dragState, setDragState] = React.useState<StructuralDragState | null>(null);
  const [lastMoveWarnings, setLastMoveWarnings] = React.useState<MoveTaskWarning[]>([]);
  const [selectedNodeCount, setSelectedNodeCount] = React.useState(0);

  const activeDragRef = React.useRef<ActiveDrag | null>(null);

  const isNodeDragEnabled =
    !isReadOnly && !isContentStale && !hasDirtyDraft && selectedNodeCount <= 1;

  const handleSelectionChange = React.useCallback<RF.OnSelectionChangeFunc>(
    ({ nodes: selection }) => setSelectedNodeCount(selection.length),
    [],
  );
  RF.useOnSelectionChange({ onChange: handleSelectionChange });

  /** The rendered rectangle of a node, in absolute flow coordinates. */
  const flowRectOf = React.useCallback(
    (nodeId: string): FlowRect | undefined => {
      const internal = reactFlowInstance.getInternalNode(nodeId);
      if (internal === undefined) {
        return undefined;
      }
      const width = internal.measured.width ?? internal.internals.userNode.width;
      const height = internal.measured.height ?? internal.internals.userNode.height;
      if (width === undefined || height === undefined) {
        return undefined;
      }
      const { x, y } = internal.internals.positionAbsolute;
      return { id: nodeId, x, y, width, height };
    },
    [reactFlowInstance],
  );

  /**
   * Rendered child task rectangles of a destination list: task nodes directly parented
   * on the container (the workflow root when `containerNodeId` is `null`), minus
   * entry/exit terminals and port nodes (they carry no `taskReference`), minus the
   * dragged task and its subtree (the rectangle follows the pointer and would be its
   * own neighbour).
   */
  const taskChildrenOf = React.useCallback(
    (containerNodeId: string | null, draggedTaskId: string): FlowRect[] => {
      const subtreePrefix = `${draggedTaskId}/`;
      return reactFlowInstance
        .getNodes()
        .filter((node) => {
          const inContainer =
            containerNodeId === null
              ? node.parentId === undefined
              : node.parentId === containerNodeId;
          return (
            inContainer &&
            taskReferenceOf(node.data) !== undefined &&
            node.id !== draggedTaskId &&
            !node.id.startsWith(subtreePrefix)
          );
        })
        .flatMap((node) => {
          const rect = flowRectOf(node.id);
          return rect === undefined ? [] : [rect];
        });
    },
    [reactFlowInstance, flowRectOf],
  );

  /**
   * Resolves a pointer position in flow coordinates into the drop it means: the
   * innermost destination container under the pointer (never one inside the dragged
   * subtree — a task cannot become its own descendant), the workflow root when the
   * pointer stays inside the root drop zone, or nothing.
   *
   * Takes the active drag as an argument rather than reading the ref, so the drop
   * can be resolved after `onNodeDragStop` has already cleared the ref.
   */
  const computeDrop = React.useCallback(
    (pointer: FlowPoint, active: ActiveDrag): DropUnderPointer => {
      const currentModel = model;
      if (currentModel === null) {
        return NO_DROP;
      }

      const candidates = active.destinations.filter(
        (destination) =>
          destination.containerNodeId !== null &&
          destination.containerNodeId !== active.taskId &&
          !destination.containerNodeId.startsWith(`${active.taskId}/`),
      );
      const hovered = findDestinationUnderPointer(pointer, candidates, flowRectOf);

      let destination: MoveDestination | null = null;
      if (hovered !== undefined) {
        destination = hovered;
      } else if (
        active.rootDestination !== undefined &&
        active.rootDropRect !== null &&
        rectContainsPoint(active.rootDropRect, pointer)
      ) {
        destination = active.rootDestination;
      }

      if (destination === null) {
        return NO_DROP;
      }

      const containerNodeId = destination.containerNodeId;
      const children = taskChildrenOf(containerNodeId, active.taskId);
      const containerRect =
        containerNodeId === null ? active.rootDropRect : (flowRectOf(containerNodeId) ?? null);
      const insertion = computeInsertion(destination, pointer, children, containerRect);

      const check = checkMoveTask(currentModel, active.taskId, destination.parentId);
      return check.allowed
        ? { destination, insertion, refusal: null, check }
        : { destination, insertion: null, refusal: check.reason, check };
    },
    [model, flowRectOf, taskChildrenOf],
  );

  const onNodeDragStart = React.useCallback<RF.OnNodeDrag>(
    (_event, node, draggedNodes) => {
      setLastMoveWarnings([]);

      const taskId = node.id;
      const snapshot = { position: { ...node.position }, extent: node.extent };

      if (
        model === null ||
        isReadOnly ||
        isContentStale ||
        hasDirtyDraft ||
        draggedNodes.length > 1 ||
        taskReferenceOf(node.data) === undefined
      ) {
        // Drags are off while read-only, stale, with a dirty draft or with several
        // nodes selected, and a non-task node has no move semantics; `nodesDraggable`
        // and the per-node `draggable` flag should make this unreachable, but if a
        // gesture slips through, hold the snapshot with no destinations so every
        // pointer position resolves to no drop and the stop handler puts the node back
        // where it started.
        activeDragRef.current = {
          taskId,
          snapshot,
          destinations: [],
          rootDestination: undefined,
          rootDropRect: null,
        };
        setDragState(null);
        return;
      }

      const destinations = enumerateMoveDestinations(model);
      const rootTaskRects = taskChildrenOf(null, taskId).concat(flowRectOf(taskId) ?? []);
      const rootUnion = unionRects(rootTaskRects, ROOT_DROP_ZONE_MARGIN);

      activeDragRef.current = {
        taskId,
        snapshot,
        destinations,
        rootDestination: destinations.find((destination) => destination.containerNodeId === null),
        rootDropRect: rootUnion === null ? null : { id: "root-drop-zone", ...rootUnion },
      };

      // Let the dragged node leave its parent container: the `extent: "parent"` clamp
      // React Flow applies to child nodes would pin it at the container's border.
      // Descendants follow their parent; only this node needs its extent lifted.
      setNodes((current) =>
        current.map((currentNode) =>
          currentNode.id === taskId ? withExtent(currentNode, undefined) : currentNode,
        ),
      );

      setDragState({ taskId, destination: null, insertion: null, refusal: null });
    },
    [model, isReadOnly, isContentStale, hasDirtyDraft, setNodes, flowRectOf, taskChildrenOf],
  );

  const onNodeDrag = React.useCallback<RF.OnNodeDrag>(
    (event, node) => {
      const active = activeDragRef.current;
      if (active === null || node.id !== active.taskId) {
        return;
      }
      // A refused gesture (snapshot with no destinations) shows no feedback at all;
      // its stop handler still snaps the node back.
      if (active.destinations.length === 0) {
        return;
      }
      const pointer = reactFlowInstance.screenToFlowPosition(screenPointerOfEvent(event));
      const drop = computeDrop(pointer, active);
      setDragState({ taskId: active.taskId, ...drop });
    },
    [reactFlowInstance, computeDrop],
  );

  /** Puts the dragged node back to its pre-drag position, extent included. */
  const restoreDraggedNode = React.useCallback(
    (active: ActiveDrag) => {
      const { position, extent } = active.snapshot;
      setNodes((current) =>
        current.map((currentNode) =>
          currentNode.id === active.taskId
            ? { ...withExtent(currentNode, extent), position }
            : currentNode,
        ),
      );
    },
    [setNodes],
  );

  const onNodeDragStop = React.useCallback<RF.OnNodeDrag>(
    (event, node) => {
      const active = activeDragRef.current;

      if (active === null || node.id !== active.taskId || model === null) {
        activeDragRef.current = null;
        setDragState(null);
        return;
      }

      // Resolve the drop before ending the gesture: the feedback state and the ref
      // must go away even when the move below throws.
      const pointer = reactFlowInstance.screenToFlowPosition(screenPointerOfEvent(event));
      const drop = computeDrop(pointer, active);

      activeDragRef.current = null;
      setDragState(null);

      if (drop.check?.allowed && drop.destination !== null && drop.insertion !== null) {
        try {
          const result = moveTask(
            model,
            active.taskId,
            drop.destination.parentId,
            drop.insertion.position,
          );
          if (result.workflow !== model) {
            commitWorkflow(result.workflow);
            // The task keeps its name, so its id is its destination list plus it.
            const taskName = active.taskId.slice(active.taskId.lastIndexOf("/") + 1);
            setSelectedNodeId(`${drop.destination.parentId}/${taskName}`);
            setLastMoveWarnings(result.warnings);
            return;
          }
          // A same-scope no-op (the task lands back on its current index): nothing to
          // commit, and the dragged node goes back where the model says it belongs.
          restoreDraggedNode(active);
          return;
        } catch {
          // moveTask disagreed with checkMoveTask: fall through and restore, never
          // commit a move the guards refused.
        }
      }

      restoreDraggedNode(active);
    },
    [model, commitWorkflow, setSelectedNodeId, reactFlowInstance, computeDrop, restoreDraggedNode],
  );

  // Safety net: a drag outliving its node (model replaced mid-gesture) stops cleanly.
  React.useEffect(() => {
    const active = activeDragRef.current;
    if (active === null || nodes.some((node) => node.id === active.taskId)) {
      return;
    }
    activeDragRef.current = null;
    setDragState(null);
  }, [nodes]);

  const dismissMoveWarnings = React.useCallback(() => setLastMoveWarnings([]), []);

  return {
    isNodeDragEnabled,
    onNodeDragStart,
    onNodeDrag,
    onNodeDragStop,
    dragState,
    lastMoveWarnings,
    dismissMoveWarnings,
  };
}
