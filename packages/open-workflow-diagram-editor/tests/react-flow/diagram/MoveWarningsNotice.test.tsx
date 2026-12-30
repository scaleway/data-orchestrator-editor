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

import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { MoveTaskWarning } from "../../../src/core";
import { MoveWarningsNotice } from "../../../src/react-flow/diagram/MoveWarningsNotice";
import { renderWithProviders } from "../../test-utils/render-helpers";

describe("MoveWarningsNotice", () => {
  it("says nothing while no move has cut any reference", () => {
    renderWithProviders(<MoveWarningsNotice warnings={[]} onDismiss={() => undefined} />);

    expect(screen.queryByTestId("move-warnings")).not.toBeInTheDocument();
  });

  it("lists each cut reference with its owner and case names", () => {
    const warnings: MoveTaskWarning[] = [
      { kind: "switch-case-pruned", ownerTaskName: "triage", caseName: "notifyTeam" },
      { kind: "then-removed", ownerTaskName: "waitForQA" },
    ];
    renderWithProviders(<MoveWarningsNotice warnings={warnings} onDismiss={() => undefined} />);

    const notice = screen.getByTestId("move-warnings");
    expect(notice).toBeInTheDocument();
    // Screen readers announce the cut references as they appear.
    expect(screen.getByRole("status")).toBeInTheDocument();

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]!.textContent).toBe(
      "Switch case notifyTeam of the task triage was removed — it pointed at the moved task.",
    );
    expect(items[1]!.textContent).toBe(
      "The then of the task waitForQA was removed — it pointed at the moved task.",
    );
  });

  it("dismisses on click", () => {
    const onDismiss = vi.fn();
    renderWithProviders(
      <MoveWarningsNotice
        warnings={[{ kind: "then-removed", ownerTaskName: "waitForQA" }]}
        onDismiss={onDismiss}
      />,
    );

    fireEvent.click(screen.getByTestId("move-warnings-dismiss"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
