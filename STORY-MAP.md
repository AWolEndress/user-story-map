# Netilion User Story Map

# Netilion User Story Map

Run `node jira-bridge.mjs` and open http://127.0.0.1:8765/user-story-map.html.
The live map loads Jira data at startup and on refresh. Browser storage retains
only local epic and card placements, never Jira issue data. No snapshot or zip
package is used.

Desktop layout uses a compact 75% scale at normal browser zoom. Set browser zoom
to 100%; mobile keeps its original sizing.

## Live Jira Refresh

Node.js 20+ is required; there are no packages to install. The bridge reads the
existing `.mcp.json` file locally, using `mcpServers.jira.env` values
`ATLASSIAN_SITE_NAME`, `ATLASSIAN_USER_EMAIL`, and `ATLASSIAN_API_TOKEN`.
It never modifies that configuration or returns credentials to the browser.
Environment variables `JIRA_URL`, `JIRA_EMAIL`, and `JIRA_TOKEN` can override those
settings. Do not paste tokens into chat, HTML, JSON exports or source control.

Run `node jira-bridge.mjs` and leave the terminal open while using the map. The
bridge binds only to localhost. All outbound Jira requests are
GET requests, restricted to field discovery, issue search, and sprint reads on
the two approved boards. POST, PUT, PATCH, DELETE, issue-update routes, and other
board routes are not supported. Local planning changes are never sent to Jira.

Sprint sources are exclusively Poseidon - Netilion Process (board 376) and
Kizuna - Netilion 2.v (board 2087) on eh-digitalsolutions.atlassian.net.
Jira also represents refinement/technical queues as future sprints; their names
and actual assignments are retained rather than changed in Jira.

Cloud uses REST v3 enhanced JQL search; Server/Data Center uses REST v2.
`JIRA_API_VERSION=2` or `3` overrides selection. Jira permissions, VPN access,
and access to Agile APIs are required for full sprint metadata. Failed sprint
discovery is reported; placeholder sprint dates are estimates, not Jira dates.

Stop the bridge with Ctrl+C when finished. Do not expose its port through a
tunnel or remote host. The server serves only the localhost map and read-only API.

## Mapping Rules

- Imports direct Story/User Story and Task children of the twelve requested epics.
  Bugs, subtasks and other work item types are excluded from the bridge response.
- General is the first backbone goal and contains N2-689, N2-1408, and N2-1949.
  Other default epic placements can be changed with each epic's goal selector.
- Up to four primary sprint lanes plus Backlog are shown. Both teams' active sprints
  share one Current sprint lane, showing both titles and each team's sprint goal,
  with their common calendar date range displayed once. Empty Jira goals remain
  blank. Next-numbered team sprints are paired by their offset from the current
  sprint (PS35 and Kizuna #10 are both next). Other dated future sprints with the
  same date range share a lane; past-dated future queues are not treated as
  upcoming delivery sprints. Dates from an existing dated member supply the
  shared range, but original member metadata is never altered. Missing lanes use
  two-week estimates called Sprint with a blank goal.
- In Open, sprint lanes are shown only when they contain matching open work
  items and are not closed or past their end date. Empty sprint lanes, including
  estimated placeholders, are hidden. Backlog remains available. Other assigned
  non-past queues with open items get additional lanes. Hidden items retain their
  original sprint assignments; completed historical work remains in Done's else
  lane. Both teams' active sprints remain merged into the current lane.
- The Open/Done control defaults to Open and excludes completed items. Done
  shows only completed items in exactly two lanes: the shared current sprint
  and `else` for all other completed work, regardless of its sprint assignment.
  This grouping does not change saved planning assignments. Completion uses Jira's status category, with a
  Done/Closed/Resolved/Completed name fallback for older saved maps. Search and
  the status control apply together.
- Each issue retains its Jira title, optional assignee, points, and status.
  A blocked flag, Jira Flagged/Impediment value or title containing Blocked
  produces an alarm marker. Dependency links of type blocks, depends or requires
  are dotted when both endpoints are visible; hover a card to highlight them.
  External dependency keys remain available in the card tooltip.
- Drag a card between cells. Keyboard: focus a card and press M for a move
  dialog. Touch: hold a card then release for the same dialog. Click opens Jira
  in a new tab after the Jira site is configured.
- Moves are local overrides, survive refresh, and can be discarded using Reset
  layout. Grouping changes only the display, not source Jira sprint IDs. Old
  per-sprint local placements are mapped to their shared display lane. Jira
  sprint/epic assignments are never written back.

