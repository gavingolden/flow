# Example PRD: Dashboard Sharing

This is a completed PRD for a real feature in this project. Use it as a reference for tone,
specificity, and structure — not as a template to copy verbatim.

---

# PRD

# Dashboard Sharing

**Goal:** Let dashboard owners distribute a live, read-only view of their dashboard to
anyone with a link, no Stax Data account required.

## Problem Statement

Users have no way to show their dashboards to people who don't have Stax Data accounts. A user
who builds a dashboard tracking economic indicators for a meeting or report has to screenshot it
or present their screen — the viewer can't interact with the data, and the dashboard goes stale
immediately. Shareable links would let users distribute live, read-only dashboards to anyone with
the URL.

## Request vetting

- **Hypothesis:** An unguessable secret-link token is a sufficient read-only access control for
  this dashboard's audience, with no login required.
- **Case against:** Secret-link sharing is a known access-control anti-pattern — anyone the link
  is forwarded to (or who scrapes it from a browser history, screenshot, or referrer header) gets
  permanent read access with no per-viewer audit trail, and this PRD's own Scope Boundary defers
  expiring links and view analytics to a later iteration. [anchor:
  skills/pipeline/flow-product-planning/references/example-prd.md]
- **Sources:** no outside source: this is a bundled worked example with no live research pass.
- **Verdict:** adopt

## Existing-code assessment

- **Dashboard view route:** keep — it already renders a dashboard from an id, so the shared view
  reuses it behind a token check instead of a second route.
- **Dashboard permissions check:** simplify — it is inlined in three handlers, so extract one
  helper first and let the share-token path call it. [anchor:
  skills/pipeline/flow-product-planning/references/example-prd.md]

## Scope Boundary

**In scope:** Share via secret link (anyone with the URL can view). One link per dashboard.
Toggle link on/off. Anonymous read-only viewing of shared dashboards.

**Out of scope:** Granular permissions (view/edit), sharing with specific users by email,
collaborative editing, share analytics (who viewed when), expiring links.

## Behavioral contrast

### User flow (before → after)

| Before                                                             | After                                                                      |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| A dashboard owner screenshots or screen-shares to show a dashboard | The owner clicks "Share", copies a live URL, anyone with it can view       |
| No way to revoke access once shown                                 | The owner toggles the link off; it stops resolving immediately             |
| An anonymous visitor cannot view any dashboard                     | An anonymous visitor with a valid `/s/{token}` URL sees a read-only render |

### System flow (before → after)

- **Before:**
  - Dashboard access is entirely session-gated; there is no anonymous read path.
- **After:**
  - A new `dashboard_shares` table + a `SECURITY DEFINER` RPC grant a narrow,
    token-scoped anonymous read path that bypasses RLS only for an active token.

**Lost:** none — the change is additive (a new anonymous read path); no existing
access mode is removed or narrowed.

## User Stories / Acceptance Criteria

### Story 1: Share a dashboard

- [ ] Given I own a dashboard, when I click "Share", then a unique shareable URL is generated
- [ ] Given a share link exists, when I view the share dialog, then the URL is displayed and
      copyable
- [ ] Given a share link exists, when I toggle it off, then the link stops working for viewers
- [ ] Given a share link is toggled off, when I toggle it back on, then the same URL works again

### Story 2: View a shared dashboard

- [ ] Given a valid share token in the URL, when an anonymous user visits `/s/{token}`, then
      they see the dashboard with all graphs and expressions rendered
- [ ] Given an invalid or deactivated token, when anyone visits the URL, then they see a "not
      found" page (no information leakage about whether the dashboard exists)
- [ ] Given a shared dashboard, the viewer cannot edit, delete, or navigate to other dashboards

## UI review targets

- `/dashboards/demo` — share dialog open
- `/shared/demo-token` — signed out view

## Instrumentation

**Contract:** `.flow/metrics.md` create

### Metrics

| Metric                  | Instrument | Unit    | Attributes (closed values)                              | Emitted at               |
| ----------------------- | ---------- | ------- | ------------------------------------------------------- | ------------------------ |
| `share.create.duration` | Histogram  | seconds | `operation.outcome` (`ok`, `error`)                     | `ShareRepository.create` |
| `share.create.failures` | Counter    | none    | `error.type` (`invalid_input`, `not_found`, `internal`) | `ShareRepository.create` |
| `share.view.duration`   | Histogram  | seconds | `operation.outcome` (`ok`, `error`)                     | `/s/{token}` page load   |
| `share.view.failures`   | Counter    | none    | `error.type` (`share_revoked`, `not_found`, `internal`) | `/s/{token}` page load   |

Estimated series: 37 per operation (histogram 2 outcomes x 17, plus 3 `error.type` values on the failures counter)

**Attributes:** registers `operation.outcome`, `error.type`

### Error types

New: `share_revoked` (the token exists but was toggled off), `not_found` (no such token or dashboard). Both are client-caused and excluded from the availability SLO. `invalid_input` and `internal` are added from the starter list.

### Dashboard panels

Request rate, success vs failure, failures by `error.type`, and latency p50/p95/p99 for `share.create` and `share.view`, on the new overview dashboard.

### Alerts

burn-rate tiers only

### SLO

New journey SLO "view a shared dashboard": 99.5% availability over 30 days, with the standard burn-rate alert tiers (14.4x 1h/5m page, 6x 6h/30m page, 1x 3d/6h notify) recorded once in `.flow/metrics.md`.

**As-code:** spec-only — the repo keeps no dashboard or alert config yet

## Architecture Decisions

- **Layers touched:** Database (new table + RPC), Domain model (new `share` module), UI
  (share dialog + shared view page)
- **Domain modules:** New `share` module. References `dashboard`, `graph`, and `expression`
  for the read-only view
- **Data flow:** CRUD entity pattern (Supabase direct). Anonymous access uses a SECURITY DEFINER
  RPC function to bypass RLS — the function validates the token itself
- **Pattern:** Follows standard domain module pattern. No Go proxy needed (no external API).
  The RPC function is a one-off pattern justified by the anonymous access requirement

### Runtime design

| Operation           | Est. p99 | Execution model              | Timeout / deadline | Retries                | Idempotency key                                     | Cost bound          |
| ------------------- | -------- | ---------------------------- | ------------------ | ---------------------- | --------------------------------------------------- | ------------------- |
| Share-link creation | ~40 ms   | inline — ~40 ms, timeout 2 s | 2 s                | none (client re-posts) | dashboard_id (UNIQUE — re-post is a conflict no-op) | none (no paid call) |

**Platform:** other

**Proportionality:** no queue — single-row insert; the shared-view load is a single indexed read by token, so it needs no row

**Recovery:** none — already covered by the project's existing daily database backup

## Technical Constraints

- RLS must enforce that only dashboard owners can create/manage share links — the
  `dashboard_shares_owner_all` policy in Task 1's migration is the binding source
- Anonymous viewing must NOT use a service role key in the frontend — the `SECURITY
DEFINER` `get_shared_dashboard` RPC (Task 1) is the only anonymous read path, and it
  validates the token itself before returning a payload
- The shared view must render the dashboard exactly as the owner sees it (same
  expressions, same graphs, same time range) but with all editing UI removed — see Task
  4's `readonly` prop gate on `DashboardGrid.svelte`
- Share tokens are UUIDs generated by `gen_random_uuid()` (Task 1's DDL) — no sequential
  or guessable identifiers
- Performance/cost: none beyond repo-wide conventions — a single indexed RPC call per
  page view does not plausibly move latency, token spend, or CI time

## Open Questions

- [ ] Should share links have an expiration date? — redirect adds a nullable
      `expires_at` column + an expiry check to Task 1's RPC, no other task changes
  - **Stakes:** system — an unrevocable, non-expiring link is a standing data-exposure
    surface if the default is wrong
  - **Recommended:** no expiration for v1, but the schema accommodates adding
    `expires_at` later — the existing `is_active` toggle (see Task 1's migration DDL)
    already gives O(1) revocation, so an expiry column is additive, not a redesign
    [confidence: high] [anchor: skills/pipeline/flow-product-planning/references/example-prd.md]
- [ ] Should the shared view show a "Built with Stax Data" watermark? — redirect
      adds a watermark render to Task 4's page, no schema change
  - **Stakes:** user — the watermark is visible brand/UX taste with no system-side
    consequence either way
  - **Needs user input:** user-held preference or subjective taste

## Alternatives considered

- **Granular per-user permissions instead of a single secret link** — rejected: the
  Scope Boundary explicitly defers per-user sharing to a later iteration; a secret link
  ships the v1 user value (show a live dashboard to a non-account viewer) with one table
  and one RPC instead of an ACL model.
- **Signed JWT share tokens instead of a `dashboard_shares` row** — rejected: a stateless
  JWT can't be revoked before its expiry without a denylist, and the Scope Boundary
  requires an immediate on/off toggle (Story 1) — a DB row with `is_active` gives O(1)
  revocation for free.

## Recommendation

**Proceed** — clear user value with a self-contained, low-risk scope; the read-only viewer
follows the existing domain-module and route patterns, and the open questions are deferrable
to v1+. [confidence: medium] [anchor: adjacent: skills/pipeline/flow-product-planning/references/example-prd.md]

**Redundancy:** none found

## Plan risks

The single weakest assumption is that the `SECURITY DEFINER` RPC's token check is the
only gate standing between an anonymous visitor and the full dashboard payload — a bug in
`get_shared_dashboard`'s active-token validation (Task 1) would leak dashboards wholesale,
and RLS provides no backstop for a function that runs with elevated privileges by design.

## Cut list

- A `dashboard_shares.max_views` counter for view-limited links — no story asks for it,
  and adding it now means designing revocation-vs-expiry-vs-view-cap precedence for a
  case nobody requested.
- A dedicated `/api/shares` REST surface alongside the RPC — the RPC already serves the
  one consumer (the public viewer route); a second surface would just be an unused
  parallel path to keep in sync.

# Task breakdown

### Task 1: Create dashboard_shares migration

- **Skill:** `database`
- **Description:** Create the `dashboard_shares` table with columns (id, dashboard_id, token,
  is_active, timestamps), unique constraints, RLS policies for owner-only access, and the
  `get_shared_dashboard` SECURITY DEFINER RPC function
- **Inputs:** Existing `dashboards` table schema
- **Outputs:** Migration file, generated TypeScript DB types
- **Contract:** _(schema change type — exact DDL, per the change-type table)_
  - **Files:** create `supabase/migrations/<ts>_dashboard_shares.sql`; regenerate `src/lib/database/types.ts`
  - **Interfaces:** `CREATE TABLE dashboard_shares (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), dashboard_id uuid NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE UNIQUE, token uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE, is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`; RLS policies `dashboard_shares_owner_all` (ALL, `auth.uid()` owns the referenced dashboard); function `get_shared_dashboard(share_token uuid) RETURNS jsonb SECURITY DEFINER SET search_path = public` returning the dashboard+graphs+expressions payload for an active token, `null` otherwise
  - **Call-site edits:** none (first task; consumers arrive in Task 2)
- **Acceptance criteria:** `npm run db:reset && npm run db:types && git diff --exit-code src/lib/database/types.ts` — migration applies cleanly and generated types are current

### Task 2: Build share domain model

- **Skill:** `svelte`
- **Description:** Create `src/lib/domain/share/` with Share entity, ShareRepository (CRUD +
  RPC call), SharedDashboardPayload type, DB types, and barrel exports. Add the repo-local
  metrics helper and `.flow/metrics.md`, and emit `share.create.duration` / `share.create.failures`
  (`error.type`: `invalid_input`, `not_found`, `internal`) from `ShareRepository.create` and
  `share.view.duration` / `share.view.failures` (`error.type`: `share_revoked`, `not_found`,
  `internal`) from `ShareRepository.getSharedDashboard`
- **Inputs:** Generated DB types from Task 1
- **Outputs:** Domain module with repository, entity, and payload type
- **Contract:**
  - **Files:** create `src/lib/domain/share/share.ts`, `src/lib/domain/share/share-repository.ts`, `src/lib/domain/share/types.ts`, `src/lib/domain/share/index.ts` (barrel), `src/lib/metrics.ts` (repo-local helper), `.flow/metrics.md`
  - **Interfaces:** `export class Share { readonly id: string; readonly dashboardId: string; readonly token: string; isActive: boolean; get shareUrl(): string }`; `export class ShareRepository { getForDashboard(dashboardId: string): Promise<Result<Share | null, ShareError>>; create(dashboardId: string): Promise<Result<Share, ShareError>>; setActive(id: string, isActive: boolean): Promise<Result<Share, ShareError>>; getSharedDashboard(token: string): Promise<Result<SharedDashboardPayload, ShareError>> }`; `export type SharedDashboardPayload = { dashboard: Dashboard; graphs: Graph[]; expressions: Expression[] }`; `export type ShareError = "not-found" | "db-error"`
  - **Call-site edits:** `src/lib/domain/index.ts` — add `export * from "./share"` to the domain barrel
- **Acceptance criteria:** `npm run test -- src/lib/domain/share && npm run typecheck` — module compiles and its unit tests pass; the metrics helper's in-memory recorder shows one `share.create.duration` observation per `create` call

### Task 3: Build share dialog UI

- **Skill:** `ui`
- **Description:** Create a share dialog accessible from the dashboard page. Shows share URL
  with copy button, toggle to activate/deactivate the link
- **Inputs:** Share domain model from Task 2
- **Outputs:** ShareDialog component, integration into dashboard page header
- **Contract:**
  - **Files:** create `src/lib/components/share/ShareDialog.svelte`; edit `src/routes/dashboards/[id]/+page.svelte` (header)
  - **Interfaces:** `ShareDialog` props `{ dashboardId: string; open: boolean }`; uses the existing `$lib/components/ui/dialog` primitive; active state renders the URL + a `Copy` button, inactive state renders the literal text "Link is inactive" with the toggle still enabled
  - **Call-site edits:** `src/routes/dashboards/[id]/+page.svelte` — add a "Share" button to the header action group that opens `ShareDialog`
- **Acceptance criteria:** `npm run test -- src/lib/components/share` — dialog specs pass (create-on-first-open, copy, toggle, inactive state)

### Task 4: Build shared dashboard viewer page

- **Skill:** `svelte`
- **Description:** Create `/s/[token]` route that calls the RPC function, deserializes the
  payload into domain models, and renders the dashboard read-only
- **Inputs:** SharedDashboardPayload type from Task 2, existing dashboard/graph/expression
  rendering components
- **Outputs:** Shared view page with read-only rendering, 404 handling for invalid tokens
- **Contract:**
  - **Files:** create `src/routes/s/[token]/+page.svelte`, `src/routes/s/[token]/+page.ts`
  - **Interfaces:** `+page.ts` `load` returns `{ payload: SharedDashboardPayload }` via `ShareRepository.getSharedDashboard(params.token)`, throwing SvelteKit `error(404)` on `"not-found"`; the page renders existing `DashboardGrid` with a new `readonly: boolean` prop defaulting to `false`
  - **Call-site edits:** `src/lib/components/dashboard/DashboardGrid.svelte` — add the optional `readonly` prop and gate all editing affordances behind `!readonly` (existing callers unchanged by the default)
- **Acceptance criteria:** `npm run test -- src/routes/s` — valid-token render and 404 specs pass

### Task 5: Write tests

- **Skill:** `flow-testing`
- **Description:** Unit tests for ShareRepository (mock Supabase client), Share entity, and
  SharedDashboardPayload deserialization
- **Inputs:** Share domain module from Task 2
- **Outputs:** Test files with full coverage of repository methods and entity behavior
- **Contract:**
  - **Files:** create `src/lib/domain/share/share.test.ts`, `src/lib/domain/share/share-repository.test.ts`, `src/lib/domain/share/share-metrics.test.ts`
  - **Interfaces:** none new — tests target the Task 2 exports (`Share`, `ShareRepository`, `SharedDashboardPayload`) with a mocked Supabase client
  - **Call-site edits:** none
- **Acceptance criteria:** `npm run test -- src/lib/domain/share` — create, get, toggle, RPC, error-path (db-error, not-found), and metric-emission specs (one duration observation with `operation.outcome`, one failures increment with the exact `error.type`, asserted against the helper's in-memory recorder) all pass

| Task | Depends on |
| ---- | ---------- |
| 1    | —          |
| 2    | 1          |
| 3    | 2          |
| 4    | 2          |
| 5    | 2          |

### Skills Summary

| Skill       | Recommended?     | Reason                                           |
| ----------- | ---------------- | ------------------------------------------------ |
| database    | Yes (Task 1)     | New table + RPC needed                           |
| svelte      | Yes (Tasks 2, 4) | Domain module + metrics helper + new route       |
| ui          | Yes (Task 3)     | New share dialog component                       |
| testing     | Yes (Task 5)     | Repository/entity unit coverage                  |
| refactoring | No               | No existing code restructured — this is additive |
| verify      | No (implicit)    | Runs as the pipeline's verify phase, not a task  |
