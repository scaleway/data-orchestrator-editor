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

import type { Meta, StoryObj } from "@storybook/react-vite";
import { createWorkflowStory } from "../helpers";
import { DiagramEditor } from "./DiagramEditor";

/**
 * Structural drag-and-drop on task nodes (distinct from the file-drop story): dragging
 * a task reorders it in its list or moves it — subtree included — into another task
 * list, and the canvas is rebuilt by a full layout. The root-level `innerTask` clashes
 * with the `holder`'s own `innerTask`, so dropping it on the holder is refused.
 */
const workflowExample = `document:
  dsl: '1.0.3'
  namespace: examples
  name: structural-drag
  version: '0.1.0'
do:
  - first:
      set:
        step: 1
  - holder:
      do:
        - innerTask:
            set:
              step: 2
        - lastInner:
            set:
              step: 3
  - innerTask:
      set:
        step: 4
  - tail:
      set:
        step: 5`;

const meta = {
  id: "diagram-editor-structural-drag",
  title: "Features/Diagram-Editor-Structural-Drag",
  component: DiagramEditor,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
  },
  render: (args, { globals }) => {
    return <DiagramEditor {...args} colorMode={args.colorMode ?? globals.colorMode ?? "system"} />;
  },
} satisfies Meta<typeof DiagramEditor>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Component: Story = createWorkflowStory(workflowExample);

/** Read-only: structural drag is disabled and drops never mutate the workflow. */
const readOnlyStory = createWorkflowStory(workflowExample);
export const ReadOnly: Story = {
  ...readOnlyStory,
  args: { ...readOnlyStory.args, isReadOnly: true },
};
