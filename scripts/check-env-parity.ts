#!/usr/bin/env tsx
/**
 * check-env-parity.ts
 *
 * Nightly environment parity check between staging and production.
 *
 * Compares the *keys* (not values) of environment variables configured in the
 * staging and production environments via the platform API. When drift is
 * detected (a key present in one environment but not the other), a GitHub
 * issue is opened automatically using the `gh` CLI. The script is idempotent:
 * it searches existing open issues for a stable drift signature before
 * creating a new one, so repeated runs do not produce duplicate issues.
 *
 * Usage:
 *   tsx scripts/check-env-parity.ts [--dry-run]
 *
 * Flags:
 *   --dry-run   Print the drift report and the issue that *would* be created,
 *               but do not call `gh issue create`.
 *
 * Required environment variables:
 *   PLATFORM_API_TOKEN   Bearer token for the platform API (read access to
 *                        environment variables for staging and production).
 *   PLATFORM_API_URL     Base URL of the platform API.
 *                        Defaults to https://api.example.com
 *   STAGING_ENV_ID       Platform environment identifier for staging.
 *                        Defaults to "staging".
 *   PRODUCTION_ENV_ID    Platform environment identifier for production.
 *                        Defaults to "production".
 *   GH_TOKEN             GitHub token used by the `gh` CLI (required unless
 *                        --dry-run is passed). Must have `issues: write`.
 *
 * Exit codes:
 *   0  Parity holds, or drift was detected and reported (issue created or an
 *      existing open issue was found).
 *   1  Unexpected error (API failure, missing configuration, gh failure).
 */

import { execFileSync } from "node:child_process";

const DRIFT_SIGNATURE = "env-parity-drift";
const ISSUE_LABEL = "devops";
const ISSUE_TITLE_PREFIX = "[env-parity] Environment variable drift detected";

interface EnvVarKeyResponse {
  keys?: string[];
  variables?: Array<{ key?: string; name?: string }>;
  data?: unknown;
}

interface DriftReport {
  onlyInStaging: string[];
  onlyInProduction: string[];
}

function parseArgs(argv: string[]): { dryRun: boolean } {
  return { dryRun: argv.includes("--dry-run") };
}

function requireEnv(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function extractKeys(payload: EnvVarKeyResponse): string[] {
  if (Array.isArray(payload.keys)) {
    return payload.keys.filter((k): k is string => typeof k === "string");
  }
  if (Array.isArray(payload.variables)) {
    return payload.variables
      .map((v) => v.key ?? v.name)
      .filter((k): k is string => typeof k === "string");
  }
  if (Array.isArray(payload.data)) {
    return (payload.data as Array<{ key?: string; name?: string }>)
      .map((v) => v.key ?? v.name)
      .filter((k): k is string => typeof k === "string");
  }
  return [];
}

async function fetchEnvKeys(
  apiUrl: string,
  token: string,
  envId: string,
): Promise<string[]> {
  const url = `${apiUrl.replace(/\/$/, "")}/environments/${encodeURIComponent(
    envId,
  )}/variables`;

  const response = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `Failed to fetch env vars for "${envId}" (${response.status}): ${body}`,
    );
  }

  const payload = (await response.json()) as EnvVarKeyResponse;
  return extractKeys(payload);
}

function computeDrift(
  stagingKeys: string[],
  productionKeys: string[],
): DriftReport {
  const stagingSet = new Set(stagingKeys);
  const productionSet = new Set(productionKeys);

  const onlyInStaging = [...stagingSet]
    .filter((k) => !productionSet.has(k))
    .sort();
  const onlyInProduction = [...productionSet]
    .filter((k) => !stagingSet.has(k))
    .sort();

  return { onlyInStaging, onlyInProduction };
}

function hasDrift(report: DriftReport): boolean {
  return report.onlyInStaging.length > 0 || report.onlyInProduction.length > 0;
}

function buildIssueBody(report: DriftReport): string {
  const lines: string[] = [];
  lines.push(
    "The nightly environment parity check detected drift between the **staging** and **production** environment variable key sets.",
  );
  lines.push("");
  lines.push(`<!-- ${DRIFT_SIGNATURE} -->`);
  lines.push("");

  if (report.onlyInStaging.length > 0) {
    lines.push("### Keys present in staging but missing in production");
    lines.push("");
    for (const key of report.onlyInStaging) {
      lines.push(`- \`${key}\``);
    }
    lines.push("");
  }

  if (report.onlyInProduction.length > 0) {
    lines.push("### Keys present in production but missing in staging");
    lines.push("");
    for (const key of report.onlyInProduction) {
      lines.push(`- \`${key}\``);
    }
    lines.push("");
  }

  lines.push("---");
  lines.push(
    "This issue was opened automatically by `scripts/check-env-parity.ts`. Once parity is restored, this issue can be closed; the nightly job will not reopen it while it remains open.",
  );

  return lines.join("\n");
}

function findExistingIssue(): string | null {
  try {
    const output = execFileSync(
      "gh",
      [
        "issue",
        "list",
        "--state",
        "open",
        "--search",
        `${DRIFT_SIGNATURE} in:body`,
        "--json",
        "number,body",
        "--limit",
        "50",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );

    const issues = JSON.parse(output) as Array<{
      number: number;
      body?: string;
    }>;

    const match = issues.find((issue) =>
      (issue.body ?? "").includes(DRIFT_SIGNATURE),
    );

    return match ? String(match.number) : null;
  } catch (error) {
    throw new Error(
      `Failed to search existing GitHub issues: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

function createIssue(title: string, body: string): string {
  try {
    const output = execFileSync(
      "gh",
      [
        "issue",
        "create",
        "--title",
        title,
        "--body",
        body,
        "--label",
        ISSUE_LABEL,
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return output.trim();
  } catch (error) {
    throw new Error(
      `Failed to create GitHub issue: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

async function main(): Promise<void> {
  const { dryRun } = parseArgs(process.argv.slice(2));

  const apiUrl = requireEnv("PLATFORM_API_URL", "https://api.example.com");
  const apiToken = requireEnv("PLATFORM_API_TOKEN");
  const stagingEnvId = requireEnv("STAGING_ENV_ID", "staging");
  const productionEnvId = requireEnv("PRODUCTION_ENV_ID", "production");

  if (!dryRun) {
    requireEnv("GH_TOKEN");
  }

  const [stagingKeys, productionKeys] = await Promise.all([
    fetchEnvKeys(apiUrl, apiToken, stagingEnvId),
    fetchEnvKeys(apiUrl, apiToken, productionEnvId),
  ]);

  const report = computeDrift(stagingKeys, productionKeys);

  if (!hasDrift(report)) {
    console.log(
      `Environment parity OK: ${stagingKeys.length} keys in staging, ${productionKeys.length} keys in production.`,
    );
    return;
  }

  console.log("Environment variable drift detected:");
  if (report.onlyInStaging.length > 0) {
    console.log(
      `  Only in staging (${report.onlyInStaging.length}): ${report.onlyInStaging.join(", ")}`,
    );
  }
  if (report.onlyInProduction.length > 0) {
    console.log(
      `  Only in production (${report.onlyInProduction.length}): ${report.onlyInProduction.join(", ")}`,
    );
  }

  const title = `${ISSUE_TITLE_PREFIX} (${report.onlyInStaging.length} staging-only, ${report.onlyInProduction.length} production-only)`;
  const body = buildIssueBody(report);

  if (dryRun) {
    console.log("\n[dry-run] Would create GitHub issue:");
    console.log(`Title: ${title}`);
    console.log("Body:\n");
    console.log(body);
    return;
  }

  const existing = findExistingIssue();
  if (existing) {
    console.log(
      `Existing open drift issue #${existing} found; skipping creation to avoid duplicates.`,
    );
    return;
  }

  const issueUrl = createIssue(title, body);
  console.log(`Created GitHub issue: ${issueUrl}`);
}

main().catch((error) => {
  console.error(
    `check-env-parity failed: ${
      error instanceof Error ? error.message : String(error)
    }`,
  );
  process.exit(1);
});