import fs from "node:fs/promises";

export const REPORT_COLUMNS = [
  "Test ID",
  "Category",
  "Test Scenario",
  "Expected Result",
  "Actual Result",
  "Status",
  "Execution Time (ms)",
  "Severity"
];

function escapeCsv(value) {
  let text = value == null ? "" : String(value);
  if (/^[\u0000-\u0020]*[=+@-]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replaceAll('"', '""')}"`;
}

export function createCsvReport(results) {
  const rows = [REPORT_COLUMNS, ...results.map(result =>
    REPORT_COLUMNS.map(column => result[column] ?? "")
  )];

  return `${rows.map(row => row.map(escapeCsv).join(",")).join("\r\n")}\r\n`;
}

export async function writeCsvReport(filePath, results) {
  await fs.writeFile(filePath, createCsvReport(results), "utf8");
}
