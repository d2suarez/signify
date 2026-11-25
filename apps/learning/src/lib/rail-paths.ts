/**
 * Pages that need the whole screen get no tools drawer: presenting, the
 * projector view, the live student view, the lesson editor, previews (they
 * show someone else's view), LTI and launch pages. A quiz being taken hides
 * it too (QuizTaker marks the page with data-no-rail). Since the drawer
 * slides over the page (Phase 4), the planner, gradebook and grading one
 * student have it like every other page.
 */
const NO_RAIL = [
  /^\/lessons\/[^/]+\/(present|project|edit)(\/|$)/,
  /^\/courses\/[^/]+\/live(\/|$)/,
  /^\/(preview|lti|launch|files|dev)(\/|$)/,
];
export const hasRail = (path: string) => !NO_RAIL.some((re) => re.test(path));
