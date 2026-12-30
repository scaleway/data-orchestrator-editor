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
import { Classes, type Specification } from "@scaleway/data-orchestrator-sdk-typescript";
import { checkMoveTask, moveTask } from "../../src/core/workflowEditing";
import { enumerateMoveDestinations, type MoveDestination } from "../../src/core/moveDestinations";
import { buildFlatGraph } from "../../src/core/workflowSdk";
import {
  MANAGING_GITHUB_ISSUES_WORKFLOW,
  NESTED_CONTAINERS_WORKFLOW,
  NESTED_TASK_LISTS_WORKFLOW,
} from "../fixtures/workflows";

function makeWorkflow(data: object): Specification.Workflow {
  return new Classes.Workflow(data) as Specification.Workflow;
}

const destinationKey = (destination: MoveDestination): string =>
  `${destination.parentId} [${destination.kind}] ${destination.containerNodeId ?? "<root>"}`;

// ---------------------------------------------------------------------------
// enumerateMoveDestinations
// ---------------------------------------------------------------------------

describe("enumerateMoveDestinations", () => {
  it("enumerates every kind of container of a nested workflow, root first", () => {
    const destinations = enumerateMoveDestinations(makeWorkflow(NESTED_CONTAINERS_WORKFLOW));

    expect(destinations.map(destinationKey)).toEqual([
      "/do [root] <root>",
      "/do/forkTask/fork/branches [fork-branches] /do/forkTask",
      "/do/forTask/do [for] /do/forTask",
      "/do/tryTask/try [try] /do/tryTask/try",
      "/do/tryTask/catch/do [catch] /do/tryTask/catch/do",
      "/do/doTask/do [do] /do/doTask",
    ]);
  });

  it("carries the owning task name as label, null for the root", () => {
    const destinations = enumerateMoveDestinations(makeWorkflow(NESTED_CONTAINERS_WORKFLOW));

    expect(destinations.map((destination) => destination.label)).toEqual([
      null,
      "forkTask",
      "forTask",
      "tryTask (try)",
      "tryTask (catch)",
      "doTask",
    ]);
  });

  it("enumerates listen foreach and AsyncAPI subscription foreach lists, never their leaf peers", () => {
    const destinations = enumerateMoveDestinations(makeWorkflow(NESTED_TASK_LISTS_WORKFLOW));

    expect(destinations.map(destinationKey)).toEqual([
      "/do [root] <root>",
      "/do/onReading/foreach/do [listen-foreach] /do/onReading",
      "/do/onMessage/with/subscription/foreach/do [call-subscription-foreach] /do/onMessage",
    ]);
  });

  it("enumerates the nested do lists of a deep workflow in document order", () => {
    const destinations = enumerateMoveDestinations(makeWorkflow(MANAGING_GITHUB_ISSUES_WORKFLOW));

    expect(destinations.map(destinationKey)).toEqual([
      "/do [root] <root>",
      "/do/awaitForDevWork/do [do] /do/awaitForDevWork",
      "/do/awaitDetailsFromQA/do [do] /do/awaitDetailsFromQA",
      "/do/reviewIssue/do [do] /do/reviewIssue",
      "/do/evaluateReview/do [do] /do/evaluateReview",
      "/do/evaluateReview/do/closeIssue/do [do] /do/evaluateReview/do/closeIssue",
    ]);
  });

  it("enumerates an empty do list and a branchless fork (drop targets for a first child)", () => {
    const destinations = enumerateMoveDestinations(
      makeWorkflow({
        document: { dsl: "1.0.3", name: "empty", version: "1.0.0", namespace: "default" },
        do: [
          { emptyDo: { do: [] } },
          { bareFork: { fork: { branches: [] } } },
          { leaf: { set: { done: true } } },
        ],
      }),
    );

    expect(destinations.map(destinationKey)).toEqual([
      "/do [root] <root>",
      "/do/emptyDo/do [do] /do/emptyDo",
      "/do/bareFork/fork/branches [fork-branches] /do/bareFork",
    ]);
  });

  it("never enumerates a catch without a do: it renders as a leaf, not a container", () => {
    const destinations = enumerateMoveDestinations(
      makeWorkflow({
        document: { dsl: "1.0.3", name: "no-catch", version: "1.0.0", namespace: "default" },
        do: [
          {
            tryTask: {
              try: [{ risky: { set: { ok: true } } }],
              catch: { as: "error" },
            },
          },
        ],
      }),
    );

    expect(destinations.map(destinationKey)).toEqual([
      "/do [root] <root>",
      "/do/tryTask/try [try] /do/tryTask/try",
    ]);
  });
});

// ---------------------------------------------------------------------------
// enumerateMoveDestinations × moveTask / checkMoveTask integration
// ---------------------------------------------------------------------------

describe("move destinations integrate with moveTask", () => {
  const fixtures: Array<[string, object]> = [
    ["github issues", MANAGING_GITHUB_ISSUES_WORKFLOW],
    ["nested containers", NESTED_CONTAINERS_WORKFLOW],
    ["nested task lists", NESTED_TASK_LISTS_WORKFLOW],
  ];

  /** Every flat-graph node id that a drag could start from: all task-bearing nodes. */
  const taskNodeIds = (workflow: Specification.Workflow): string[] =>
    buildFlatGraph(workflow)
      .nodes.filter((node) => node.taskReference !== undefined)
      .map((node) => node.id);

  it.each(fixtures)("exposes only destinations moveTask accepts (%s)", (_name, fixture) => {
    const workflow = makeWorkflow(fixture);
    const destinations = enumerateMoveDestinations(workflow);

    // Every destination parentId must resolve: moving any root task into it gets past
    // the parent resolution (other guards, like name conflicts, may still refuse).
    for (const destination of destinations) {
      const check = checkMoveTask(workflow, "/do/definitely-missing", destination.parentId);
      expect(check).toEqual({ allowed: false, reason: "task-not-found" });
    }
  });

  it.each(fixtures)(
    "agrees with moveTask for every task × destination combination and leaves a buildable graph (%s)",
    (_name, fixture) => {
      const workflow = makeWorkflow(fixture);
      const destinations = enumerateMoveDestinations(workflow);

      for (const taskId of taskNodeIds(workflow)) {
        for (const destination of destinations) {
          const check = checkMoveTask(workflow, taskId, destination.parentId);

          if (!check.allowed) {
            // A refused move must throw the matching guard error.
            expect(() => moveTask(workflow, taskId, destination.parentId)).toThrow();
            continue;
          }

          // An allowed move must succeed and produce a workflow the graph builder can
          // still walk — a dangling `then` or switch-case target makes it throw.
          const result = moveTask(workflow, taskId, destination.parentId);
          expect(() => buildFlatGraph(result.workflow)).not.toThrow();
        }
      }
    },
  );

  it("reports name conflicts as refusals instead of throwing", () => {
    const workflow = makeWorkflow(MANAGING_GITHUB_ISSUES_WORKFLOW);

    // 'initialize' exists both at the root and inside closeIssue.do.
    expect(
      checkMoveTask(workflow, "/do/initialize", "/do/evaluateReview/do/closeIssue/do"),
    ).toEqual({ allowed: false, reason: "name-conflict" });

    // Subtree destinations are refused with their own reason.
    expect(checkMoveTask(workflow, "/do/evaluateReview", "/do/evaluateReview/do")).toEqual({
      allowed: false,
      reason: "inside-moved-subtree",
    });

    // Unknown ids and parents each get their own reason.
    expect(checkMoveTask(workflow, "/do/missing", "/do")).toEqual({
      allowed: false,
      reason: "task-not-found",
    });
    expect(checkMoveTask(workflow, "/do/initialize", "/do/missing/do")).toEqual({
      allowed: false,
      reason: "parent-not-found",
    });

    // A legal move is allowed.
    expect(checkMoveTask(workflow, "/do/reviewIssue", "/do/awaitForDevWork/do")).toEqual({
      allowed: true,
    });
  });

  it("never mutates the workflow it checks", () => {
    const workflow = makeWorkflow(MANAGING_GITHUB_ISSUES_WORKFLOW);
    const before = JSON.stringify(workflow);

    checkMoveTask(workflow, "/do/initialize", "/do/evaluateReview/do/closeIssue/do");
    checkMoveTask(workflow, "/do/reviewIssue", "/do/awaitForDevWork/do");
    checkMoveTask(workflow, "/do/missing", "/do");

    expect(JSON.stringify(workflow)).toBe(before);
  });
});
