import { describe, expect, it } from "vitest";

import type { BeltHealth } from "@/lib/generated/BeltHealth";

import { healthGrade } from "./healthGrade";

describe("healthGrade", () => {
  it.each<[BeltHealth, string]>([
    ["Excellent", "Excellent"],
    ["Good", "Good"],
    ["Acceptable", "Acceptable"],
    ["PotentialIssue", "Potential signs of an issue"],
    ["LikelyIssue", "Likely an issue"],
    ["IssueDetected", "Issue detected"],
    ["Unknown", "Unknown"],
  ])("maps %s to %s", (health, grade) => {
    expect(healthGrade(health)).toBe(grade);
  });
});
