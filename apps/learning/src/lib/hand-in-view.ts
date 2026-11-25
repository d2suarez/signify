import type { WorkStatus } from "./family";

/**
 * Where a student's work is on the hand-in page's steps (redesign Phase 4d,
 * canvas NewHandIn): 0 Not started, 1 Working on it, 2 Handed in, 3 Graded.
 * Overdue work not yet started is still step 0; missing work the teacher
 * marked, with nothing handed in, too. Exempt counts as done.
 */
export function handInStep(s: WorkStatus): 0 | 1 | 2 | 3 {
  switch (s) {
    case "graded": case "exempt": return 3;
    case "handedIn": return 2;
    case "working": return 1;
    default: return 0;
  }
}
