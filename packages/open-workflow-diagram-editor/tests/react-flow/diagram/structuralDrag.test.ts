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

import { describe, expect, it } from "vitest";
import type { MoveDestination, MoveDestinationKind } from "../../../src/core/moveDestinations";
import {
  computeInsertion,
  findDestinationUnderPointer,
  insertionAxisForDestinationKind,
  rectContainsPoint,
  unionRects,
  type FlowRect,
} from "../../../src/react-flow/diagram/structuralDrag";

const destinationOf = (
  parentId: string,
  kind: MoveDestinationKind,
  containerNodeId: string | null,
): MoveDestination => ({ parentId, kind, containerNodeId, label: containerNodeId });

describe("insertionAxisForDestinationKind", () => {
  it("stacks every list vertically except fork branches, which run side by side", () => {
    const vertical: MoveDestinationKind[] = [
      "root",
      "do",
      "for",
      "try",
      "catch",
      "listen-foreach",
      "call-subscription-foreach",
    ];
    for (const kind of vertical) {
      expect(insertionAxisForDestinationKind(kind)).toBe("y");
    }
    expect(insertionAxisForDestinationKind("fork-branches")).toBe("x");
  });
});

describe("rectContainsPoint", () => {
  const rect = { x: 0, y: 0, width: 10, height: 10 };

  it("contains interior and border points, excludes the rest", () => {
    expect(rectContainsPoint(rect, { x: 5, y: 5 })).toBe(true);
    expect(rectContainsPoint(rect, { x: 10, y: 10 })).toBe(true);
    expect(rectContainsPoint(rect, { x: 10.5, y: 5 })).toBe(false);
    expect(rectContainsPoint(rect, { x: 5, y: -0.5 })).toBe(false);
  });
});

describe("unionRects", () => {
  it("returns null without rectangles", () => {
    expect(unionRects([])).toBeNull();
  });

  it("returns the single rectangle unchanged when the margin is zero", () => {
    expect(unionRects([{ x: 0, y: 0, width: 10, height: 10 }])).toEqual({
      x: 0,
      y: 0,
      width: 10,
      height: 10,
    });
  });

  it("covers every rectangle, inflated by the margin", () => {
    expect(
      unionRects(
        [
          { x: 0, y: 0, width: 10, height: 10 },
          { x: 100, y: 50, width: 10, height: 10 },
        ],
        5,
      ),
    ).toEqual({ x: -5, y: -5, width: 120, height: 70 });
  });
});

describe("findDestinationUnderPointer", () => {
  const destinations = [
    destinationOf("/do", "root", null),
    destinationOf("/do/t/do", "do", "outer"),
    destinationOf("/do/t/try", "try", "inner"),
  ];
  const rects = new Map<string, FlowRect>([
    ["outer", { id: "outer", x: 0, y: 0, width: 100, height: 100 }],
    ["inner", { id: "inner", x: 20, y: 20, width: 20, height: 20 }],
  ]);
  const rectOf = (nodeId: string): FlowRect | undefined => rects.get(nodeId);

  it("picks the innermost (smallest) containing destination", () => {
    expect(findDestinationUnderPointer({ x: 25, y: 25 }, destinations, rectOf)).toBe(
      destinations[2],
    );
  });

  it("falls back to the outer container outside the inner one", () => {
    expect(findDestinationUnderPointer({ x: 5, y: 5 }, destinations, rectOf)).toBe(destinations[1]);
  });

  it("finds nothing outside every container", () => {
    expect(findDestinationUnderPointer({ x: 150, y: 150 }, destinations, rectOf)).toBeUndefined();
  });

  it("skips destinations with no rendered rectangle", () => {
    const withoutInner = (nodeId: string): FlowRect | undefined =>
      nodeId === "inner" ? undefined : rects.get(nodeId);
    expect(findDestinationUnderPointer({ x: 25, y: 25 }, destinations, withoutInner)).toBe(
      destinations[1],
    );
  });
});

describe("computeInsertion", () => {
  const doDestination = destinationOf("/do/holder/do", "do", "/do/holder");
  const rootDestination = destinationOf("/do", "root", null);
  const container = { x: 0, y: 50, width: 300, height: 300 };
  const children: FlowRect[] = [
    { id: "/do/holder/do/inner", x: 10, y: 100, width: 180, height: 65 },
    { id: "/do/holder/do/alsoInner", x: 10, y: 200, width: 180, height: 65 },
  ];

  it("anchors after the sibling above the pointer and draws the line in the gap", () => {
    const insertion = computeInsertion(doDestination, { x: 100, y: 150 }, children, container);

    expect(insertion.axis).toBe("y");
    expect(insertion.position).toEqual({ after: "/do/holder/do/inner" });
    // Between the children's cross-extents (10-16 clamped to the container) and their gap.
    expect(insertion.lineRect).toEqual({
      id: "/do/holder/do",
      x: 0,
      y: 182.5,
      width: 206,
      height: 0,
    });
  });

  it("inserts at the start of the list, line between container top and first child", () => {
    const insertion = computeInsertion(doDestination, { x: 100, y: 50 }, children, container);

    expect(insertion.position).toBe("start");
    expect(insertion.lineRect).toEqual({
      id: "/do/holder/do",
      x: 0,
      y: 75,
      width: 206,
      height: 0,
    });
  });

  it("inserts at the end, line between last child and container bottom", () => {
    const insertion = computeInsertion(doDestination, { x: 100, y: 300 }, children, container);

    expect(insertion.position).toEqual({ after: "/do/holder/do/alsoInner" });
    expect(insertion.lineRect).toEqual({
      id: "/do/holder/do",
      x: 0,
      y: 307.5,
      width: 206,
      height: 0,
    });
  });

  it("at the root, spans the children without clamping and pads the outer gaps", () => {
    const before = computeInsertion(rootDestination, { x: 100, y: 50 }, children, null);
    const after = computeInsertion(rootDestination, { x: 100, y: 300 }, children, null);

    expect(before.position).toBe("start");
    expect(before.lineRect).toEqual({ id: "/do", x: -6, y: 92, width: 212, height: 0 });
    expect(after.position).toEqual({ after: "/do/holder/do/alsoInner" });
    expect(after.lineRect).toEqual({ id: "/do", x: -6, y: 273, width: 212, height: 0 });
  });

  it("in an empty container, lands at the end with the line a third of the way in", () => {
    const insertion = computeInsertion(doDestination, { x: 100, y: 250 }, [], container);

    expect(insertion.position).toBe("end");
    expect(insertion.lineRect).toEqual({
      id: "/do/holder/do",
      x: 0,
      y: 200,
      width: 300,
      height: 0,
    });
  });

  it("in an empty root, centres a short line on the pointer", () => {
    const insertion = computeInsertion(rootDestination, { x: 300, y: 400 }, [], null);

    expect(insertion.position).toBe("end");
    expect(insertion.lineRect).toEqual({ id: "/do", x: 276, y: 400, width: 48, height: 0 });
  });

  it("never lets the line shrink below its minimum span", () => {
    const narrow: FlowRect[] = [{ id: "/do/solo", x: 100, y: 100, width: 10, height: 40 }];
    const insertion = computeInsertion(rootDestination, { x: 105, y: 50 }, narrow, null);

    expect(insertion.lineRect).toEqual({ id: "/do", x: 81, y: 92, width: 48, height: 0 });
  });

  it("draws a vertical line between fork branches, clamped to the container", () => {
    const forkDestination = destinationOf("/do/f/fork/branches", "fork-branches", "/do/f");
    const forkContainer = { x: 0, y: 50, width: 320, height: 240 };
    const branches: FlowRect[] = [
      { id: "/do/f/fork/branches/one", x: 20, y: 70, width: 100, height: 200 },
      { id: "/do/f/fork/branches/two", x: 200, y: 90, width: 100, height: 160 },
    ];

    const between = computeInsertion(forkDestination, { x: 150, y: 170 }, branches, forkContainer);
    expect(between.axis).toBe("x");
    expect(between.position).toEqual({ after: "/do/f/fork/branches/one" });
    expect(between.lineRect).toEqual({
      id: "/do/f/fork/branches",
      x: 160,
      y: 54,
      width: 0,
      height: 232,
    });

    const before = computeInsertion(forkDestination, { x: 10, y: 170 }, branches, forkContainer);
    expect(before.position).toBe("start");
    expect(before.lineRect).toEqual({
      id: "/do/f/fork/branches",
      x: 10,
      y: 54,
      width: 0,
      height: 232,
    });

    const after = computeInsertion(forkDestination, { x: 280, y: 170 }, branches, forkContainer);
    expect(after.position).toEqual({ after: "/do/f/fork/branches/two" });
    expect(after.lineRect).toEqual({
      id: "/do/f/fork/branches",
      x: 310,
      y: 54,
      width: 0,
      height: 232,
    });
  });
});
