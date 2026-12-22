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

# Release Process

Releases are GitHub Releases only. Nothing is published to the public npm registry: the release workflow builds and tests the workspace, then creates a GitHub release for the tag.

## 1. Preparing a release

1. Verify the workspace is clean and set the target version in the root `package.json`.
   The root `package.json` version is the single source of truth for release tags.
2. Run the checks locally:

   ```bash
   pnpm install --frozen-lockfile
   pnpm dependencies:check
   pnpm --workspace-concurrency=1 build:prod
   ```

3. Commit and merge the version bump (signed commit, `chore: SAA-XXX ...`).

## 2. Creating the release

1. Create and push the tag using the exact format `v<package.json version>`:

   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```

2. The `GitHub release` workflow (`.github/workflows/release.yml`):
   - Verifies that the tag matches the root `package.json` version (`pnpm release:preflight`)
   - Runs `pnpm dependencies:check`
   - Builds and tests the workspace (`build:prod`, including Playwright e2e tests)
   - Creates the GitHub release with auto-generated notes

3. Review the release notes on the [releases page](https://github.com/scaleway/data-orchestrator-editor/releases) and adjust them if needed.

## 3. Retrying a failed release

Delete the draft/failed GitHub release if one was created, fix the issue, and re-run the workflow from the Actions tab (`workflow_dispatch`) with the same tag.

The workflow refuses to overwrite an existing release and requires the tag to already exist (`--verify-tag`).

---

# Continuous Integration

- `Node CI` ([node-ci.yml](https://github.com/scaleway/data-orchestrator-editor/actions/workflows/node-ci.yml)):
  runs on pushes to `main` and `develop/**` branches and on pull requests targeting `main`.
  It checks dependency consistency (`syncpack`) then builds and tests the whole workspace
  (`lint`, `typecheck`, unit and Playwright e2e tests). Playwright reports are uploaded as
  artifacts when a run fails.
- `CI :: CodeQL` ([ci_codeql.yml](https://github.com/scaleway/data-orchestrator-editor/actions/workflows/ci_codeql.yml)):
  weekly and per-push security analysis.
- `CI :: License headers` ([ci_check_license_headers.yaml](https://github.com/scaleway/data-orchestrator-editor/actions/workflows/ci_check_license_headers.yaml)):
  Apache RAT check on license headers.
