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

import { AlertTriangle, X } from "lucide-react";
import { useI18n } from "@openworkflowspec/i18n";
import type { MoveTaskWarning } from "../../core";

type MoveWarningsNoticeProps = {
  /** Warnings of the most recent committed move (references the move had to cut). */
  warnings: MoveTaskWarning[];
  onDismiss: () => void;
};

/**
 * Reports the references a committed structural move had to cut — a cross-scope move
 * severs every reference that would dangle afterwards (a switch case or a task-level
 * `then` targeting the moved task), and each cut is listed here with its owners.
 *
 * The live region stays mounted so screen readers announce the warnings when they
 * appear, and it says nothing while no move has cut anything.
 */
export const MoveWarningsNotice = ({ warnings, onDismiss }: MoveWarningsNoticeProps) => {
  const { t } = useI18n();
  return (
    <div role="status" className="dec-move-warnings-region">
      {warnings.length > 0 ? (
        <div className="dec-move-warnings" data-testid="move-warnings">
          <AlertTriangle className="dec-move-warnings__icon" aria-hidden="true" />
          <div className="dec-move-warnings__body">
            <p className="dec-move-warnings__title">{t("drag.warnings.title")}</p>
            <ul className="dec-move-warnings__list">
              {warnings.map((warning, index) => (
                <li key={index} className="dec-move-warnings__item">
                  {warning.kind === "switch-case-pruned" ? (
                    <>
                      {t("drag.warnings.switchCase")} <code>{warning.caseName}</code>{" "}
                      {t("drag.warnings.ofTask")} <code>{warning.ownerTaskName}</code>{" "}
                      {t("drag.warnings.removed")}
                    </>
                  ) : (
                    <>
                      {t("drag.warnings.thenOf")} <code>{warning.ownerTaskName}</code>{" "}
                      {t("drag.warnings.removed")}
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
          <button
            type="button"
            className="dec-move-warnings__dismiss"
            onClick={onDismiss}
            aria-label={t("drag.warnings.dismiss")}
            data-testid="move-warnings-dismiss"
          >
            <X className="dec-move-warnings__dismiss-icon" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
};
