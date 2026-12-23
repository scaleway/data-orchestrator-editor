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
 * Packs the diagram editor into an npm-installable tarball attached to the
 * GitHub release, so consumers can depend on it with:
 *
 *   https://github.com/scaleway/data-orchestrator-editor/releases/download/v<version>/scaleway-data-orchestrator-editor-<version>.tgz
 *
 * The source package lives in a pnpm workspace (`packages/open-workflow-diagram-editor`
 * as `@openworkflowspec/diagram-editor`) with `workspace:*` / `catalog:`
 * dependencies that npm cannot resolve. Everything except `react`,
 * `react-dom` and `use-sync-external-store` is bundled into `dist/index.js`
 * (see the Vite build externals), so the published manifest only declares
 * `use-sync-external-store` as a runtime dependency.
 *
 * The published manifest takes its identity (name, version and repository
 * metadata) from the root `package.json`: the release artifact is published as
 * `@scaleway/data-orchestrator-editor@<root version>`, matching the release tag
 * enforced by `release:preflight`.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const packageDir = path.resolve(repoRoot, 'packages/open-workflow-diagram-editor');
const outputDir = path.resolve(repoRoot, 'release');

/** Runtime dependencies kept external by the Vite build (must stay in sync). */
const EXTERNAL_RUNTIME_DEPENDENCIES = ['use-sync-external-store'];

const readCatalogVersion = (dependencyName) => {
  const workspaceConfig = readFileSync(path.resolve(repoRoot, 'pnpm-workspace.yaml'), 'utf8');
  const escaped = dependencyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = workspaceConfig.match(new RegExp(`^\\s*["']?${escaped}["']?:\\s*(\\S+)\\s*$`, 'm'));
  if (!match) {
    throw new Error(`Missing "${dependencyName}" in the pnpm-workspace.yaml catalog.`);
  }
  return match[1];
};

const rootManifest = JSON.parse(readFileSync(path.resolve(repoRoot, 'package.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'));

if (!existsSync(path.join(packageDir, 'dist', 'index.js'))) {
  console.error('Missing packages/open-workflow-diagram-editor/dist: run the build before packing.');
  process.exit(1);
}

const dependencies = Object.fromEntries(
  EXTERNAL_RUNTIME_DEPENDENCIES.map((name) => [name, readCatalogVersion(name)]),
);

const publishedManifest = {
  name: rootManifest.name,
  version: rootManifest.version,
  description: rootManifest.description,
  keywords: manifest.keywords,
  homepage: rootManifest.homepage,
  bugs: rootManifest.bugs,
  license: manifest.license,
  repository: rootManifest.repository,
  files: manifest.files,
  type: manifest.type,
  exports: manifest.exports,
  dependencies,
  peerDependencies: manifest.peerDependencies,
};

const tarballName = `${publishedManifest.name.replace(/^@/, '').replace('/', '-')}-${publishedManifest.version}.tgz`;
const tarballPath = path.join(outputDir, tarballName);

const stagingDir = mkdtempSync(path.join(tmpdir(), 'wofl-editor-pack-'));
try {
  const stagedPackageDir = path.join(stagingDir, 'package');
  mkdirSync(stagedPackageDir, { recursive: true });
  for (const file of manifest.files) {
    cpSync(path.join(packageDir, file), path.join(stagedPackageDir, file), { recursive: true });
  }
  writeFileSync(
    path.join(stagedPackageDir, 'package.json'),
    `${JSON.stringify(publishedManifest, null, 2)}\n`,
  );

  rmSync(outputDir, { recursive: true, force: true });
  mkdirSync(outputDir, { recursive: true });
  execFileSync('tar', ['-czf', tarballPath, '-C', stagingDir, 'package'], { stdio: 'inherit' });
} finally {
  rmSync(stagingDir, { recursive: true, force: true });
}

console.log(`Packed ${publishedManifest.name}@${publishedManifest.version} to ${path.relative(repoRoot, tarballPath)}`);
