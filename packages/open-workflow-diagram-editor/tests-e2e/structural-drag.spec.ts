/*
 * Copyright 2021-Present The Open Workflow Specification Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { expect, test, type Page } from "@playwright/test";
import { waitForDiagram } from "./helpers";

const storyUrl = "/iframe.html?id=diagram-editor-structural-drag--component";
const readOnlyStoryUrl = "/iframe.html?id=diagram-editor-structural-drag--read-only";

/** Bounding box of a node's rendered rectangle. */
async function nodeBox(page: Page, nodeId: string) {
  const box = await page.getByTestId(`rf__node-${nodeId}`).boundingBox();
  expect(box, `node ${nodeId} should be rendered`).not.toBeNull();
  return box!;
}

/** Center of a node's rendered rectangle. */
async function nodeCenter(page: Page, nodeId: string) {
  const box = await nodeBox(page, nodeId);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Presses on the center of `fromNode` and moves the pointer to (x, y) in steps. */
async function startDragTo(page: Page, fromNode: string, x: number, y: number) {
  const from = await nodeCenter(page, fromNode);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 12 });
}

test("dragging a task into a container moves it in the model and re-lays out the canvas", async ({
  page,
}) => {
  await page.goto(storyUrl);
  await waitForDiagram(page);

  // Aim at the gap between the two children of `holder`.
  const innerBox = await nodeBox(page, "/do/holder/do/innerTask");
  const lastBox = await nodeBox(page, "/do/holder/do/lastInner");
  const targetX = innerBox.x + innerBox.width / 2;
  const targetY = (innerBox.y + innerBox.height + lastBox.y) / 2;

  await startDragTo(page, "/do/first", targetX, targetY);

  // While hovered: the insertion line floats in the gap, the holder is highlighted
  // as the drop destination, and the gesture is not refused.
  await expect(page.getByTestId("structural-insertion-line")).toBeVisible();
  await expect(page.getByTestId("rf__node-/do/holder")).toHaveClass(/drop-target/);
  await expect(page.getByTestId("diagram-container")).not.toHaveClass(/structural-drag-refused/);

  await page.mouse.up();

  // The drop commits a model move: the task's new node id is its destination list plus
  // its name, the old root-level node is gone, and the new layout settles on it.
  await expect(page.getByTestId("rf__node-/do/holder/do/first")).toBeVisible();
  await expect(page.getByTestId("rf__node-/do/first")).toHaveCount(0);
  // Placed between the two siblings of the hovered gap.
  await expect(page.getByTestId("structural-insertion-line")).toHaveCount(0);
});

test("dropping a task on a container with a name conflict is refused and snaps back", async ({
  page,
}) => {
  await page.goto(storyUrl);
  await waitForDiagram(page);

  const before = await nodeBox(page, "/do/innerTask");

  // The root-level innerTask clashes with the holder's own innerTask: hovering the
  // holder refuses the move.
  const holderInner = await nodeCenter(page, "/do/holder/do/innerTask");
  await startDragTo(page, "/do/innerTask", holderInner.x, holderInner.y);

  await expect(page.getByTestId("structural-insertion-line")).toHaveCount(0);
  await expect(page.getByTestId("rf__node-/do/holder")).toHaveClass(/drop-refused/);
  await expect(page.getByTestId("diagram-container")).toHaveClass(/structural-drag-refused/);

  await page.mouse.up();

  // Nothing was committed: the task is still a root-level node, and the canvas snapped
  // it back to where it was before the gesture.
  await expect(page.getByTestId("rf__node-/do/innerTask")).toBeVisible();
  await expect
    .poll(async () => {
      const after = await nodeBox(page, "/do/innerTask");
      return Math.abs(after.y - before.y) < 2 && Math.abs(after.x - before.x) < 2;
    })
    .toBe(true);
});

test("read-only mode disables structural dragging", async ({ page }) => {
  await page.goto(readOnlyStoryUrl);
  await waitForDiagram(page);

  const before = await nodeBox(page, "/do/first");
  const target = await nodeCenter(page, "/do/holder/do/innerTask");
  await startDragTo(page, "/do/first", target.x, target.y);

  // No drop feedback and no structural move: the node never leaves the root list.
  await expect(page.getByTestId("structural-insertion-line")).toHaveCount(0);
  await page.mouse.up();

  await expect(page.getByTestId("rf__node-/do/first")).toBeVisible();
  await expect(page.getByTestId("rf__node-/do/holder/do/first")).toHaveCount(0);
  const after = await nodeBox(page, "/do/first");
  expect(Math.abs(after.y - before.y)).toBeLessThan(2);
});
