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

import { Classes, type Specification } from "@scaleway/data-orchestrator-sdk-typescript";
import { isObjectNotArray } from "./utils";

type TaskEntry = Record<string, Specification.Task>;

type TaskMutationTarget = {
  container: Specification.TaskList;
  taskEntry: TaskEntry;
  taskName: string;
};

/**
 * Workflow editing helpers in this file expect non-indexed editor task ids.
 *
 * These ids use workflow property names and task names instead of numeric task-list indexes.
 *
 * Supported examples:
 * - `/do/step1`
 * - `/do/tryBlock/try/step1`
 * - `/do/tryBlock/catch/do/recover`
 *
 * Not supported:
 * - `/do/0/step1`
 * - `/do/0/tryBlock/try/0/step1`
 *
 * Resolution rules:
 * - object properties are traversed by property name
 * - task lists such as `do`, `try`, and `catch.do` are traversed by matching task name
 * - same-name sibling tasks are not allowed at the same level, so name-based lookup is sufficient
 */

// ---------------------------------------------------------------------------
// Primitive helpers
// ---------------------------------------------------------------------------

/**
 * Splits an editor task id into path segments.
 *
 * @param taskId - Non-indexed task id used by workflow editing helpers.
 * @returns The non-empty path segments from the provided task id.
 */
function getPathSegments(taskId: string): string[] {
  return taskId.split("/").filter(Boolean);
}

/**
 * Checks whether a value is a workflow task list.
 *
 * @param value - Value to test.
 * @returns `true` when the value is a task list array.
 */
function isTaskList(value: unknown): value is Specification.TaskList {
  return Array.isArray(value);
}

/**
 * Finds the task entry object that owns a given task name within a task list.
 *
 * A single scan replaces the former `getNamedTask` / `getNamedTaskEntry` pair,
 * both of which iterated the same list with the same predicate.
 *
 * @param taskList - Task list to search.
 * @param taskName - Task name expected within that list level.
 * @returns The task entry containing that task name; otherwise `undefined`.
 */
function findTaskEntry(taskList: Specification.TaskList, taskName: string): TaskEntry | undefined {
  return taskList.find((entry) => Object.hasOwn(entry, taskName)) as TaskEntry | undefined;
}

/**
 * Creates a class-based workflow copy that can be mutated without changing the source workflow.
 *
 * @param workflow - Source workflow instance to clone.
 * @returns A copied workflow instance.
 */
function createWorkflowDraft(workflow: Specification.Workflow): Specification.Workflow {
  return new Classes.Workflow(workflow).normalize();
}

/**
 * Creates a SDK task item instance from a named task entry.
 *
 * @param taskEntry - Single-entry task object to materialize as a SDK task item.
 * @returns A SDK task item instance.
 */
function createTaskItem(taskEntry: TaskEntry): TaskEntry {
  return new Classes.TaskItem(taskEntry) as TaskEntry;
}

/**
 * Creates a SDK task instance from plain task data.
 *
 * @param task - Task data to materialize as a SDK task instance.
 * @returns A SDK task instance.
 */
function createTask(task: Specification.Task): Specification.Task {
  return new Classes.Task(task) as Specification.Task;
}

/**
 * Throws a standardized error when a task id cannot be resolved.
 *
 * @param taskId - Task id that could not be resolved.
 */
function throwTaskNotFound(taskId: string): never {
  throw new Error(`Task not found: ${taskId}`);
}

/**
 * Throws a standardized error when a parent id cannot be resolved to a valid task list.
 *
 * @param parentId - Parent id that could not be resolved.
 */
function throwInvalidParent(parentId: string): never {
  throw new Error(`Invalid parent: ${parentId}`);
}

/**
 * Returns the single task name stored in a task entry object.
 *
 * @param taskEntry - Task entry object containing one task name and task value.
 * @returns The task name stored in the entry.
 * @throws Error when the entry does not have exactly one key.
 */
function getTaskName(taskEntry: TaskEntry): string {
  const keys = Object.keys(taskEntry);
  if (keys.length === 0) {
    throw new Error("Malformed task entry: no task name found");
  }
  if (keys.length > 1) {
    throw new Error(
      `Malformed task entry: expected exactly one key but got ${keys.length} (${keys.join(", ")})`,
    );
  }
  return keys[0]!;
}

/**
 * Reads a task-list entry (`{ <name>: <task> }`) without trusting its shape, for code that
 * must tolerate an invalid workflow (validation, display). Unlike `getTaskName` it never throws.
 *
 * @param entry - A task-list item of unknown shape.
 * @returns The entry's (first) task name and its value; `undefined` when it is not an object
 * or has no key.
 */
export function readTaskEntry(entry: unknown): { name: string; task: unknown } | undefined {
  if (!isObjectNotArray(entry)) return undefined;
  const name: string | undefined = Object.keys(entry)[0];
  return name === undefined ? undefined : { name, task: entry[name] };
}

/**
 * Reads a same-scope `then` target from a task-like object.
 *
 * @param value - Task-like object that may contain a `then` property.
 * @returns The current `then` value when it is a string; otherwise `undefined`.
 */
function getThenValue(value: Record<string, unknown>): string | undefined {
  // eslint-disable-next-line unicorn/no-thenable -- `then` is an Open Workflow Spec field
  const thenValue = value["then"];
  return typeof thenValue === "string" ? thenValue : undefined;
}

/**
 * Writes a same-scope `then` target to a task-like object.
 *
 * @param value - Task-like object to update.
 * @param nextTaskName - New `then` target task name.
 */
function setThenValue(value: Record<string, unknown>, nextTaskName: string): void {
  // eslint-disable-next-line unicorn/no-thenable -- `then` is an Open Workflow Spec field
  value["then"] = nextTaskName;
}

/**
 * Iterates over every valid switch branch object inside a task's `switch` array,
 * calling `callback` with the branch, its case name, its parent item index, and the raw
 * switch array.
 *
 * Each `SwitchItem` is a single-key object `{ [caseName]: SwitchCase }`.
 * Only items that are non-null objects are visited; malformed entries are skipped.
 * Only the first key of an item is processed so itemIndex-to-switch-item mapping stays
 * deterministic even if malformed input contains multiple keys.
 *
 * @param task - Task that may contain a `switch` array.
 * @param callback - Called once per valid branch with
 *   `(branch, caseName, itemIndex, switchArray)`.
 */
function forEachSwitchItem(
  task: Specification.Task,
  callback: (
    branch: Record<string, unknown>,
    caseName: string,
    itemIndex: number,
    switchArray: unknown[],
  ) => void,
): void {
  const taskRecord = task as Record<string, unknown>;
  const maybeSwitch = taskRecord.switch;

  if (!Array.isArray(maybeSwitch)) {
    return;
  }

  for (let i = 0; i < maybeSwitch.length; i++) {
    const item = maybeSwitch[i];
    if (!item || typeof item !== "object") {
      continue;
    }

    // Each SwitchItem is a single-key object { [caseName]: SwitchCase }.
    const [caseName, branch] = Object.entries(item as Record<string, unknown>)[0] ?? [];
    if (caseName !== undefined && branch && typeof branch === "object") {
      callback(branch as Record<string, unknown>, caseName, i, maybeSwitch);
    }
  }
}

/**
 * Reserved `FlowDirective` keywords. Unlike task names, they are scope-independent
 * and stay meaningful wherever a task moves, so they are never cut by a move.
 */
const RESERVED_FLOW_DIRECTIVES = new Set(["continue", "exit", "end"]);

/** Whether a `FlowDirective` value is a reserved keyword rather than a same-scope task name. */
function isReservedFlowDirective(value: string): boolean {
  return RESERVED_FLOW_DIRECTIVES.has(value);
}

/**
 * Removes every switch case whose `then` value matches the given task name, returning the
 * removed case names.
 *
 * ## Why this is necessary
 *
 * A `SwitchCase.then` field is **required** and typed as `FlowDirective` — it must either be a
 * reserved keyword (`continue`, `exit`, `end`) or a valid task name in the same scope.  When a
 * referenced task leaves the scope its name ceases to exist there, leaving any pointing `then`
 * as a dangling reference that would make the workflow invalid.
 *
 * Because a switch case exists only to route execution to a target, losing its target makes
 * the whole case meaningless.  The safest automated recovery is therefore to drop the case
 * entirely.  Callers that need different semantics (e.g. reassigning the target) must do so
 * explicitly before moving/deleting the task.
 *
 * The removal is scope-local: only switch cases of tasks passed to this helper are affected.
 * Cases nested inside sub-tasks belong to a different scope and are left alone.
 *
 * @param task - Task whose inline switch cases may reference the moved name.
 * @param movedTaskName - Name of the task that is leaving the containing task list.
 * @returns The names of the switch cases that were removed, in list order.
 */
function removeSwitchCasesReferencing(task: Specification.Task, movedTaskName: string): string[] {
  // Collect indices to remove first, then splice in reverse to keep indices stable.
  const indicesToRemove: number[] = [];
  const removedCaseNames: string[] = [];

  forEachSwitchItem(task, (branch, caseName, itemIndex) => {
    if (getThenValue(branch) === movedTaskName) {
      indicesToRemove.push(itemIndex);
      removedCaseNames.push(caseName);
    }
  });

  if (indicesToRemove.length === 0) {
    return [];
  }

  const switchArray = (task as Record<string, unknown>).switch as unknown[];
  for (const i of indicesToRemove.reverse()) {
    switchArray.splice(i, 1);
  }

  return removedCaseNames;
}

/**
 * Removes the moved task's own switch cases whose `then` targets a same-scope task (any
 * non-reserved value), because such targets stay behind when the task moves to another scope.
 * Reserved flow directives keep working from any scope and are kept.
 *
 * @param task - Task that is being moved to another scope.
 * @returns The names of the switch cases that were removed, in list order.
 */
function removeSwitchCasesWithTaskNameTargets(task: Specification.Task): string[] {
  const indicesToRemove: number[] = [];
  const removedCaseNames: string[] = [];

  forEachSwitchItem(task, (branch, caseName, itemIndex) => {
    const thenValue = getThenValue(branch);
    if (thenValue !== undefined && !isReservedFlowDirective(thenValue)) {
      indicesToRemove.push(itemIndex);
      removedCaseNames.push(caseName);
    }
  });

  if (indicesToRemove.length === 0) {
    return [];
  }

  const switchArray = (task as Record<string, unknown>).switch as unknown[];
  for (const i of indicesToRemove.reverse()) {
    switchArray.splice(i, 1);
  }

  return removedCaseNames;
}

/**
 * Removes a task-level `then` when it targets the given task name.
 *
 * @param task - Task whose task-level `then` may reference the moved name.
 * @param movedTaskName - Name of the task that is leaving the containing task list.
 * @returns `true` when a `then` reference was removed.
 */
function removeTaskLevelThen(task: Specification.Task, movedTaskName: string): boolean {
  const taskRecord = task as Record<string, unknown>;
  if (getThenValue(taskRecord) !== movedTaskName) {
    return false;
  }
  // eslint-disable-next-line unicorn/no-thenable -- `then` is an Open Workflow Spec field
  delete taskRecord["then"];
  return true;
}

/**
 * Removes the moved task's own task-level `then` when it targets a same-scope task (any
 * non-reserved value): the target stays behind when the task moves to another scope.
 * Reserved flow directives keep working from any scope and are kept.
 *
 * @param task - Task that is being moved to another scope.
 * @returns `true` when a `then` reference was removed.
 */
function removeOutgoingTaskLevelThen(task: Specification.Task): boolean {
  const taskRecord = task as Record<string, unknown>;
  const thenValue = getThenValue(taskRecord);
  if (thenValue === undefined || isReservedFlowDirective(thenValue)) {
    return false;
  }
  // eslint-disable-next-line unicorn/no-thenable -- `then` is an Open Workflow Spec field
  delete taskRecord["then"];
  return true;
}

/**
 * Cuts every same-scope reference that a cross-scope move leaves dangling, both from the
 * moved task's siblings (they lose their target) and from the moved task itself (its own
 * targets stay behind in the old scope). Reserved flow directives are scope-independent
 * and are never cut. Every cut is reported as a structured warning.
 *
 * @param container - Task list the moved task is leaving.
 * @param movedEntry - The task-list entry being moved.
 * @param movedTaskName - Name of the moved task.
 * @param warnings - Collected warnings, appended in place.
 */
function collectCrossScopeReferenceCuts(
  container: Specification.TaskList,
  movedEntry: TaskEntry,
  movedTaskName: string,
  warnings: MoveTaskWarning[],
): void {
  for (const entry of container) {
    if (entry === movedEntry) {
      continue;
    }

    const sibling = readTaskEntry(entry);
    if (!sibling) {
      // Malformed entry — validation will flag it, nothing to cut.
      continue;
    }
    const siblingTask = sibling.task as Specification.Task;

    for (const caseName of removeSwitchCasesReferencing(siblingTask, movedTaskName)) {
      warnings.push({ kind: "switch-case-pruned", ownerTaskName: sibling.name, caseName });
    }
    if (removeTaskLevelThen(siblingTask, movedTaskName)) {
      warnings.push({ kind: "then-removed", ownerTaskName: sibling.name });
    }
  }

  const movedTask = movedEntry[movedTaskName]!;
  if (removeOutgoingTaskLevelThen(movedTask)) {
    warnings.push({ kind: "then-removed", ownerTaskName: movedTaskName });
  }
  for (const caseName of removeSwitchCasesWithTaskNameTargets(movedTask)) {
    warnings.push({ kind: "switch-case-pruned", ownerTaskName: movedTaskName, caseName });
  }
}

/**
 * Computes the insertion index of a move inside its destination list, expressed in
 * post-removal coordinates: the moved entry is assumed to have already left its source
 * position when the index is used.
 *
 * @param position - Where the task lands in the destination list.
 * @param destination - Destination task list (still holding the moved entry when same-scope).
 * @param targetParentId - Non-indexed editor id of the destination task list.
 * @param sameScope - Whether the destination is the very list the task is moving from.
 * @param sourceIndex - Current index of the moved entry in its source list.
 * @param movedTaskName - Name of the moved task.
 * @returns The index in the destination list at which the moved entry must be inserted.
 * @throws Error when an `after` sibling belongs to another scope or cannot be found.
 */
function resolveMoveInsertIndex(
  position: MoveTaskPosition,
  destination: Specification.TaskList,
  targetParentId: string,
  sameScope: boolean,
  sourceIndex: number,
  movedTaskName: string,
): number {
  if (position === "start") {
    return 0;
  }

  if (position === "end") {
    // The moved entry still occupies the destination while this runs: an end-of-list
    // insertion in the same list lands at `length - 1` once it is removed.
    return sameScope ? destination.length - 1 : destination.length;
  }

  const afterTaskId = position.after;
  const afterSegments = getPathSegments(afterTaskId);
  const afterParentId = "/" + afterSegments.slice(0, -1).join("/");
  const afterTaskName = afterSegments[afterSegments.length - 1]!;

  if (afterParentId !== targetParentId) {
    throw new Error(`afterTaskId "${afterTaskId}" does not belong to parent "${targetParentId}"`);
  }

  // Dropping a task right after itself leaves it exactly where it is.
  if (sameScope && afterTaskName === movedTaskName) {
    return sourceIndex;
  }

  const afterIndex = destination.findIndex((entry) => Object.hasOwn(entry, afterTaskName));

  if (afterIndex === -1) {
    throwTaskNotFound(afterTaskId);
  }

  // In the same list, an anchor located after the source shifts left once the source is
  // removed; everywhere else the anchor index is already final.
  return sameScope && afterIndex > sourceIndex ? afterIndex : afterIndex + 1;
}

/**
 * Updates same-scope `then` references from one task name to another.
 *
 * This only rewrites explicit task-name references in the same task scope:
 * - task-level `then`
 * - switch branch `then` values in `case` and `default` branches
 *
 * @param task - Task whose same-scope references may need rewriting.
 * @param oldTaskName - Previous task name that may still be referenced.
 * @param newTaskName - New task name that should replace the previous one.
 */
function updateThenReferences(
  task: Specification.Task,
  oldTaskName: string,
  newTaskName: string,
): void {
  const taskRecord = task as Record<string, unknown>;

  if (getThenValue(taskRecord) === oldTaskName) {
    setThenValue(taskRecord, newTaskName);
  }

  forEachSwitchItem(task, (branch) => {
    if (getThenValue(branch) === oldTaskName) {
      setThenValue(branch, newTaskName);
    }
  });
}

/**
 * Property names whose value is a workflow task list (`TaskList`).
 *
 * Only these names are accepted as the final segment of a parent id: `do` (the workflow root,
 * a `do` task, or a `for`/`foreach`/`catch` configuration), `try` (a try task) and `branches`
 * (a fork configuration). Any other array-valued property — a task's `switch` cases in
 * particular — must stay rejected as an insertion/move destination, or task items would
 * corrupt it.
 */
const TASK_LIST_PROPERTY_NAMES = new Set(["do", "try", "branches"]);

/**
 * Walks `segments` through the workflow object, returning the node reached after the last
 * segment has been consumed.
 *
 * At each step the traversal tries two strategies in order:
 * 1. **Task-list lookup** — when the current node is an array, find the entry whose key
 *    matches the segment and step into the task value.
 * 2. **Object property** — when the segment is a plain property of the current object,
 *    step into it.
 *
 * When neither strategy applies the `onError` callback is invoked (which must throw).
 *
 * @param start - Starting node (typically the workflow root).
 * @param segments - Path segments to walk.
 * @param onError - Called when a segment cannot be resolved; must throw.
 * @returns The value after the final step.
 */
function traversePathTo(start: unknown, segments: string[], onError: () => never): unknown {
  let current: unknown = start;

  for (const segment of segments) {
    if (isTaskList(current)) {
      const entry = findTaskEntry(current, segment);
      if (entry !== undefined) {
        current = entry[segment];
        continue;
      }
    } else if (current && typeof current === "object" && Object.hasOwn(current, segment)) {
      current = (current as Record<string, unknown>)[segment];
      continue;
    }

    onError();
  }

  return current;
}

/**
 * Iterates over every task in a task list, calling `callback` with the task value.
 *
 * Each entry in a `TaskList` is a single-key object `{ [taskName]: Task }`.
 * `Object.values(entry)[0]` is always defined for a well-formed list.
 *
 * @param container - Task list to iterate.
 * @param callback - Called once per task entry with the task value.
 */
function forEachTaskInList(
  container: Specification.TaskList,
  callback: (task: Specification.Task) => void,
): void {
  for (const entry of container) {
    callback(Object.values(entry)[0]! as Specification.Task);
  }
}

/**
 * Resolves a non-indexed editor task id to the task list entry that owns it.
 *
 * @param workflow - Workflow containing the target task.
 * @param taskId - Non-indexed editor task id.
 * @returns The owning task list, task entry, and task name.
 * @throws Error when the task id cannot be resolved in the workflow.
 */
function resolveTaskMutationTarget(
  workflow: Specification.Workflow,
  taskId: string,
): TaskMutationTarget {
  const pathSegments = getPathSegments(taskId);

  if (pathSegments.length < 2) {
    throwTaskNotFound(taskId);
  }

  // Walk all but the last two segments to reach the node that owns the container array.
  const node = traversePathTo(workflow, pathSegments.slice(0, -2), () => throwTaskNotFound(taskId));

  // pathSegments.length >= 2 is guaranteed above, so these two are always defined.
  const containerName = pathSegments[pathSegments.length - 2]!;
  const taskName = pathSegments[pathSegments.length - 1]!;

  if (!node || typeof node !== "object") {
    throwTaskNotFound(taskId);
  }

  const container = (node as Record<string, unknown>)[containerName];

  if (!isTaskList(container)) {
    throwTaskNotFound(taskId);
  }

  const taskEntry = findTaskEntry(container, taskName);

  if (!taskEntry) {
    throwTaskNotFound(taskId);
  }

  return { container, taskEntry, taskName };
}

/**
 * Resolves a non-indexed editor parent id to the task list it points to.
 *
 * The parent id must be a path that ends at a task-list property — one of
 * {@link TASK_LIST_PROPERTY_NAMES} — such as `/do` (workflow root), `/do/tryBlock/try`,
 * `/do/loopTask/do`, `/do/parallelWork/fork/branches` or `/do/tryBlock/catch/do`.
 *
 * Intermediate configuration objects (e.g. `ForkTaskConfiguration` reached via `fork`,
 * or a `catch`/`foreach` configuration) are valid waypoints: their task lists are legitimate
 * destinations for insertion and moves. The final segment allowlist is what keeps unrelated
 * array-valued properties (a task's `switch` cases in particular) from being corrupted with
 * task items.
 *
 * @param workflow - Workflow containing the target task list.
 * @param parentId - Non-indexed editor id pointing to a task list.
 * @returns The resolved task list.
 * @throws Error when the parent id cannot be resolved to a task list in the workflow.
 */
function resolveParentTaskList(
  workflow: Specification.Workflow,
  parentId: string,
): Specification.TaskList {
  const pathSegments = getPathSegments(parentId);

  if (pathSegments.length === 0) {
    throwInvalidParent(parentId);
  }

  const listName = pathSegments[pathSegments.length - 1]!;

  if (!TASK_LIST_PROPERTY_NAMES.has(listName)) {
    throwInvalidParent(parentId);
  }

  // Walk all but the last segment to reach the node that owns the task list.
  const node = traversePathTo(workflow, pathSegments.slice(0, -1), () =>
    throwInvalidParent(parentId),
  );

  if (!node || typeof node !== "object" || !Object.hasOwn(node, listName)) {
    throwInvalidParent(parentId);
  }

  const taskList = (node as Record<string, unknown>)[listName];

  if (!isTaskList(taskList)) {
    throwInvalidParent(parentId);
  }

  return taskList;
}

/** Whether a non-indexed task id names a fork branch (`…/fork/branches/<name>`). */
function isForkBranchId(taskId: string): boolean {
  const segments = getPathSegments(taskId);
  return segments.at(-3) === "fork" && segments.at(-2) === "branches";
}

/**
 * Names the other tasks in the task list that holds `taskId` — the tasks its `then` may
 * target (same scope only). Resolves every id shape `updateTask` does, including lists under
 * object properties (`/do/t/catch/do/x`, `/do/l/foreach/do/x`,
 * `/do/c/with/subscription/foreach/do/x`).
 *
 * A fork branch has none: the SDK builds each branch as its own one-task list, so a `then`
 * naming another branch makes `buildFlatGraph` throw.
 *
 * @param workflow - Workflow containing the task.
 * @param taskId - Non-indexed editor task id.
 * @returns The sibling task names in list order, excluding the task itself; `[]` when the id
 * cannot be resolved or names a fork branch.
 */
export function getSiblingTaskNames(workflow: Specification.Workflow, taskId: string): string[] {
  if (isForkBranchId(taskId)) return [];
  let target: TaskMutationTarget;
  try {
    target = resolveTaskMutationTarget(workflow, taskId);
  } catch {
    return [];
  }
  return target.container
    .map((entry) => readTaskEntry(entry)?.name)
    .filter((name): name is string => name !== undefined && name !== target.taskName);
}

/**
 * The task a non-indexed editor task id names in the workflow, read from the workflow itself:
 * unlike a diagram node's copy, it is current as soon as the workflow changes.
 *
 * @param workflow - Workflow containing the task.
 * @param taskId - Non-indexed editor task id (a diagram node id, `/do/t/catch/do/x`).
 * @returns The task, or `undefined` when the id cannot be resolved.
 */
export function findTask(
  workflow: Specification.Workflow,
  taskId: string,
): Specification.Task | undefined {
  try {
    const { taskEntry, taskName } = resolveTaskMutationTarget(workflow, taskId);
    return taskEntry[taskName];
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Exported editing operations
// ---------------------------------------------------------------------------

/**
 * Creates a copied workflow draft and updates the resolved task in place.
 *
 * @param workflow - Source workflow instance to copy and update.
 * @param taskId - Non-indexed editor task id that identifies the task to update.
 * @param task - Replacement task to write into the copied workflow.
 * @returns A copied workflow instance containing the updated task.
 * @throws Error when the provided task id cannot be resolved in the workflow.
 */
export function updateTask(
  workflow: Specification.Workflow,
  taskId: string,
  task: Specification.Task,
): Specification.Workflow {
  const workflowDraft = createWorkflowDraft(workflow);
  const { taskEntry, taskName } = resolveTaskMutationTarget(workflowDraft, taskId);

  taskEntry[taskName] = createTask(task);

  return workflowDraft;
}

/**
 * Creates a copied workflow draft and replaces the resolved named task entry.
 *
 * This helper is mainly useful when a task needs to be morphed into a different task type
 * or when the task name itself changes.
 *
 * If the replacement task changes the task name, same-scope explicit `then` references
 * are rewritten in the current task-list scope, including `switch` branch `then` targets.
 * References in other parent scopes are not searched.
 *
 * @param workflow - Source workflow instance to copy and update.
 * @param taskId - Non-indexed editor task id that identifies the task to replace.
 * @param newTask - Replacement named task entry to write into the copied workflow.
 *   This must be a single-entry object such as `{ reviewIssue: { call: "http" } }`.
 * @returns A copied workflow instance containing the replaced task and any updated same-scope references.
 * @throws Error when the provided task id cannot be resolved in the workflow.
 */
export function replaceTask(
  workflow: Specification.Workflow,
  taskId: string,
  newTask: TaskEntry,
): Specification.Workflow {
  const workflowDraft = createWorkflowDraft(workflow);
  const {
    container,
    taskEntry,
    taskName: oldTaskName,
  } = resolveTaskMutationTarget(workflowDraft, taskId);
  const newTaskName = getTaskName(newTask);

  // taskEntry is the live reference inside container — indexOf is O(n) but avoids a second findIndex scan.
  const targetIndex = container.indexOf(taskEntry);
  container.splice(targetIndex, 1, createTaskItem(newTask));

  if (newTaskName !== oldTaskName) {
    forEachTaskInList(container, (siblingTask) =>
      updateThenReferences(siblingTask, oldTaskName, newTaskName),
    );
  }

  return workflowDraft;
}

/**
 * Creates a copied workflow draft and deletes the resolved named task entry.
 *
 * ## Switch-case pruning
 *
 * After the task is removed, every sibling task in the same scope that contains a `switch`
 * block is scanned.  Any case whose `then` value equals the deleted task name is removed from
 * that switch array entirely (see {@link pruneSwitchCasesReferencingTask} for rationale).
 *
 * This pruning is intentionally scope-local: switch cases in nested sub-tasks are not
 * touched because they belong to a different task-name scope.
 *
 * @param workflow - Source workflow instance to copy and update.
 * @param taskId - Non-indexed editor task id that identifies the task to delete.
 * @returns A copied workflow instance without the deleted task and without any same-scope
 *   switch cases that referenced it.
 * @throws Error when the provided task id cannot be resolved in the workflow.
 */
export function deleteTask(
  workflow: Specification.Workflow,
  taskId: string,
): Specification.Workflow {
  const workflowDraft = createWorkflowDraft(workflow);
  const { container, taskEntry, taskName } = resolveTaskMutationTarget(workflowDraft, taskId);

  // taskEntry is the live reference inside container — indexOf avoids a second findIndex scan.
  const targetIndex = container.indexOf(taskEntry);
  container.splice(targetIndex, 1);

  // Remove any same-scope switch cases that pointed at the now-deleted task name.
  forEachTaskInList(container, (siblingTask) =>
    removeSwitchCasesReferencing(siblingTask, taskName),
  );

  return workflowDraft;
}

/**
 * Creates a copied workflow draft and inserts a new named task entry into the resolved task list.
 *
 * The task is inserted after the task identified by `afterTaskId` when provided, or appended
 * at the end of the list when omitted.
 *
 * @param workflow - Source workflow instance to copy and update.
 * @param newTask - New named task entry to insert.
 *   This must be a single-entry object such as `{ fetchData: { call: "http" } }`.
 * @param parentId - Non-indexed editor id pointing to the task list that should receive the task,
 *   such as `/do`, `/do/tryBlock/try`, or `/do/loopTask/do`.
 * @param afterTaskId - Optional non-indexed editor task id of the sibling task after which the
 *   new task should be inserted. When omitted the task is appended at the end of the list.
 *   Must be a direct child of `parentId` (i.e. its parent path must equal `parentId`).
 * @returns A copied workflow instance containing the newly added task.
 * @throws Error when `parentId` cannot be resolved to a valid task list in the workflow.
 * @throws Error when `afterTaskId` is provided but its parent path does not match `parentId`.
 * @throws Error when `afterTaskId` is provided but cannot be found in the resolved task list.
 */
export function addTask(
  workflow: Specification.Workflow,
  newTask: TaskEntry,
  parentId: string,
  afterTaskId?: string,
): Specification.Workflow {
  getTaskName(newTask); // validates single-entry contract before mutating
  const workflowDraft = createWorkflowDraft(workflow);
  const container = resolveParentTaskList(workflowDraft, parentId);

  let insertIndex: number;

  if (afterTaskId === undefined) {
    insertIndex = container.length;
  } else {
    const afterPathSegments = getPathSegments(afterTaskId);
    const afterTaskName = afterPathSegments[afterPathSegments.length - 1]!;
    const afterParentId = "/" + afterPathSegments.slice(0, -1).join("/");

    if (afterParentId !== parentId) {
      throw new Error(`afterTaskId "${afterTaskId}" does not belong to parent "${parentId}"`);
    }

    const afterIndex = container.findIndex((entry) => Object.hasOwn(entry, afterTaskName));

    if (afterIndex === -1) {
      throwTaskNotFound(afterTaskId);
    }

    insertIndex = afterIndex + 1;
  }

  container.splice(insertIndex, 0, createTaskItem(newTask));

  return workflowDraft;
}

// ---------------------------------------------------------------------------
// moveTask
// ---------------------------------------------------------------------------

/**
 * Where a moved task lands inside its destination task list: before the first entry
 * (`"start"`), after a given sibling task id (`{ after }`), or after the last entry
 * (`"end"`, the default).
 */
export type MoveTaskPosition = "start" | "end" | { after: string };

/**
 * A reference that a cross-scope move had to cut because it would dangle afterwards:
 *
 * - `switch-case-pruned` — a switch case whose `then` named the moved task (or the moved
 *   task's own case targeting a former sibling) was removed;
 * - `then-removed` — a task-level `then` targeting a former same-scope task was removed.
 */
export type MoveTaskWarning =
  | { kind: "switch-case-pruned"; ownerTaskName: string; caseName: string }
  | { kind: "then-removed"; ownerTaskName: string };

/** Result of {@link moveTask}: the new workflow plus the warnings for every cut reference. */
export type MoveTaskResult = {
  workflow: Specification.Workflow;
  warnings: MoveTaskWarning[];
};

/**
 * Why a move is refused before any mutation happens. `moveTask` turns these into throws and
 * {@link checkMoveTask} returns them as structured results, so the two can never drift apart.
 */
export type MoveTaskRefusalReason =
  | "task-not-found"
  | "parent-not-found"
  | "inside-moved-subtree"
  | "name-conflict";

/** Internal refusal payload: the machine-readable reason plus the message `moveTask` throws. */
type MoveTaskRefusal = {
  reason: MoveTaskRefusalReason;
  message: string;
};

/**
 * Runs every pre-mutation guard of a move against the source workflow, returning the first
 * refusal or `null` when the move is structurally legal. Resolution failures are converted
 * into typed refusals so {@link checkMoveTask} can report them without throwing.
 *
 * The resolution runs on the source instance on purpose: guards must never depend on draft
 * state, and both helpers used here only read.
 *
 * @param workflow - Source workflow the move would start from.
 * @param taskId - Non-indexed editor task id that identifies the task to move.
 * @param targetParentId - Non-indexed editor id of the destination task list.
 * @returns The first refusal encountered, or `null` when the move may proceed.
 */
function resolveMoveTaskRefusal(
  workflow: Specification.Workflow,
  taskId: string,
  targetParentId: string,
): MoveTaskRefusal | null {
  // A destination inside the moved task's own subtree would make the task its own
  // ancestor; any such parent id necessarily starts with the moved task's id.
  if (targetParentId === taskId || targetParentId.startsWith(`${taskId}/`)) {
    return {
      reason: "inside-moved-subtree",
      message: `Invalid move: "${taskId}" cannot be moved into its own subtree`,
    };
  }

  let taskEntry: TaskEntry;
  let taskName: string;
  try {
    ({ taskEntry, taskName } = resolveTaskMutationTarget(workflow, taskId));
  } catch {
    // resolveTaskMutationTarget has a single failure mode: the id resolves to nothing.
    return { reason: "task-not-found", message: `Task not found: ${taskId}` };
  }

  let destination: Specification.TaskList;
  try {
    destination = resolveParentTaskList(workflow, targetParentId);
  } catch {
    // resolveParentTaskList only throws through throwInvalidParent.
    return { reason: "parent-not-found", message: `Invalid parent: ${targetParentId}` };
  }

  // A name can exist at most once per list, so moving within the same list can never
  // conflict — the only entry holding the name is the one being moved. Any other holder
  // of the name in the destination is a true conflict.
  const hasNameConflict = destination.some(
    (entry) => entry !== taskEntry && Object.hasOwn(entry, taskName),
  );
  if (hasNameConflict) {
    return {
      reason: "name-conflict",
      message: `Name conflict: "${taskName}" already exists in "${targetParentId}"`,
    };
  }

  return null;
}

/**
 * Creates a copied workflow draft and moves the resolved named task entry into another
 * (or the same) task list.
 *
 * This powers structural drag-and-drop: a move within the same list reorders the default
 * sequential flow; a move into another list (a `do`, a `try`, a `catch.do`, a `for.do`,
 * a `fork/branches`…) relocates the task — with its whole subtree when it is a container.
 *
 * Composing `deleteTask` + `addTask` is explicitly rejected as the implementation for this:
 * the switch-case pruning `deleteTask` performs would silently destroy references that a
 * move keeps valid.
 *
 * ## Guards
 *
 * - the destination cannot lie inside the moved task's own subtree;
 * - task names are list-scoped identifiers: a move into a list that already holds the
 *   same name throws instead of silently shadowing it;
 * - `then` references and switch cases that the move leaves dangling are cut and reported
 *   as warnings (reserved flow directives — `continue`, `exit`, `end` — are never cut);
 *   same-scope moves never cut anything since names stay valid where they are.
 *
 * @param workflow - Source workflow instance to copy and update.
 * @param taskId - Non-indexed editor task id that identifies the task to move.
 * @param targetParentId - Non-indexed editor id of the task list that receives the task,
 *   such as `/do`, `/do/tryBlock/try` or `/do/parallelWork/fork/branches`.
 * @param position - Where the task lands in the destination list; `"end"` by default.
 * @returns The moved workflow along with a warning per cut reference. When the move is a
 *   same-scope no-op (the task lands back on its current index), the **source instance**
 *   is returned unchanged so callers can skip committing.
 * @throws Error when the task id or the parent id cannot be resolved.
 * @throws Error when the destination lies inside the moved task's own subtree.
 * @throws Error when the destination list already holds a task with the same name.
 */
export function moveTask(
  workflow: Specification.Workflow,
  taskId: string,
  targetParentId: string,
  position: MoveTaskPosition = "end",
): MoveTaskResult {
  const refusal = resolveMoveTaskRefusal(workflow, taskId, targetParentId);
  if (refusal !== null) {
    throw new Error(refusal.message);
  }

  const workflowDraft = createWorkflowDraft(workflow);
  const { container, taskEntry, taskName } = resolveTaskMutationTarget(workflowDraft, taskId);
  const destination = resolveParentTaskList(workflowDraft, targetParentId);

  const sameScope = destination === container;
  const sourceIndex = container.indexOf(taskEntry);
  const insertIndex = resolveMoveInsertIndex(
    position,
    destination,
    targetParentId,
    sameScope,
    sourceIndex,
    taskName,
  );

  // A same-scope move that lands the task back on its current index changes nothing:
  // return the source instance so callers can skip committing.
  if (sameScope && insertIndex === sourceIndex) {
    return { workflow, warnings: [] };
  }

  const warnings: MoveTaskWarning[] = [];
  if (!sameScope) {
    collectCrossScopeReferenceCuts(container, taskEntry, taskName, warnings);
  }

  container.splice(sourceIndex, 1);
  destination.splice(insertIndex, 0, taskEntry);

  return { workflow: workflowDraft, warnings };
}

/**
 * Outcome of {@link checkMoveTask}: either the move is structurally legal, or it is refused
 * for one of the guard reasons.
 */
export type MoveTaskCheck = { allowed: true } | { allowed: false; reason: MoveTaskRefusalReason };

/**
 * Non-throwing companion of {@link moveTask}: runs the exact same pre-mutation guards and
 * reports the outcome as a structured result.
 *
 * This powers drag-and-drop feedback: the diagram layer calls it during a drag to decide
 * whether the hovered destination takes the task (allowed) or shows a forbidden cursor,
 * without having to attempt the move and catch exceptions per pointer move.
 *
 * A `true` result is a precondition, not a promise that every `position` will be accepted:
 * `moveTask` can still throw for position-specific errors (an `after` anchor that does not
 * belong to the destination list, for instance).
 *
 * @param workflow - Workflow the move would start from; never mutated.
 * @param taskId - Non-indexed editor task id that identifies the task to move.
 * @param targetParentId - Non-indexed editor id of the destination task list.
 * @returns `{ allowed: true }` when the move may proceed, otherwise the refusal reason.
 */
export function checkMoveTask(
  workflow: Specification.Workflow,
  taskId: string,
  targetParentId: string,
): MoveTaskCheck {
  const refusal = resolveMoveTaskRefusal(workflow, taskId, targetParentId);
  return refusal === null ? { allowed: true } : { allowed: false, reason: refusal.reason };
}
