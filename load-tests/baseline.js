import fs from "node:fs";
import path from "node:path";
import { writeCsvReport } from "../selenium-tests/csv-report.js";

const target = process.env.CHIPER_LOAD_TEST_URL;
const virtualUsers = 100;
const durationMs = 60_000;
const requestIntervalMs = 1_000;
const requestTimeoutMs = 10_000;
const reportDirectory = path.resolve("reports");

if (!target) {
  throw new Error("Set CHIPER_LOAD_TEST_URL to an authorized test environment.");
}

const targetUrl = new URL(target);
if (!new Set(["http:", "https:"]).has(targetUrl.protocol)) {
  throw new Error("CHIPER_LOAD_TEST_URL must use HTTP or HTTPS.");
}

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const latencies = [];
let successfulResponses = 0;
let clientErrors = 0;
let serverErrors = 0;
let networkErrors = 0;

async function virtualUser(deadline) {
  while (Date.now() < deadline) {
    const startedAt = performance.now();

    try {
      const response = await fetch(targetUrl, {
        method: "GET",
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(requestTimeoutMs)
      });
      latencies.push(performance.now() - startedAt);

      if (response.status >= 500) {
        serverErrors += 1;
      } else if (response.status >= 400) {
        clientErrors += 1;
      } else {
        successfulResponses += 1;
      }

      await response.body?.cancel();
    } catch {
      latencies.push(performance.now() - startedAt);
      networkErrors += 1;
    }

    await sleep(requestIntervalMs);
  }
}

async function main() {
  const startedAt = Date.now();
  const deadline = startedAt + durationMs;

  console.log(`Starting ${virtualUsers} virtual users for ${durationMs / 1000} seconds.`);
  await Promise.all(Array.from({ length: virtualUsers }, () => virtualUser(deadline)));

  const sortedLatencies = latencies.toSorted((left, right) => left - right);
  const percentile = fraction => sortedLatencies.length
    ? sortedLatencies[Math.ceil(sortedLatencies.length * fraction) - 1]
    : 0;
  const total = successfulResponses + clientErrors + serverErrors + networkErrors;
  const failureRate = total ? (serverErrors + networkErrors) / total : 1;
  const p95 = percentile(0.95);
  const passed = p95 <= 2000 && failureRate <= 0.01;
  const actual = [
    `Requests: ${total}`,
    `Successful/redirect: ${successfulResponses}`,
    `Client errors: ${clientErrors}`,
    `Server errors: ${serverErrors}`,
    `Network errors: ${networkErrors}`,
    `Average latency (ms): ${latencies.length ? (latencies.reduce((sum, value) => sum + value, 0) / latencies.length).toFixed(2) : 0}`,
    `p95 latency (ms): ${p95.toFixed(2)}`
  ].join("; ");

  fs.mkdirSync(reportDirectory, { recursive: true });
  await writeCsvReport(path.join(reportDirectory, "Load-Baseline-Report.csv"), [{
    "Test ID": "LOAD-BASELINE-001",
    Category: "Baseline load",
    "Test Scenario": `${virtualUsers} virtual users for ${durationMs / 1000} seconds; GET only`,
    "Expected Result": "p95 latency <= 2000 ms and server/network failure rate <= 1%",
    "Actual Result": actual,
    Status: passed ? "PASS" : "FAIL",
    "Execution Time (ms)": Date.now() - startedAt,
    Severity: "High"
  }]);

  console.log(actual);
  console.log(`Status: ${passed ? "PASS" : "FAIL"}`);
  console.log("CSV report: reports/Load-Baseline-Report.csv");

  if (!passed) {
    process.exitCode = 1;
  }
}

main().catch(error => {
  console.error("Load test failed:", error.message);
  process.exitCode = 1;
});
