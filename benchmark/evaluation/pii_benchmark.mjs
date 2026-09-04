import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../..");
const REPORTS_DIR = path.join(REPO_ROOT, "benchmark/reports");

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_RE = /(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{2,5}\)?[\s-]?)?\d{3,5}[\s-]?\d{4,6}/g;
const EMPLOYEE_ID_RE = /\b(?:ISRO|EMP|EID)[-_]?[A-Z0-9]{3,8}(?:[-_]\d{2,6})?\b/gi;
const INDIAN_ID_ISH_RE = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const PAN_ISH_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
const PASSPORT_RE = /\b[A-Z][0-9]{7,8}\b/g;
const IFSC_ISH_RE = /\b[A-Z]{4}0[A-Z0-9]{6}\b/g;
const SECRET_KEY_RE = /\b(?:sk-(?:proj-)?[a-zA-Z0-9_-]{20,}|ghp_[a-zA-Z0-9]{36}|ak_[a-zA-Z0-9]{20,}|bearer\s+[a-zA-Z0-9._~+/-]+=*|eyJ[a-zA-Z0-9_-]+\.eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+)\b/gi;
const ADDRESS_RE = /\b\d{1,5}\s+[A-Za-z0-9\s.,#-]+(?:Street|St|Road|Rd|Avenue|Ave|Boulevard|Blvd|Lane|Ln|Drive|Dr|Way|Postal|Pin\s*Code|Zip)\b/gi;
const NAME_PATTERN_RE = /\b(?:Name|Person|Employee|User|Applicant|Patient|Holder|Officer|Engineer|Doctor|Manager|Dr\.|Mr\.|Mrs\.|Ms\.)[\s:]+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\b/gi;

const VERHOEFF_D = [
  [0,1,2,3,4,5,6,7,8,9],
  [1,2,3,4,0,6,7,8,9,5],
  [2,3,4,0,1,7,8,9,5,6],
  [3,4,0,1,2,8,9,5,6,7],
  [4,0,1,2,3,9,5,6,7,8],
  [5,9,8,7,6,0,1,2,3,4],
  [6,5,9,8,7,1,0,2,3,4],
  [7,6,5,9,8,2,1,0,3,4],
  [8,7,6,5,9,3,2,1,0,4],
  [9,8,7,6,5,4,3,2,1,0],
];
const VERHOEFF_P = [
  [0,1,2,3,4,5,6,7,8,9],
  [1,5,7,6,2,8,3,4,9,0],
  [2,6,8,9,5,3,0,1,4,7],
  [3,7,9,1,8,0,4,5,2,6],
  [4,8,0,2,9,1,5,6,7,3],
  [5,9,1,3,0,2,6,7,8,4],
  [6,0,2,4,1,3,7,8,9,5],
  [7,1,3,5,2,4,8,9,0,6],
];

function isValidLuhn(digitsStr) {
  const clean = digitsStr.replace(/\D/g, "");
  if (clean.length < 13 || clean.length > 19) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = clean.length - 1; i >= 0; i--) {
    let digit = parseInt(clean.charAt(i), 10);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function isValidVerhoeff(numStr) {
  const clean = numStr.replace(/\D/g, "");
  if (clean.length !== 12) return false;
  let c = 0;
  const invertedArray = clean.split("").map(Number).reverse();
  for (let i = 0; i < invertedArray.length; i++) {
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][invertedArray[i]]];
  }
  return c === 0;
}

function classifyTextPii(text) {
  const trimmed = text.trim();
  if (!trimmed) return null;

  SECRET_KEY_RE.lastIndex = 0;
  if (SECRET_KEY_RE.test(trimmed)) {
    SECRET_KEY_RE.lastIndex = 0;
    return "secret";
  }
  SECRET_KEY_RE.lastIndex = 0;

  EMAIL_RE.lastIndex = 0;
  if (EMAIL_RE.test(trimmed)) {
    EMAIL_RE.lastIndex = 0;
    return "email";
  }
  EMAIL_RE.lastIndex = 0;

  ADDRESS_RE.lastIndex = 0;
  if (ADDRESS_RE.test(trimmed)) {
    ADDRESS_RE.lastIndex = 0;
    return "address";
  }
  ADDRESS_RE.lastIndex = 0;

  NAME_PATTERN_RE.lastIndex = 0;
  if (NAME_PATTERN_RE.test(trimmed)) {
    NAME_PATTERN_RE.lastIndex = 0;
    return "name";
  }
  NAME_PATTERN_RE.lastIndex = 0;
  
  const digits = trimmed.replace(/\D/g, "");

  if (digits.length >= 13 && digits.length <= 19 && isValidLuhn(digits)) {
    return "payment_data";
  }

  INDIAN_ID_ISH_RE.lastIndex = 0;
  if (digits.length === 12 && INDIAN_ID_ISH_RE.test(trimmed)) {
    INDIAN_ID_ISH_RE.lastIndex = 0;
    return isValidVerhoeff(digits) ? "government_id" : "id";
  }
  INDIAN_ID_ISH_RE.lastIndex = 0;

  PAN_ISH_RE.lastIndex = 0;
  PASSPORT_RE.lastIndex = 0;
  if (PAN_ISH_RE.test(trimmed) || PASSPORT_RE.test(trimmed)) {
    PAN_ISH_RE.lastIndex = 0;
    PASSPORT_RE.lastIndex = 0;
    return "government_id";
  }
  PAN_ISH_RE.lastIndex = 0;
  PASSPORT_RE.lastIndex = 0;

  EMPLOYEE_ID_RE.lastIndex = 0;
  IFSC_ISH_RE.lastIndex = 0;
  if (EMPLOYEE_ID_RE.test(trimmed) || IFSC_ISH_RE.test(trimmed)) {
    EMPLOYEE_ID_RE.lastIndex = 0;
    IFSC_ISH_RE.lastIndex = 0;
    return "id";
  }
  EMPLOYEE_ID_RE.lastIndex = 0;
  IFSC_ISH_RE.lastIndex = 0;

  PHONE_RE.lastIndex = 0;
  if (digits.length >= 10 && digits.length <= 13 && PHONE_RE.test(trimmed)) {
    PHONE_RE.lastIndex = 0;
    return "phone";
  }
  PHONE_RE.lastIndex = 0;
  
  return null;
}

const UNIT_BATTERY = [
  // Secrets
  { text: "sk-proj-1234567890abcdef1234567890", expected: "secret", description: "OpenAI Secret Key" },
  { text: "ghp_1234567890abcdef1234567890abcdef1234", expected: "secret", description: "GitHub Personal Access Token" },
  { text: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature", expected: "secret", description: "Bearer JWT Token" },
  
  // Emails
  { text: "test.user@isro.gov.in", expected: "email", description: "Gov Email Address" },
  { text: "contact@company.example.com", expected: "email", description: "Standard Email Address" },
  
  // Credit Cards (Luhn)
  { text: "4532 0151 1283 0366", expected: "payment_data", description: "Valid Visa Credit Card (Luhn)" },
  { text: "4532 0151 1283 0367", expected: null, description: "Invalid Credit Card (Luhn fail)" },
  
  // Indian IDs (Verhoeff Aadhaar & PAN & Passport)
  { text: "9999 0000 0015", expected: "government_id", description: "Valid Aadhaar (Verhoeff)" },
  { text: "9999 0000 0014", expected: "id", description: "Invalid Aadhaar (Verhoeff fail -> falls back to plain ID)" },
  { text: "ABCDE1234F", expected: "government_id", description: "Valid PAN Card" },
  { text: "Z8765432", expected: "government_id", description: "Valid Indian Passport" },
  
  // Phone numbers
  { text: "+91 98765 43210", expected: "phone", description: "Indian Mobile Number" },
  { text: "(555) 234-5678", expected: "phone", description: "US Phone Number" },
  
  // Free-text names
  { text: "Officer Name: Vikram Sarabhai", expected: "name", description: "Officer Name label text" },
  { text: "Applicant: Priya Sharma", expected: "name", description: "Applicant label text" },
  
  // Non-sensitive strings
  { text: "ORD-2026-99482", expected: null, description: "Order Reference Number" },
  { text: "Pin Code: 560012", expected: null, description: "Postal Code" },
  { text: "Amount: ₹45,000", expected: null, description: "Currency Amount" }
];

async function runPiiQualityBenchmark() {
  console.log("=== Phase 3: PII & Sensitive Data Quality Benchmark ===");
  await mkdir(REPORTS_DIR, { recursive: true });

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;

  const categoryStats = {};
  const details = [];

  for (const item of UNIT_BATTERY) {
    const actual = classifyTextPii(item.text);
    const pass = actual === item.expected;
    
    if (item.expected !== null) {
      categoryStats[item.expected] = categoryStats[item.expected] || { tp: 0, fp: 0, fn: 0 };
    }
    if (actual !== null) {
      categoryStats[actual] = categoryStats[actual] || { tp: 0, fp: 0, fn: 0 };
    }

    if (item.expected === null && actual === null) {
      tn++;
    } else if (item.expected !== null && actual === item.expected) {
      tp++;
      categoryStats[item.expected].tp++;
    } else if (item.expected === null && actual !== null) {
      fp++;
      categoryStats[actual].fp++;
    } else if (item.expected !== null && actual !== item.expected) {
      fn++;
      categoryStats[item.expected].fn++;
      if (actual !== null) {
        categoryStats[actual].fp++;
      }
    }

    details.push({
      text: item.text,
      description: item.description,
      expected: item.expected,
      actual,
      pass
    });
  }

  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  const report = {
    timestamp: new Date().toISOString(),
    totalBatteryItems: UNIT_BATTERY.length,
    overallMetrics: {
      tp,
      fp,
      fn,
      tn,
      precision,
      recall,
      f1
    },
    categoryBreakdown: categoryStats,
    details
  };

  const jsonPath = path.join(REPORTS_DIR, "pii_benchmark.json");
  const mdPath = path.join(REPORTS_DIR, "pii_benchmark.md");

  await writeFile(jsonPath, JSON.stringify(report, null, 2));

  let mdContent = `# Phase 3 — PII & Sensitive Data Quality Benchmark Report\n\n`;
  mdContent += `**Generated:** ${report.timestamp}\n\n`;
  mdContent += `## Summary Metrics\n\n`;
  mdContent += `| Metric | Value |\n|---|---|\n`;
  mdContent += `| Total Test Patterns | ${UNIT_BATTERY.length} |\n`;
  mdContent += `| True Positives (TP) | ${tp} |\n`;
  mdContent += `| False Positives (FP) | ${fp} |\n`;
  mdContent += `| False Negatives (FN) | ${fn} |\n`;
  mdContent += `| True Negatives (TN) | ${tn} |\n`;
  mdContent += `| **Precision** | **${(precision * 100).toFixed(1)}%** |\n`;
  mdContent += `| **Recall** | **${(recall * 100).toFixed(1)}%** |\n`;
  mdContent += `| **F1-Score** | **${(f1 * 100).toFixed(1)}%** |\n\n`;

  mdContent += `## Category Breakdown\n\n`;
  mdContent += `| Category | TP | FP | FN | Category F1 |\n|---|---|---|---|---|\n`;
  for (const [cat, stats] of Object.entries(categoryStats)) {
    const p = stats.tp + stats.fp > 0 ? stats.tp / (stats.tp + stats.fp) : 0;
    const r = stats.tp + stats.fn > 0 ? stats.tp / (stats.tp + stats.fn) : 0;
    const catF1 = p + r > 0 ? (2 * p * r) / (p + r) : 0;
    mdContent += `| \`${cat}\` | ${stats.tp} | ${stats.fp} | ${stats.fn} | ${(catF1 * 100).toFixed(1)}% |\n`;
  }

  mdContent += `\n## Test Case Execution Details\n\n`;
  mdContent += `| Description | Test String | Expected | Actual | Status |\n|---|---|---|---|---|\n`;
  for (const d of details) {
    const statusStr = d.pass ? "✅ PASS" : "❌ FAIL";
    mdContent += `| ${d.description} | \`${d.text}\` | ${d.expected ? `\`${d.expected}\`` : "null"} | ${d.actual ? `\`${d.actual}\`` : "null"} | ${statusStr} |\n`;
  }

  await writeFile(mdPath, mdContent);

  console.log(`Report written to:\n - ${jsonPath}\n - ${mdPath}`);
  console.log(`Results: Precision: ${(precision * 100).toFixed(1)}%, Recall: ${(recall * 100).toFixed(1)}%, F1: ${(f1 * 100).toFixed(1)}%`);
}

runPiiQualityBenchmark().catch(err => {
  console.error("Benchmark failed:", err);
  process.exit(1);
});
