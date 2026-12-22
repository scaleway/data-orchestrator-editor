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

/**
 * Performs release-only checks before the release workflow builds artifacts.
 *
 * Releases are GitHub Releases only (no npm registry publish). This script
 * treats the root `package.json` as the source of truth for the package
 * version and requires the release tag to match `v<version>`.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const packageJsonPath = path.resolve(repoRoot, 'package.json');

/**
 * Accepts the release tag from either an explicit CLI argument or the CI
 * environment so the script works both locally and inside GitHub Actions.
 */
const readReleaseTag = () => {
  const cliTag = process.argv
    .slice(2)
    .find((arg) => arg.startsWith('--tag='))
    ?.slice('--tag='.length);

  return cliTag ?? process.env.RELEASE_TAG ?? process.env.GITHUB_REF_NAME ?? '';
};

const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
const packageName = packageJson.name;
const packageVersion = packageJson.version;
const releaseTag = readReleaseTag();
const expectedTag = `v${packageVersion}`;

if (!/^@scaleway\/[a-z0-9-]+$/.test(packageName)) {
  console.error(`Unexpected package name '${packageName}'. Expected a name in the @scaleway scope.`);
  process.exit(1);
}

if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(packageVersion)) {
  console.error(`Invalid package version '${packageVersion}'. Expected a semver version.`);
  process.exit(1);
}

if (!releaseTag) {
  console.error('Missing release tag. Provide --tag=<tag> or set RELEASE_TAG/GITHUB_REF_NAME.');
  process.exit(1);
}

if (releaseTag !== expectedTag) {
  console.error(`Release tag '${releaseTag}' does not match expected tag '${expectedTag}'.`);
  process.exit(1);
}

console.log(`Release preflight passed for ${packageName}@${packageVersion} using tag '${releaseTag}'.`);
