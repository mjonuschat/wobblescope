import type { BeltHealth } from "@/lib/generated/BeltHealth";

/** The grade shown beside the "Mechanical health" label. */
const GRADES: Record<BeltHealth, string> = {
  Excellent: "Excellent",
  Good: "Good",
  Acceptable: "Acceptable",
  PotentialIssue: "Potential signs of an issue",
  LikelyIssue: "Likely an issue",
  IssueDetected: "Issue detected",
  Unknown: "Unknown",
};

export function healthGrade(health: BeltHealth): string {
  return GRADES[health];
}
