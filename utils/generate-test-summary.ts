#!/usr/bin/env node

/**
 * @file Generate GitHub Actions summary from Playwright JSON results.
 * Run with `node utils/generate-test-summary.ts` (Node 22.18+ strips the types natively).
 */

import { appendFileSync, readFileSync } from "node:fs";
import { relative } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { JSONReport, JSONReportSpec, JSONReportSuite, JSONReportTest } from "@playwright/test/reporter";

const resultsPath = "results.json";
const summaryFile = process.env.GITHUB_STEP_SUMMARY;

// `workers: 1`, so a worker that dies between tests takes the rest of its job with it:
// Playwright marks the first abandoned test `unexpected` at 0ms carrying this message,
// without ever starting it. Counting those as failures would make a real regression
// indistinguishable from the collateral.
const NOT_RUN_ERROR_MARKERS = ["worker process exited unexpectedly", "Test not found in the worker process"];

/**
 * Read from Playwright's own message, NOT from a zero duration — a test that fails in
 * under a millisecond is a failure, and excusing it as collateral is the one direction
 * of error that must not happen here.
 */
function isNeverRan(test: JSONReportTest): boolean {
  const errors = test.results?.at(-1)?.errors ?? [];
  return errors.some((error) => NOT_RUN_ERROR_MARKERS.some((marker) => error.message?.includes(marker)));
}

/**
 * Why a failed or flaky test went red, in one line: the first line of its first error and where it was
 * raised. A flaky test's reason comes from the attempt that failed, not the retry that passed.
 */
function calcFailureReason(test: JSONReportTest, spec: JSONReportSpec, filePath: string): string {
  const results = test.results ?? [];
  const failedResult = test.status === "flaky" ? results.find((result) => result.status !== "passed") : results.at(-1);
  const error = failedResult?.errors?.[0] ?? failedResult?.error;
  const firstErrorLine =
    stripVTControlCharacters(error?.message ?? "")
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean) ?? "no error message";
  const location = error?.location
    ? `${relative(process.cwd(), error.location.file)}:${error.location.line}`
    : `${filePath}:${spec.line}`;
  return `${firstErrorLine} (${location})`;
}

try {
  const data = JSON.parse(readFileSync(resultsPath, "utf8")) as JSONReport;

  const stats = {
    passed: 0,
    failed: 0,
    flaky: 0,
    skipped: 0,
    neverRan: 0,
    failedTests: [] as string[],
    flakyTests: [] as string[],
    skippedTests: [] as string[],
    neverRanTests: [] as string[],
  };

  const processSuite = (suite: JSONReportSuite): void => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const projectName = test.projectName || "chromium";
        const filePath = suite.file || "";
        const testName = `[${projectName}] › ${filePath} › ${spec.title || ""}`;

        if (test.status === "skipped") {
          stats.skipped++;
          stats.skippedTests.push(testName);
        } else if (test.status === "unexpected") {
          if (isNeverRan(test)) {
            stats.neverRan++;
            stats.neverRanTests.push(testName);
          } else {
            stats.failed++;
            stats.failedTests.push(`${testName} — ${calcFailureReason(test, spec, filePath)}`);
          }
        } else if (test.status === "flaky") {
          stats.flaky++;
          stats.flakyTests.push(`${testName} — ${calcFailureReason(test, spec, filePath)}`);
        } else if (test.status === "expected") {
          stats.passed++;
        }
      }
    }

    for (const subSuite of suite.suites ?? []) {
      processSuite(subSuite);
    }
  };

  for (const suite of data.suites ?? []) {
    processSuite(suite);
  }

  let summary = "# Playwright Test Results\n\n";
  summary += "## Summary\n";
  summary += `- ✅ Passed: ${stats.passed}\n`;
  summary += `- ❌ Failed: ${stats.failed}\n`;
  summary += `- ⚠️ Flaky: ${stats.flaky}\n`;
  summary += `- ⏭️ Skipped: ${stats.skipped}\n`;
  if (stats.neverRan > 0) {
    summary += `- 💥 Never ran (worker died): ${stats.neverRan}\n`;
  }
  summary += "\n";

  if (stats.neverRan > 0) {
    summary += "## 💥 Tests that never ran\n";
    summary += "The worker process died before these started, so this run says nothing about them. ";
    summary += "They are NOT failures of this change — see the shard log for the crash.\n";
    for (const test of stats.neverRanTests) {
      summary += `- ${test}\n`;
    }
    summary += "\n";
  }

  if (stats.failed > 0) {
    summary += "## ❌ Failed Tests\n";
    for (const test of stats.failedTests) {
      summary += `- ${test}\n`;
    }
    summary += "\n";
  }

  if (stats.flaky > 0) {
    summary += "## ⚠️ Flaky Tests\n";
    for (const test of stats.flakyTests) {
      summary += `- ${test}\n`;
    }
    summary += "\n";
  }

  if (stats.skipped > 0) {
    summary += "## ⏭️ Skipped Tests\n";
    for (const test of stats.skippedTests) {
      summary += `- ${test}\n`;
    }
    summary += "\n";
  }

  if (summaryFile) {
    appendFileSync(summaryFile, summary);
    console.log("✅ [generate-test-summary/main()] Summary written to GitHub Actions");
  } else {
    console.log(summary);
  }
} catch (error) {
  const message = (error as Error).message;
  if (summaryFile) {
    appendFileSync(summaryFile, `⚠️ Error parsing test results: ${message}\n`);
  } else {
    console.error(`❌ [generate-test-summary/main()] Error parsing test results: ${message}`);
  }
  process.exit(1);
}
