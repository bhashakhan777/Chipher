import fs from "node:fs/promises";
import path from "node:path";
import { writeCsvReport } from "../selenium-tests/csv-report.js";

const [checkId, status, details] = process.argv.slice(2);
if (!checkId || !status || !details) {
  throw new Error("Usage: node scripts/write-ci-report.js <id> <status> <details>");
}

const reportDirectory = path.resolve("reports");
await fs.mkdir(reportDirectory, { recursive: true });
await writeCsvReport(path.join(reportDirectory, `${checkId}-Report.csv`), [{
  "Test ID": checkId.toUpperCase(),
  Category: "CI check",
  "Test Scenario": details,
  "Expected Result": "Check completes successfully",
  "Actual Result": status === "success" ? "Check completed successfully" : "Check failed; see workflow logs",
  Status: status === "success" ? "PASS" : "FAIL",
  "Execution Time (ms)": "",
  Severity: "Medium"
}]);
