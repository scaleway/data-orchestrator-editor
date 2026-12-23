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

   > [!WARNING]
   > Push **only** the release tag (`git push origin v0.1.0`). Do not use `git push --tags`:
   > GitHub does not emit push events when more than three tags are pushed at once, so the
   > release workflow would not be triggered at all. If several tags need to be pushed,
   > push them one by one.

2. The `GitHub release` workflow (`.github/workflows/release.yml`):
   - Verifies that the tag matches the root `package.json` version (`pnpm release:preflight`)
   - Runs `pnpm dependencies:check`
   - Builds and tests the workspace (`build:prod`, including Playwright e2e tests)
   - Packs the diagram editor into a self-contained npm tarball (`pnpm release:pack`, see `scripts/pack-release-tarball.mjs`) published as `@scaleway/data-orchestrator-editor@<version>`, and generates `SHA256SUMS`
   - Creates the GitHub release with auto-generated notes (or uploads the assets to it if the release already exists) and attaches the tarball and checksums as release assets.

   Consumers depend on the release asset URL directly and import the package under its Scaleway name:

   ```json
   "@scaleway/data-orchestrator-editor": "https://github.com/scaleway/data-orchestrator-editor/releases/download/v<version>/scaleway-data-orchestrator-editor-<version>.tgz"
   ```

   ```ts
   import { DiagramEditor } from "@scaleway/data-orchestrator-editor";
   import "@scaleway/data-orchestrator-editor/styles.css";
   ```

3. Review the release notes on the [releases page](https://github.com/scaleway/data-orchestrator-editor/releases) and adjust them if needed.

## 3. Retrying a failed release

Fix the issue and re-run the workflow from the Actions tab (`workflow_dispatch`) with the same tag. If the release already exists, the workflow re-uploads the tarball and checksums to it (`gh release upload --clobber`); otherwise it creates the release and requires the tag to already exist (`--verify-tag`).

---

# Continuous Integration

- `Node CI` ([node-ci.yml](https://github.com/scaleway/data-orchestrator-editor/actions/workflows/node-ci.yml)):
  runs on pushes to `main` and `develop/**` branches and on pull requests targeting `main`.
  It checks dependency consistency (`syncpack`) then builds and tests the whole workspace
  (`lint`, `typecheck`, unit and Playwright e2e tests). Playwright reports are uploaded as
  artifacts when a run fails.
