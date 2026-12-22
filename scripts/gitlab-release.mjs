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

import { readFile } from "node:fs/promises";

const apiUrl = process.env.CI_API_V4_URL;
const projectId = process.env.CI_PROJECT_ID;
const jobToken = process.env.CI_JOB_TOKEN;
const commitSha = process.env.CI_COMMIT_SHA;

if (!apiUrl || !projectId || !jobToken || !commitSha) {
  throw new Error(
    "CI_API_V4_URL, CI_PROJECT_ID, CI_JOB_TOKEN and CI_COMMIT_SHA must be set to create a GitLab release.",
  );
}

const packageJsonUrl = new URL(
  "../packages/open-workflow-diagram-editor/package.json",
  import.meta.url,
);
const packageJson = JSON.parse(await readFile(packageJsonUrl, "utf8"));
const version = packageJson.version;
const tagName = `v${version}`;
const releasesUrl = `${apiUrl}/projects/${encodeURIComponent(projectId)}/releases`;
const headers = { "JOB-TOKEN": jobToken };

const existingReleaseUrl = `${releasesUrl}/${encodeURIComponent(tagName)}`;
const existingRelease = await fetch(existingReleaseUrl, { headers });

if (existingRelease.ok) {
  console.log(`GitLab release ${tagName} already exists; skipping.`);
  process.exit(0);
}

if (existingRelease.status !== 404) {
  const body = await existingRelease.text();
  throw new Error(
    `Failed to check for existing GitLab release ${tagName}: HTTP ${existingRelease.status} ${body}`,
  );
}

const description = [
  `Release ${tagName}.`,
  "",
  `Commit: ${commitSha}`,
  `Pipeline: ${process.env.CI_PIPELINE_URL ?? "n/a"}`,
].join("\n");

const response = await fetch(releasesUrl, {
  method: "POST",
  headers: {
    ...headers,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    name: tagName,
    tag_name: tagName,
    ref: commitSha,
    description,
  }),
});

if (!response.ok) {
  const body = await response.text();
  throw new Error(`Failed to create GitLab release ${tagName}: HTTP ${response.status} ${body}`);
}

console.log(`Created GitLab release ${tagName}.`);
