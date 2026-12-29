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

import * as sdk from "@scaleway/data-orchestrator-sdk-typescript";
import { buildFlatGraph } from "./workflowSdk";

/**
 * The kind of task list a drag-and-drop destination holds, mirroring the way the flat
 * graph nests tasks inside their container.
 *
 * - `root` — the workflow's own `do` list;
 * - `do` / `for` — a do task's or a for task's `do` list, attached to the task node;
 * - `try` / `catch` — the `try` list and the `catch.do` list of a try/catch task, which
 *   the graph builder renders as container nodes of their own;
 * - `fork-branches` — a fork's `fork/branches` list, whose branches attach to the fork node;
 * - `listen-foreach` — a listen task's `foreach.do` list, attached to the task node;
 * - `call-subscription-foreach` — an AsyncAPI call's `with.subscription.foreach.do` list,
 *   attached to the call node.
 */
export type MoveDestinationKind =
  | "root"
  | "do"
  | "for"
  | "try"
  | "catch"
  | "fork-branches"
  | "listen-foreach"
  | "call-subscription-foreach";

/**
 * A task list a task can be dropped into during a structural drag.
 *
 * The two ids bridge the two layers involved in drag-and-drop: `parentId` is the
 * non-indexed editor id that {@link moveTask} accepts as `targetParentId`, while
 * `containerNodeId` is the id of the React Flow node whose rendered body holds the
 * list's children — the node the gesture hit-tests the pointer against.
 */
export type MoveDestination = {
  /** Non-indexed editor id of the task list, as accepted by `moveTask`'s `targetParentId`. */
  parentId: string;
  /** Id of the graph node rendering the list's children; `null` for the workflow root. */
  containerNodeId: string | null;
  /** Which kind of task list this destination holds. */
  kind: MoveDestinationKind;
  /** Display label of the container (the owning task's name), `null` for the root. */
  label: string | null;
};

/** Id of the flat graph's root node: the workflow document itself. */
const ROOT_GRAPH_ID = "root";

/** Non-indexed editor id of the workflow root task list. */
const ROOT_TASK_LIST_ID = "/do";

/**
 * Maps a flat-graph node that holds task children to the drag destination it represents.
 *
 * How a task list's children attach decides the mapping: do, for, listen, AsyncAPI-call
 * and fork containers render their children directly inside the *task node* (the list
 * itself lives below the task's properties), so the destination's `parentId` is derived
 * from the node id by appending the property path to the list. The try and catch lists,
 * by contrast, render as container nodes *of their own* whose id already is the list's
 * non-indexed editor id.
 *
 * @param node - Flat-graph node that parents at least one other node.
 * @returns The destination, or `undefined` when the node is not a task list holder —
 *   try/catch frames (they parent their try/catch containers, not tasks) and any future
 *   node type the mapping does not know yet.
 */
function graphNodeToMoveDestination(node: sdk.FlatGraphNode): MoveDestination | undefined {
  const common = { containerNodeId: node.id, label: node.label ?? null } as const;

  switch (node.type) {
    case sdk.GraphNodeType.Do:
      return { ...common, parentId: `${node.id}/do`, kind: "do" };
    case sdk.GraphNodeType.For:
      return { ...common, parentId: `${node.id}/do`, kind: "for" };
    case sdk.GraphNodeType.Try:
      // The graph builder gives the try list its own node: its id already addresses the list.
      return { ...common, parentId: node.id, kind: "try" };
    case sdk.GraphNodeType.Catch:
      // Same for the catch list, whose node id ends with `/catch/do`.
      return { ...common, parentId: node.id, kind: "catch" };
    case sdk.GraphNodeType.Fork:
      return { ...common, parentId: `${node.id}/fork/branches`, kind: "fork-branches" };
    case sdk.GraphNodeType.Listen:
      return { ...common, parentId: `${node.id}/foreach/do`, kind: "listen-foreach" };
    case sdk.GraphNodeType.Call:
      return {
        ...common,
        parentId: `${node.id}/with/subscription/foreach/do`,
        kind: "call-subscription-foreach",
      };
    default:
      // Try/catch frames parent their try/catch containers, not tasks: they are
      // waypoints between the frame and its lists, never a destination themselves.
      return undefined;
  }
}

/**
 * Enumerates every task list of the workflow that renders as a drop target, in flat-graph
 * document order — depth-first, following the `do` array of each list.
 *
 * Being graph-driven is the point: a destination exists when the diagram actually renders
 * a container for it, so a `catch` without a `do`, a listen without a `foreach` or a task
 * list the graph builder does not walk never shows up as a target the user could not see.
 * The workflow root always comes first with a `null` container node id: its children are
 * the top-level nodes, hit-tested against the canvas itself.
 *
 * @param model - Workflow to enumerate the drop destinations of.
 * @returns Every destination, root first, then the containers in document order.
 */
export function enumerateMoveDestinations(model: sdk.Specification.Workflow): MoveDestination[] {
  const graph = buildFlatGraph(model);

  // Every node that parents at least one other node holds (or is) a task list.
  const parentNodeIds = new Set<string>();
  for (const node of graph.nodes) {
    if (node.parentId !== undefined && node.parentId !== ROOT_GRAPH_ID) {
      parentNodeIds.add(node.parentId);
    }
  }

  const destinations: MoveDestination[] = [
    { parentId: ROOT_TASK_LIST_ID, containerNodeId: null, kind: "root", label: null },
  ];

  for (const node of graph.nodes) {
    if (parentNodeIds.has(node.id)) {
      const destination = graphNodeToMoveDestination(node);
      if (destination !== undefined) {
        destinations.push(destination);
      }
    }
  }

  return destinations;
}
