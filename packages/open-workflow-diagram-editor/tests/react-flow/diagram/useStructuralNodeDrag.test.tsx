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

import { act, waitFor } from "@testing-library/react";
import { ReactFlow } from "@xyflow/react";
import * as RF from "@xyflow/react";
import { Classes, type Specification } from "@scaleway/data-orchestrator-sdk-typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as autoLayoutModule from "../../../src/react-flow/diagram/autoLayout";
import { Diagram } from "../../../src/react-flow/diagram/Diagram";
import { useDraftChanges } from "../../../src/side-panel/EditSession";
import { renderWithProviders } from "../../test-utils/render-helpers";

// ReactFlow is stubbed to capture its props (the drag handlers under test) and
// useReactFlow to drive the geometry the hit-test runs against.
vi.mock("@xyflow/react", async () => {
  const actual = await vi.importActual("@xyflow/react");
  return {
    ...actual,
    ReactFlow: vi.fn(() => <div data-testid="react-flow-canvas" />),
    useReactFlow: vi.fn(),
  };
});

// Only the draft-dirty gate is mocked: the real edit session stays in place.
vi.mock("../../../src/side-panel/EditSession", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useDraftChanges: vi.fn() };
});

/**
 * Root holds `first`, the `holder` container (two children) and an `inner` task named
 * like the holder's first child — so moving the holder's `inner` to the root is a
 * name conflict.
 */
const DRAG_TEST_WORKFLOW = {
  document: { dsl: "1.0.3", name: "drag-test", version: "1.0.0", namespace: "default" },
  do: [
    { first: { set: { a: 1 } } },
    { holder: { do: [{ inner: { set: { c: 3 } } }, { alsoInner: { set: { d: 4 } } }] } },
    { inner: { set: { e: 5 } } },
  ],
};

/** Absolute rendered geometry of the drag-relevant nodes, in flow coordinates. */
const NODE_GEOMETRY: Record<string, { x: number; y: number; width: number; height: number }> = {
  "/do/first": { x: 100, y: 100, width: 220, height: 65 },
  "/do/holder": { x: 100, y: 370, width: 260, height: 400 },
  "/do/inner": { x: 100, y: 805, width: 220, height: 65 },
  "/do/holder/do/inner": { x: 110, y: 430, width: 220, height: 65 },
  "/do/holder/do/alsoInner": { x: 110, y: 565, width: 220, height: 65 },
};

/** Positions the fake layout stamps on the nodes, so snapshots can be asserted. */
const NODE_POSITIONS: Record<string, RF.XYPosition> = {
  "/do/first": { x: 100, y: 100 },
  "/do/holder": { x: 100, y: 370 },
  "/do/inner": { x: 100, y: 805 },
  "/do/holder/do/inner": { x: 110, y: 430 },
  "/do/holder/do/alsoInner": { x: 110, y: 565 },
};

type CanvasProps = {
  nodesDraggable: boolean;
  onNodeDragStart: RF.OnNodeDrag;
  onNodeDrag: RF.OnNodeDrag;
  onNodeDragStop: RF.OnNodeDrag;
};

function makeModel(data: object): Specification.Workflow {
  return new Classes.Workflow(data) as Specification.Workflow;
}

/** The mirrored nodes state: the mock `setNodes` writes here, `getNodes` reads here. */
let nodesState: RF.Node[] = [];

const namesOf = (list: unknown[]): string[] => list.map((item) => Object.keys(item as object)[0]!);

const holderDoNamesOf = (workflow: Specification.Workflow): string[] => {
  const holderEntry = (workflow.do ?? []).find(
    (item) => Object.keys(item as object)[0] === "holder",
  );
  const holder = (holderEntry as Record<string, { do?: unknown[] }>)?.holder;
  return namesOf(holder?.do ?? []);
};

const makeFakeLayout = () =>
  vi.spyOn(autoLayoutModule, "applyAutoLayout").mockImplementation(async (graph) => ({
    nodes: graph.nodes.map((node) => ({
      ...node,
      position: NODE_POSITIONS[node.id] ?? node.position,
    })),
    edges: [],
  }));

beforeEach(() => {
  nodesState = [];
  makeFakeLayout();

  vi.mocked(RF.useReactFlow).mockReturnValue({
    fitView: vi.fn(),
    getViewport: vi.fn().mockReturnValue({ x: 0, y: 0, zoom: 1 }),
    setViewport: vi.fn(),
    screenToFlowPosition: vi.fn((position: RF.XYPosition) => ({ ...position })),
    getNodes: vi.fn(() => nodesState),
    getInternalNode: vi.fn((nodeId: string) => {
      const geometry = NODE_GEOMETRY[nodeId];
      if (geometry === undefined) return undefined;
      return {
        measured: { width: geometry.width, height: geometry.height },
        internals: {
          positionAbsolute: { x: geometry.x, y: geometry.y },
          userNode:
            nodesState.find((node) => node.id === nodeId) ??
            ({ id: nodeId, width: geometry.width, height: geometry.height } as RF.Node),
        },
      };
    }),
  } as unknown as RF.ReactFlowInstance);

  vi.mocked(useDraftChanges).mockReturnValue({ hasChanges: false, paths: [] });
  vi.mocked(ReactFlow).mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderDiagram({ isReadOnly = false }: { isReadOnly?: boolean } = {}) {
  const model = makeModel(structuredClone(DRAG_TEST_WORKFLOW));
  const setNodes = vi.fn((action: RF.Node[] | ((current: RF.Node[]) => RF.Node[])) => {
    nodesState = typeof action === "function" ? action(nodesState) : action;
  });
  const setSelectedNodeId = vi.fn();
  const commitWorkflow = vi.fn();

  const view = renderWithProviders(<Diagram />, {
    model,
    isReadOnly,
    isContentStale: false,
    setNodes,
    setSelectedNodeId,
    commitWorkflow,
  });

  return { model, setNodes, setSelectedNodeId, commitWorkflow, ...view };
}

/** The canvas props of the latest ReactFlow render, once the canvas has mounted. */
async function canvasProps(): Promise<CanvasProps> {
  await waitFor(() => {
    expect(ReactFlow).toHaveBeenCalled();
    expect(nodesState.some((node) => node.id === "/do/first")).toBe(true);
  });
  const calls = vi.mocked(ReactFlow).mock.calls;
  return calls[calls.length - 1]![0] as unknown as CanvasProps;
}

const dragEvent = (x: number, y: number): MouseEvent =>
  new MouseEvent("pointermove", { clientX: x, clientY: y });

const nodeById = (id: string): RF.Node =>
  nodesState.find((node) => node.id === id) ?? ({ id } as RF.Node);

describe("useStructuralNodeDrag", () => {
  it("moves a task into a container between two of its children", async () => {
    const { model, setSelectedNodeId, commitWorkflow } = renderDiagram();
    const props = await canvasProps();

    const first = nodeById("/do/first");
    await act(async () => {
      props.onNodeDragStart(dragEvent(120, 500), first, [first]);
      props.onNodeDrag(dragEvent(120, 500), first, [first]);
      props.onNodeDragStop(dragEvent(120, 500), first, [first]);
    });

    expect(commitWorkflow).toHaveBeenCalledTimes(1);
    const committed = vi.mocked(commitWorkflow).mock.calls[0]![0];
    expect(committed).not.toBe(model);
    expect(namesOf(committed.do ?? [])).toEqual(["holder", "inner"]);
    expect(holderDoNamesOf(committed)).toEqual(["inner", "first", "alsoInner"]);
    expect(setSelectedNodeId).toHaveBeenCalledWith("/do/holder/do/first");
  });

  it("reorders within the root list", async () => {
    const { setSelectedNodeId, commitWorkflow } = renderDiagram();
    const props = await canvasProps();

    const first = nodeById("/do/first");
    // Between the holder and the root-level inner task.
    await act(async () => {
      props.onNodeDragStart(dragEvent(120, 790), first, [first]);
      props.onNodeDrag(dragEvent(120, 790), first, [first]);
      props.onNodeDragStop(dragEvent(120, 790), first, [first]);
    });

    expect(commitWorkflow).toHaveBeenCalledTimes(1);
    const committed = vi.mocked(commitWorkflow).mock.calls[0]![0];
    expect(namesOf(committed.do ?? [])).toEqual(["holder", "first", "inner"]);
    expect(holderDoNamesOf(committed)).toEqual(["inner", "alsoInner"]);
    expect(setSelectedNodeId).toHaveBeenCalledWith("/do/first");
  });

  it("restores the node and commits nothing on a name conflict at the destination", async () => {
    const { commitWorkflow } = renderDiagram();
    const props = await canvasProps();

    const inner = nodeById("/do/holder/do/inner");
    expect(inner.extent).toBe("parent");

    // Over the root list, between the holder and the root-level inner task.
    await act(async () => {
      props.onNodeDragStart(dragEvent(120, 790), inner, [inner]);
    });
    // The node is free to leave its container while the gesture is live.
    expect(nodeById("/do/holder/do/inner").extent).toBeUndefined();

    await act(async () => {
      props.onNodeDrag(dragEvent(120, 790), inner, [inner]);
      props.onNodeDragStop(dragEvent(120, 790), inner, [inner]);
    });

    expect(commitWorkflow).not.toHaveBeenCalled();
    const restored = nodeById("/do/holder/do/inner");
    expect(restored.position).toEqual(NODE_POSITIONS["/do/holder/do/inner"]);
    expect(restored.extent).toBe("parent");
  });

  it("restores the node when the drop happens outside every drop zone", async () => {
    const { commitWorkflow } = renderDiagram();
    const props = await canvasProps();

    const first = nodeById("/do/first");
    await act(async () => {
      props.onNodeDragStart(dragEvent(3000, 3000), first, [first]);
      props.onNodeDrag(dragEvent(3000, 3000), first, [first]);
      props.onNodeDragStop(dragEvent(3000, 3000), first, [first]);
    });

    expect(commitWorkflow).not.toHaveBeenCalled();
    expect(nodeById("/do/first").position).toEqual(NODE_POSITIONS["/do/first"]);
  });

  it("commits nothing when the drop lands the task back on its current index", async () => {
    const { commitWorkflow } = renderDiagram();
    const props = await canvasProps();

    const first = nodeById("/do/first");
    // Back over its own spot, before every remaining root sibling.
    await act(async () => {
      props.onNodeDragStart(dragEvent(120, 120), first, [first]);
      props.onNodeDrag(dragEvent(120, 120), first, [first]);
      props.onNodeDragStop(dragEvent(120, 120), first, [first]);
    });

    expect(commitWorkflow).not.toHaveBeenCalled();
    expect(nodeById("/do/first").position).toEqual(NODE_POSITIONS["/do/first"]);
  });

  it("keeps node dragging off while a task draft holds unsaved changes", async () => {
    vi.mocked(useDraftChanges).mockReturnValue({ hasChanges: true, paths: ["set.a"] });
    const dirty = renderDiagram();
    expect((await canvasProps()).nodesDraggable).toBe(false);
    dirty.unmount();

    vi.mocked(useDraftChanges).mockReturnValue({ hasChanges: false, paths: [] });
    vi.mocked(ReactFlow).mockClear();
    renderDiagram();
    expect((await canvasProps()).nodesDraggable).toBe(true);
  });

  it("keeps node dragging off in read-only mode", async () => {
    renderDiagram({ isReadOnly: true });
    expect((await canvasProps()).nodesDraggable).toBe(false);
  });

  it("ignores drags of nodes that are not tasks", async () => {
    const { commitWorkflow } = renderDiagram();
    const props = await canvasProps();

    const terminal = {
      id: "root-entry-node",
      type: "start",
      position: { x: 0, y: 0 },
      data: { label: "" },
    } as RF.Node;

    await act(async () => {
      props.onNodeDragStart(dragEvent(120, 500), terminal, [terminal]);
      props.onNodeDrag(dragEvent(120, 500), terminal, [terminal]);
      props.onNodeDragStop(dragEvent(120, 500), terminal, [terminal]);
    });

    expect(commitWorkflow).not.toHaveBeenCalled();
  });
});
