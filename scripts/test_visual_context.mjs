import assert from "node:assert/strict";
import { scoreVisualContext } from "../benchmark/evaluation/score.mjs";

console.log("Running Visual Context Accuracy scoring unit tests...");

// Test Case 1: Perfect Retention
{
  const gtControls = ["submit-btn", "cancel-btn", "name-input"];
  const gtLabels = ["User Profile", "Enter Name"];
  const sanitizedElements = [
    { id: "submit-btn", role: "button", label: "Submit", bbox: { x: 10, y: 10, width: 100, height: 40 } },
    { id: "cancel-btn", role: "button", label: "Cancel", bbox: { x: 120, y: 10, width: 100, height: 40 } },
    { id: "name-input", role: "input", label: "Name", bbox: { x: 10, y: 60, width: 200, height: 30 } },
    { id: "el-1", role: "heading", label: "User Profile", bbox: { x: 10, y: 0, width: 200, height: 20 } },
    { id: "el-2", role: "other", label: "Enter Name", bbox: { x: 10, y: 50, width: 100, height: 10 } },
  ];
  const redactionRegions = [
    { id: "r-1", category: "name", bbox: { x: 10, y: 60, width: 200, height: 30 }, method: "blackout" },
  ];

  const score = scoreVisualContext(
    gtControls,
    gtLabels,
    sanitizedElements,
    redactionRegions,
    "submit-btn",
  );

  assert.equal(score.controlRetentionRate, 1.0, "All controls retained");
  assert.equal(score.labelRetentionRate, 1.0, "All labels retained");
  assert.equal(score.primaryActionFound, true, "Primary action found");
  assert.equal(score.primaryActionObscured, false, "Primary action not obscured");
  assert.equal(score.contextPreservationScore, 1.0, "100% composite score");
  console.log("  ✅ Test Case 1 passed: Perfect retention (100%)");
}

// Test Case 2: Obscured Primary Action Penalty
{
  const gtControls = ["submit-claim"];
  const gtLabels = ["Reimbursement Form"];
  const sanitizedElements = [
    { id: "submit-claim", role: "button", label: "Submit", bbox: { x: 50, y: 50, width: 100, height: 40 } },
  ];
  const redactionRegions = [
    // Overlapping redaction region with IoU > 0.5
    { id: "r-face", category: "face", bbox: { x: 50, y: 50, width: 100, height: 40 }, method: "blur" },
  ];

  const score = scoreVisualContext(
    gtControls,
    gtLabels,
    sanitizedElements,
    redactionRegions,
    "submit-claim",
  );

  assert.equal(score.primaryActionObscured, true, "Primary action detected as obscured");
  assert.equal(score.hierarchyScore, 0.5, "Hierarchy score penalized for obscured action");
  assert(score.contextPreservationScore < 1.0, "Composite score penalized");
  console.log("  ✅ Test Case 2 passed: Obscured primary action penalty correctly calculated");
}

console.log("\nAll Visual Context Accuracy unit tests passed! ✨");
