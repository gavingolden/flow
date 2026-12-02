# Step 5 coder context: design context and guidance paths

Read by `/flow-new-feature` Step 5 (spawn procedure item 2) on every wider-scope run, before `/flow-coder` is invoked. A new guidance skill's `skill_docs` threading rule is added here as its own bold-led paragraph, never in SKILL.md.

**Design context (omit-when-absent).** When `.flow-tmp/plan.md`
carries a `## Visual Spec` section, first **commit ONLY the
foundation**: create-or-extend the repo-wide
`.flow/design/foundation.md` from the `.flow-tmp/design/foundation.md`
draft and commit it into the PR diff (the self-completing-manifest
precedent — an agent-maintained committed contract). `spec.json` and
the reference snapshot stay under `.flow-tmp/design/` (excluded via
`.git/info/exclude`), never committed. Then pass the optional
`DESIGN_CONTEXT` argument on the `/flow-coder` invocation (alongside
`EDIT_SET`/`WORKTREE`), in one of these modes:

- **foundation+spec mode** (plan carries `## Visual Spec`): the
  absolute paths of the committed `.flow/design/foundation.md` AND the
  ephemeral `.flow-tmp/design/spec.json`, plus the conform-every-edit
  instruction ("read both BEFORE the first UI edit and conform every
  edit to them").
- **foundation-only mode** (no `## Visual Spec`, but a committed
  `.flow/design/foundation.md` exists AND the edit-set touches UI):
  the foundation path alone, same conform instruction.
- **layout-only mode** (plan carries `## Layout Intent` but NO
  `## Visual Spec` and NO committed `.flow/design/foundation.md`):
  no committed foundation and no Visual Spec exist to seed
  `DESIGN_CONTEXT` up front, so this mode contributes only the same
  conform-every-edit instruction as the other modes — the Layout
  Intent body itself is attached exactly once, by the single append
  rule below, not by this bullet.

**Layout append (applies in EVERY mode above).** When
`.flow-tmp/plan.md` carries a `## Layout Intent` section, append its
body verbatim inline to the `DESIGN_CONTEXT` argument exactly once,
regardless of which mode fired above — this is the ONLY place the
Layout Intent body is attached; the mode bullets above select the
conform instruction and never append the body themselves — framed as
a ratified Layout Intent — a structural constraint; conform every
edit's layout to it and never silently drop it. Extraction is
mechanical: extract from the `## Layout Intent` heading to the next
`##` heading **or end-of-file, whichever comes first** — verbatim,
never a paraphrase, never a partial grab (a truncated or over-grabbed
extraction hands the coder malformed constraints; a lightweight plan
that ends with `## Layout Intent` and has no following `##` still
threads the whole section). Strip fenced code blocks (the ASCII topology diagrams)
from the threaded body before appending — the diagram is a
plan-review aid; only the normative prose reaches the implementer.

**UI rule paths (any edit-set touching UI files).** The absolute paths of
the flow-ui-ux `SKILL.md` and its `references/layout.md`,
`references/visual-design.md` and `references/accessibility.md` (from
`flow-module-status --skill-path flow-ui-ux [--ref references/<name>.md]`;
a non-zero exit is a named skip), plus the active stack UI skill's
`SKILL.md`, are appended (deduped) to the `skill_docs` of every edit-set
entry whose file is a UI file — the same shape verify's fix rounds use,
not `DESIGN_CONTEXT`. Paths only, never inlined skill text.

**Metrics rule paths (non-`none` `## Instrumentation`).** When the PRD's
`## Instrumentation` section is not `none`, append (deduped) the flow-metrics
`SKILL.md` and `references/conventions.md` (from
`flow-module-status --skill-path flow-metrics [--ref references/conventions.md]`;
a non-zero exit is a named skip) plus the absolute `<worktree>/.flow/metrics.md`
when it exists to the `skill_docs` of every source-code edit-set entry and the
`.flow/metrics.md` entry (not other docs, styles, images), except its creator.

**System-design rule paths (non-`none` `### Runtime design`).** When the PRD's
`### Runtime design` is not `none`, append (deduped) the flow-system-design
`SKILL.md`, plus `references/<platform>.md` when the `**Platform:**` line names
one that exists (from
`flow-module-status --skill-path flow-system-design [--ref references/<platform>.md]`;
a non-zero exit is a named skip), to the `skill_docs` of every source-code
edit-set entry. Paths only, never inlined text.

Omit `DESIGN_CONTEXT` entirely only when the plan has NONE of a
committed foundation, `## Visual Spec`, or `## Layout Intent` — non-UI
pipelines see byte-identical spawn prompts. `/flow-new-feature` is
the content source for the argument; `/flow-coder`'s wrapper only renders
it into the `{{DESIGN_CONTEXT}}` placeholder of its spawn prompt.
