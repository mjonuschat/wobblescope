/** What an analysis that could not run says, with the reason after it. */
export function analysisFailed(reason: string): string {
  return `Analysis failed: ${reason}`;
}
