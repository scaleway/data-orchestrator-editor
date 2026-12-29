<!--
   Copyright 2021-Present The Open Workflow Specification Authors

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

   http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
-->

# ADR: Structural Drag-and-Drop for Moving Tasks in the Diagram Editor

**Status:** Accepted (Scaleway fork)

## Context

The diagram editor renders the workflow as a pure view of the YAML/JSON source of
truth. Node positions are not stored anywhere: whenever the model changes, the
diagram is rebuilt and laid out by ELK (`Diagram.tsx` → `applyAutoLayout`). Node
dragging is explicitly disabled today (`nodesDraggable={false}`).

The upstream post-MVP ADR deliberately rejected free-form canvas drag-and-drop on
the grounds of disproportionate layout and connection complexity. This fork
(Scaleway Data Orchestrator editor) serves a different user base and needs a
task-moving gesture.

Structural editing primitives already exist in
`packages/open-workflow-diagram-editor/src/core/workflowEditing.ts`
(`findTask`, `updateTask`, `replaceTask`, `deleteTask`, `addTask`), unit-tested
but not yet exposed through any UI.

## Decision

The fork introduces **structural drag-and-drop**: dragging a task node is a
gesture that produces a **model mutation**, exactly like a side-panel edit. It
is not canvas repositioning.

1. **Drag = move in the model, not on the canvas.** Positions stay fully
   derived. After a drop, `commitWorkflow` triggers a full rebuild and an ELK
   re-layout. Undo/redo, YAML serialisation (`getContent()`), validation and
   read-only mode are inherited for free.
2. **Supported moves (V1):**
   - reorder within the same task list (a `do` list, etc.) — the default
     sequential flow changes accordingly;
   - move between lists (another `do`, a `try`, a `catch`, a `for.do`, a
     `listen.foreach.do`, …);
   - move a container task (fork, try, do…) with its whole subtree;
   - drop on a fork node — the task becomes a new concurrent branch (appended
     to `fork.branches`).
3. **Drop semantics: insertion line.** A line is shown between two siblings,
   or at the end of a container's list. There is no drop-on-node-means-something-else
   ambiguity.
4. **Name conflicts block the drop.** Task names are list-scoped identifiers;
   a move whose destination already holds the same name is refused with an
   explanatory message.
5. **Cross-scope moves cut dangling references, with a warning.** Same-scope
   reorders never touch references (names are unchanged). When a task leaves
   its scope, same-scope `switch` cases whose `then` named it are pruned
   (mirroring `deleteTask`), and plain sibling `then` fields pointing at it are
   neutralised (removed, so the task falls through to its natural next). Every
   cut is reported in an inline banner after the drop.
6. **No rewiring in scope.** Redirecting `then` / re-cabling switch cases is a
   distinct operation and remains out of scope; possibly edge-dragging later.
7. **Guards:** disabled in read-only mode, disabled while a dirty edit session
   is open (consistent with the existing navigation guard), multi-node drags
   are not applied, terminal nodes (start/end/entry/exit) are not draggable,
   and a task can never be dropped into its own subtree.

## Implementation sketch

Four layers, respecting the repository isolation rules (SDK-facing logic in
`src/core/`, React Flow components in `src/react-flow/`):

- **`moveTask(workflow, taskId, targetParentId, position)`** in
  `src/core/workflowEditing.ts` — a pure primitive returning
  `{ workflow, warnings }` or throwing a typed block error. Self-descendant and
  name-conflict guards live here as a safety net. Composing `deleteTask` +
  `addTask` is explicitly rejected: the switch-case pruning in `deleteTask`
  would silently destroy references that a move keeps valid.
- **`enumerateDestinations(model, taskId)`** in `src/core/` — a pure function
  listing the valid destination lists (outside the dragged subtree) with their
  members, container node, name-conflict flags and a "fork branches" marker.
  Screen-space hit-testing lives in the React Flow layer.
- **`useStructuralNodeDrag`** hook in `src/react-flow/diagram/` — the drag
  state machine wired into `Diagram.tsx` (`nodesDraggable={!isReadOnly}`).
  Overrides `extent: "parent"` during a drag, snapshots and restores positions
  on invalid drops, and hit-tests via pointer coordinates (never via the DOM,
  since `onlyRenderVisibleElements` makes it unreliable).
- **Visual feedback** — the insertion line is rendered as a ghost,
  non-interactive React Flow node; the target container is highlighted; a
  forbidden cursor signals illegal positions; warnings appear in an inline
  top-left banner with i18n strings. Playwright E2E tests simulate drags and
  assert the YAML output; a dedicated Storybook story is added (distinct from
  the existing file-drop story).

`resolveParentTaskList` in `workflowEditing.ts` is extended to accept
`fork/branches` lists as valid parents (it currently and deliberately rejects
paths going through intermediate config objects).

## Consequences

**Positive**

- The gesture users expect for "moving tasks", without giving up the
  text-is-the-source-of-truth architecture.
- Undo/redo, validation, YAML output and read-only come for free.
- No position persistence problem: there is nothing to store or reconcile.

**Trade-offs**

- Deliberate divergence from the upstream ADR; future upstream changes to
  `workflowEditing.ts` and `Diagram.tsx` will need careful merges.
- The diagram re-flows after every move (ELK) — accepted, even though it can
  feel jumpy on large workflows.
- Mouse-only in V1 (keyboard move is deferred; the side panel remains the
  accessible path once structural add/move UI lands there).
- Plain `then` neutralisation changes execution semantics silently, mitigated
  by the warning banner.

## References

- [Post-MVP roadmap ADR](./adr-shared-workflow-editor-post-mvp.md) — the
  upstream position on drag-and-drop
- `packages/open-workflow-diagram-editor/src/core/workflowEditing.ts`
- `packages/open-workflow-diagram-editor/src/react-flow/diagram/Diagram.tsx`
