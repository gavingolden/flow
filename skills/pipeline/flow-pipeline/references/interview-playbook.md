# Intent interview (adaptive) — playbook

Full contract for the intent interview: the adaptive, multi-round
question battery `/flow-pipeline` step 1 (triage) and `/flow-product-planning`
discovery (step 3's post-discovery question gate) may run before
committing to a plan direction. This file governs the interview's
**trigger**, **shape**, and **delivery mechanics**. It is a sibling to
`skills/pipeline/flow-product-planning/references/discovery-playbook.md`,
not a duplicate of it: discovery-playbook.md's Ladder Up / Ladder Down /
Fork / Challenge / Connect techniques and framing lenses supply the
**content** of a good question — what to ask and why it matters. This
file governs **delivery** — whether an interview fires at all, how its
rounds are structured, how questions are formatted and parsed, and how
the answers get persisted. Reach for discovery-playbook.md's techniques
when composing individual question bodies inside a round this file's
protocol produces.

## 1. Trigger contract

**Default: fire for change-intent requests.** Any user prompt that asks
for a code, docs, or config change is change-intent. The interview fires
by default on a change-intent request **unless** a named carve-out
applies:

- **Expert-specified with concrete anchors.** The prompt names a
  specific file, symbol, function, or line — the user already did the
  navigation work and further questions would re-litigate a decision
  they've made. **Non-feature requests only** — see the Feature bright
  line below.
  - Fire example: "make the dashboard faster" — no anchor, "faster"
    is ambiguous (load time? refresh interval? both?).
  - Skip example: "in `bin/flow-ci-wait.ts`, bump `maxElapsed` from
    1200 to 1800" — a named file, a named constant, a concrete value.
- **Trivial.** A one-line, mechanically unambiguous change with no
  design space.
  - Fire example: "clean up the settings page" — "clean up" spans
    everything from spacing to a full redesign.
  - Skip example: "fix the typo in the README's install section" —
    trivial, no design fork.
- **Time-critical.** The user's framing signals urgency that outranks
  a multi-round conversation (a production incident, a blocking CI
  failure, an explicit "just ship it now").
  - Fire example: "add rate limiting to the export endpoint" — no
    urgency signal, and rate-limit shape (per-user? per-IP? what
    window?) is a real design fork.
  - Skip example: "prod is down, the export endpoint is 500ing on
    every request, revert whatever changed it" — urgent, and the fix
    is dictated by the incident, not a design choice.
- **Epic-launched.** The feature was launched via `flow epic launch`
  from an already-interviewed epic design (`/flow-epic-create`'s
  clarification round already resolved the open questions at the epic
  level) — re-interviewing per-feature would re-ask what the epic
  design already settled.
- **`interviewMode: "skip"` or `launch.interviewMode: "skip"`.** A
  per-run `flow feature create --no-interview` override, or the
  `~/.flow/config.json` `launch.interviewMode` key set to `"skip"` (see
  `docs/configuration.md`), disables the trigger outright regardless
  of judgment. `launch.interviewMode` is resolved AT LAUNCH onto
  `state.interviewMode` — this gate reads state only and needs no
  runtime config read. The inverse override, `interviewMode: "force"`
  (`flow feature create --interview`), forces the trigger on even when a
  carve-out above would otherwise skip it.

**Feature bright line.** A feature-intent request always fires the
interview and shows the goal reading and the solutions menu (`## 9`),
whether or not it names a file, a PR or a skill: naming where to edit
does not say what the owner is after. Only four things skip it:
trivial, time-critical, epic-launched, and `interviewMode: "skip"`.
This is a bright line, not a judgment about how clear the request
looks; a clear request gets one short pause. A request that adds a
new skill, rule, command or other capability is a feature even when
everything it delivers is a markdown file. When you cannot tell
whether a request is a feature, treat it as one.

**Foreclosure: a discovery `push back` verdict is not an interview
trigger.** A `## Request vetting` `- **Verdict:** push back` from
`/flow-product-planning` discovery routes to the existing
`plan-pending-review` pause (D2 of the request-vetting plan), never to
this file's interview machinery — the two pauses serve different
purposes (vetting a request's premise vs. resolving a design ambiguity)
and must not be conflated into one trigger.

**Solution-fit override.** A confident solution-fit case
([solution-fit.md](solution-fit.md)) fires the interview even under the
expert-specified carve-out. Under `## 9` the alternative never seeds Q1:
on a feature request it is one option on the solutions menu; on any
other request it is asked as Q2, in the same round as the goal question,
with the alternative as that question's `Recommended:` option. Under
`interviewMode: "skip"` it degrades to the `SOLUTION-FIT:` thread line
instead.

**Safe-by-default tie-breaker.** When you cannot confidently place the
request in a carve-out bucket, default to firing the interview. The
failure modes are asymmetric here in the OPPOSITE direction from the
research pre-check's tie-breaker: skipping a genuinely ambiguous request
risks building the wrong thing (expensive — a full pipeline run, a
plan review cycle, possibly a redirect); firing on a request that turns
out to have been unambiguous costs one round the user can clear with
`proceed`, or on a feature request one short pause answered with a
letter (cheap — see `## 6. Escape verbs` and `## 9`). Do not skip a borderline
case to save a round — the safe default is to ask.

**Mechanical floor (no judgment applied, evaluated last).** Evaluate the
named carve-outs above FIRST; the floor below applies only when none of
them matched. A change-intent prompt under approximately 50 characters
with no file/symbol anchor **mechanically fires the interview** once it
has cleared every carve-out — this is a bright-line check, not a
judgment call, so it survives even when a lens above is trying to argue
for firing on ambiguity alone once no carve-out applies. "add rate
limiting" (18 characters, no anchor) fires on the floor alone,
independent of the time-critical judgment above, because no carve-out
matched it. A prompt that DOES match a named carve-out (expert-specified
(non-feature requests only — see the Feature bright line), trivial,
time-critical, epic-launched, or an explicit skip override) is
skipped regardless of length — the floor never overrides a matched
carve-out. This floor exists precisely because short, anchor-free
prompts are the shape most likely to be under-specified, and the
mechanical check is cheap to apply even when the judgment gates above
are close calls.

## 2. Frontier-round protocol

Model the interview as a **design tree**: each open decision is a node,
and answering it may reveal child decisions that were not previously
askable (they only become well-formed once their parent is resolved —
e.g. "should exports be synchronous or background-queued?" gates
whether "what's the queue's retry policy?" is even a coherent
question).

- **Each round asks the whole currently-askable frontier** — every
  question that is well-formed given the answers gathered so far, not
  one question at a time and not a fixed-size batch, except, on a
  feature request, a pause that shows a `## 9` goal question or
  solutions menu, which carries no other question.
- **A settled answer pushes the frontier** — resolving a node may
  reveal new child questions, which join the NEXT round's frontier
  (never retroactively inserted into the round already in flight).
- **Done when the frontier is empty** — the interview ends the moment
  a round resolves with no new questions revealed, not after a fixed
  number of rounds.
- **Within a round, order most-plan-shaping first.** Put targeted
  disambiguation (the fork that changes which of two incompatible
  architectures gets built) ahead of nice-to-know polish questions
  (a copy tweak, a default value) — if the user invokes an escape verb
  mid-round (`## 6`), the highest-leverage questions have already been
  answered.
- **Confidence is a tie-break, not the order.** Among equally
  plan-shaping questions, escaped and `low`-confidence render before
  `medium`, before `high` — confidence never overrides plan-shaping
  order.

There is no numeric cap on frontier size, round count, or total
question count anywhere in this protocol — the frontier is exactly as
large as the design tree the request actually has, and the interview
runs exactly as many rounds as it takes to exhaust it.

## 3. Question format

Every question in a round renders as:

```
Q<n>. <Title>
<one or two lines of body — what the answer decides and why it matters>
  a) <option A> — + <upside> − <downside>
  b) <option B> — + <upside> − <downside>
  c) <option C, if a third distinct option exists> — + <upside> − <downside>
  (freeform also accepted)
Recommended: <letter> — <one-line rationale> [confidence: high|medium|low] [anchor: <ref>]
Flips if: <the one piece of evidence that would change the pick>
```

- **Numbered `Q<n>`, stable across rounds.** Once a question is
  assigned `Q3`, it keeps that id even across a redirect that changes
  scope elsewhere — this is the answer-sheet numbering rule that makes
  `answer: 3a` unambiguous (see `## 5`).
- **Lettered multiple-choice options where sensible**, but freeform is
  **always** accepted alongside the lettered options — a question that
  genuinely has no clean discrete options may skip the letters
  entirely and just ask in prose.
- **One `Recommended:` line per question**, one-line rationale. This is
  what makes the vague/non-committal answer path (`## 5`) and the
  `proceed` escape verb (`## 6`) well-defined: there is always a
  concrete default to fall back to.
- **Options carry their consequence.** Each lettered option names its
  upside and downside, one short clause each, on the axis where the
  options differ (the decision brief's named axes).
- **`Flips if:` names what would change the pick.** Required whenever
  the question recommends one of two or more options; omitted on
  `Recommended: none — genuinely open`.
- **`SUBJECTIVE —` marks a taste call.** When the user's taste decides,
  the title reads `Q<n>. SUBJECTIVE — <Title>` and the `Recommended:`
  line still carries the lean, tagged
  `[confidence: low] [anchor: taste: <why this lean>]` per the rubric,
  so `proceed` has a default.
- **A genuinely open fork with no defensible lean still carries the tag
  pair.** Write `Recommended: none — genuinely open [confidence: low]
[anchor: guess: firmer if <named evidence>]` rather than
  omitting the mandatory `[confidence: …] [anchor: …]` tags — the "no
  lean" case is a value, not an exemption from the format.
- The body's "what the answer decides and why it matters" line opens
  with the lens tag `(system)` / `(user)` / `(both)`.
- **The pick line shows its basis.** Every pick has exactly one basis,
  saved in the `[anchor: …]` tag in one of the spellings below and shown
  in chat as `(<level>, <basis>)` in the same words. The shared rubric
  below still decides the level; its `adjacent:`, `weighing:`, `user:`
  and `inference` forms are for plan questions. The basis is one path,
  one search with its result, or one phrase of about eight words;
  further reasons go in the rationale, and when several reads support a
  pick, name the decisive one. When the basis is a file, a similar case
  or a search with hits, the rationale states the fact found there in
  plain words ("the default is already sonnet"), never only a conclusion
  ("matches the convention"). Never cite a `.flow-tmp/` scratch file. A
  claim that something in the repo exists, is missing or matches needs a
  file or search basis. Write the basis only on the `Recommended:` line,
  so the manager's blind view drops it. Saving a round prints each open
  question's pick line in this form; paste those whole lines unchanged,
  without the `Q<n>` label line. When no save printed them (questions
  asked after planning, or a round shown again after a restart), copy
  the saved line and move its two tags into the ending, changing no
  words.

  | The pick rests on                | Level  | Basis, saved and shown                 |
  | -------------------------------- | ------ | -------------------------------------- |
  | a file that was read             | high   | `read bin/x.ts:62`                     |
  | a search                         | high   | `searched "retry" in bin/lib: 0 hits`  |
  | the owner's words                | high   | `you said "keep it short"`             |
  | a similar case, not the same one | medium | `similar case: bin/y.ts:10`            |
  | a trade-off                      | medium | `trade-off: lower risk`                |
  | taste                            | low    | `taste: short names`                   |
  | a guess                          | low    | `guess: firmer if the webhook retries` |

- **Every question renders under a category heading.** The frontier is
  grouped and rendered under whichever of these five named headings
  apply — a round need not use every heading, but every question that
  IS asked must sit under one of them:
  - **Intent/Goal** — what problem this solves, for whom.
  - **Desired behavior** — the concrete observable behavior once
    built.
  - **Non-goals** — what this explicitly does NOT need to do (scope
    fencing).
  - **Constraints & trade-offs** — performance, compatibility,
    security, or architectural constraints that shape the design.
  - **Quality bar** — the acceptance bar, including prose/voice/style
    expectations when the deliverable is skill prose or documentation
    (a plan to edit a `SKILL.md` or a `references/*.md` file has a
    Quality-bar question about voice/register at least as often as it
    has one about behavior).

  This taxonomy is not just a rendering scaffold — use it as the
  **coverage checklist** when composing each round's frontier: before
  finalizing a round, check whether an unasked, well-formed question
  exists under any of the five headings, not just the ones already
  populated.

<!-- flow-confidence-rubric:begin -->

**Confidence + stakes rubric.** Every unchecked `- [ ]` Open Questions entry carries a `**Stakes:**` sub-bullet, and every `**Recommended:**` line ends with `[confidence: <level>] [anchor: <ref>]`. The label is DERIVED from the anchor class — never asserted first and justified after.

- **`**Stakes:** <system|user|both> — <what degrades, for whom, if the default is wrong>`** — the lens is the only closed enum. Judge through one of two lenses: does the answer change value for the **system** (a bug fix, stability, performance, reliability) or for the **user** (a bug fix, visual appeal / UX, content)? A question that moves NEITHER is never asked: resolve it with the recommended answer, write it as a checked `- [x]` entry with `**Stakes:** none — resolved without asking` at the END of `## Open Questions`, and never put it on the answer sheet.
- **`high`** — a direct precedent the agent actually read and can cite: `[anchor: path[:line]]` (the same pattern, convention, or contract already in the repo), or a user statement `[anchor: user: "<quote>"]`. Checkable by opening the file.
- **`medium`** — a DIFFERENT anchor form from `high`, so form is the discriminant: `[anchor: adjacent: path[:line]]` (a related precedent, not the same pattern), or `[anchor: weighing: <factor> — <one line>]` with the factor from the closed list `convention | footprint | risk | reversibility | effort | symmetry`. A bare `path[:line]` on `medium` is a miss. A `weighing:` anchor weighs options; it never stands in for a claim about what exists in the repo (what is already built, used, or covered) — such a claim needs a read and a path anchor.
- **`low`** — `[anchor: inference — rises to <level> if <named evidence>]`: no in-repo anchor. When the decisive input is an unverifiable external fact, credentials/production access, or user taste, take the `**Needs user input:**` escape instead of tagging `low`. When the named evidence is a repo fact a bounded read (a `grep`, a targeted `Read`, a `--help`) can settle, do that read first and re-derive the label from what it shows — `low` is only for inputs no bounded read can settle. In an interview round, where every question needs a `Recommended:` default, a taste-decided question titles itself `SUBJECTIVE —` and tags its lean `[anchor: taste: <why this lean>]` with `[confidence: low]` instead of taking the escape; plan Open Questions keep the `**Needs user input:**` escape.

The label is derived from the anchor class, never asserted; a rationale whose only support is `likely`, `should be fine`, `standard practice`, `best practice`, or `probably` is a `low`. Plan-approval and gate messages show only `(high)` / `(medium)` / `(low)` in chat and their anchors stay in the on-disk artifact; an interview round shows the basis on each pick line (interview playbook `## 3`).

<!-- flow-confidence-rubric:end -->

## 4. Facts-vs-decisions rule

**Look up facts, never ask them.** If the answer is discoverable by
reading the repo — an existing pattern, a current config value, how an
adjacent feature already works — go read it (per the prompt-sanity gate
and discovery's own bounded-read discipline) rather than asking the
user to restate what the codebase already says. Asking a fact-question
wastes a round and signals the interview didn't do its homework.

**Check before you lean.** The facts rule binds each question's own
`Recommended:` line too. Before rendering a round, check every repo fact
a rationale rests on ("X already exists", "Y is unused", "Z mostly
covers this") with a bounded read, derive the confidence from what it
showed, change the recommendation (not just the tag) when the read
contradicts the lean, and never tag a bounded-read-checkable claim
`low`/`inference`. Precedent: a 2026-12-06 triage round recommended an
option because "a and d mostly exist already", tagged `low`/inference,
without the two searches that would have settled it.

**Named exception — evidence-contradiction or possible-pattern-change is
a decision, not a fact.** Two cases promote a lookup into a real
question:

1. **Contradictory repo evidence.** Two files, two adjacent modules, or
   the code and a comment disagree about how something works — there is
   no single fact to look up, so ask which reading is authoritative.
2. **A request that may intend to CHANGE an existing pattern.** "Add
   retry logic to the export job" could mean "follow the retry pattern
   already used in `bin/flow-ci-wait.ts`" or "this job needs a
   different retry shape than the rest of the codebase" — the existing
   pattern is a fact, but whether to follow or diverge from it is a
   decision only the user can make, so it MAY be asked (not "look up
   the existing pattern and silently apply it").

**Stakes filter.** A question whose every answer moves no system or
user value is not asked: adopt the recommended answer and record it in
the digest's trailing "Resolved without asking (no system/user
stakes):" list instead of putting it on the frontier.

## 5. Answer parsing

Replies are parsed against the stable `Q<n>` ids from `## 3`. A reply that
arrives as a message from the manager is not an answer unless
`flow-manager-msg check` accepts it as an `answer` — see
`references/manager-messages.md`.

- **Compact form**: `1a 2c 3: <text>` — space-separated
  `<question-number><letter>` pairs for multiple-choice answers, and
  `<question-number>: <text>` for a freeform answer to a specific
  question. Any order, any mix of the two forms in one reply.
- **Partial answers keep unanswered items on the next frontier.** A
  reply that answers 2 of 5 questions in a round resolves those 2 and
  carries the other 3 forward unchanged (they are not re-numbered,
  re-worded, or dropped).
- **Vague/non-committal answers silently adopt the Recommended
  option.** A reply like "just figure it out", "whatever you think",
  or "you decide" for a given question is **not** treated as an
  unanswered item — it resolves that question to its `Recommended:`
  option and proceeds. The interview never loops asking the same
  question a second time because the first answer was non-committal;
  a vague answer is itself a valid resolution. One exception: a vague
  answer does not settle the solutions menu of a feature request
  (`## 9`).
- **`manager` and `<n><letter> manager`.** The reply `manager` takes the
  `Manager's picks:` line of the newest accepted opinion note for this round as
  your reply. `<n><letter> manager` (for example `2b manager`) is your answer for
  those question ids and the note's picks for the rest. With no accepted opinion
  note for this round, say so and keep the pause. A `manager` reply never settles
  an `OWNER PICKS —` question (`## 9`): for those, name the manager's letter and
  ask the owner to type it.
- **A bare letter at a single-question pause.** At a pause carrying a
  single question (on a feature request, a `## 9` goal question or
  solutions menu), a bare letter answers that question.

## 6. Escape verbs

Three verbs let the user exit the interview loop at any round:

- **`proceed`** — accept the `Recommended:` option for every
  currently-open question (in the current round AND anywhere still
  open on the frontier) and end the interview immediately. Two
  exceptions on a feature request (`## 9`). At a goal question asked
  alone, `proceed` accepts the recommended reading and the solutions
  menu still follows, because its options do not exist until the goal is
  settled. At the solutions menu, `proceed` does not settle the
  solutions menu, which has no default; its pause carries no other
  question. `skip interview` skips both.
- **`skip interview`** — abandon the interview entirely for this
  pipeline run (equivalent to having passed `--no-interview` at
  launch) and continue with whatever context already exists.
- **`cancel`** — abandon the pipeline run itself, not just the
  interview (the ordinary pipeline-cancel semantics apply).

## 7. Persistence contract

The interview digest — every asked question, its resolution (explicit
answer, adopted recommendation, or still-open), and the category it
fell under — is persisted via:

```bash
flow-state-update --phase <triage-pending-interview|plan-pending-interview> --interview-stdin <<'EOF'
<digest>
EOF
```

At the ask-time write, each `still-open` question is written in the full `## 3`
shape (title, body, options, `Recommended:`, `Flips if:`, each of those lines on
one unwrapped line), and the goal reading goes on its own line starting
`Goal as I read it:`, so the manager can be shown the round without your picks.
A save at `triage-pending-interview` or `plan-pending-interview` prints the
finished pick lines to paste, and a `pick-lines:` note means add the basis and
save again before showing the round.

The digest also carries a trailing `Resolved without asking (no
system/user stakes):` list — the Stakes-filter items from `## 4` that
never reached the frontier.

`--interview-stdin` mirrors `--answer-stdin`'s byte-verbatim transport
(immune to shell expansion and a leading `--`) but writes
`state.interview` instead of `state.answer` (`bin/flow-state-update.ts`).
Each round's write REPLACES the prior digest with the union of settled
answers so far — the digest is always the full interview-to-date, not a
delta, so a resumed session (`triage-pending-interview` → step-1
re-entry, `plan-pending-interview` → step-3 re-entry via
`flow-resume-decide`) can re-render the whole battery from
`state.interview` alone without replaying prior turns.

## 8. Pause-output-contract slot templates

<!-- any new pause site below must reference pause-output-contract.md -->

Every interview round that ends a turn follows
`references/pause-output-contract.md` — the status heading plus the
labeled-slot grammar, never open prose, ≤12 lines with overflow behind
the artifact path when a battery runs long. The recommended slot
mapping for an interview round:

```
### ❓ A few questions before I start

**TLDR:** <what you asked for, in one line, and why these questions decide how it gets built>

**Needs attention:**
<category heading>
Q<n>. <Title>
<body>
  a) <option A> — + <upside> − <downside>
  b) <option B> — + <upside> − <downside>
Recommended: <letter> — <rationale> (high|medium|low, <basis>)
Flips if: <evidence>

(repeat per category / question)

**Next action:** Reply with your answers (e.g. `1a 2c 3: <text>`), or
say `proceed` to accept every recommendation, `skip interview` to
continue without answering, or `cancel` to stop the pipeline.
```

The `plan-pending-interview` battery (post-discovery, re-rendering
`.flow-tmp/interview-questions.md`) uses the identical shape with the
status heading `### ❓ A few questions before I plan this out` — the
slot grammar and escape-verb `**Next action:**` line are shared verbatim
between the two pause sites; only the heading text and the
`--phase`/artifact-source pointer differ.

A third pause site — the Step-3 blind method survey's method pause
(`references/blind-survey.md`, a SECOND, distinct use of
`plan-pending-interview`) — reuses the same slot grammar for its single
question:

```
### ❓ Both blind judges recommend a different method

**TLDR:** <what you asked for, in one line, and why the method choice decides how it gets built>

**Needs attention:**
Method — both blind judges independently recommended a different method
from the one you proposed:
- Judge A: "<its top recommendation's first sentence, verbatim>"
- Judge B: "<its top recommendation's first sentence, verbatim>"
Full before → after comparison: plan: <path to plan.md>#Method-selection

Q<n>. Adopt the plan's chosen method?
  a) adopt the plan's chosen method (recommended) — + <upside> − <downside>
  b) keep my method — + <upside> − <downside>
Recommended: a — <what the deciding evidence shows> (<level>, <basis>)
Flips if: <evidence that would change the pick>

**Next action:** Reply `answer: <n>a` to adopt the plan's method,
`<n>b` to keep yours, or freeform; `proceed` accepts the
recommendation; `cancel` stops the pipeline.
```

The method pick's basis is the file or search in the plan's
`## Method selection` that decided the method, never the plan or the survey
file; when that section names neither, use another honest form such as
`trade-off:`.

The status heading, slot grammar, and escape-verb `**Next action:**` line
are shared verbatim across all three pause sites; only the heading text,
the question body, and the `--phase`/artifact-source pointer differ. The
one exception is a feature request's solutions-menu pause (`## 9`
**Pause shape**), which uses its own heading, summary line and reply
line.

## 9. Goal reading and solutions menu

These open the step-1 interview so the owner, not the agent, settles
what is being solved and how much gets built. **Agents offer, the
owner chooses:** nothing the request did not ask for is built unless
the owner picks it.

**When they run.** A feature-intent request always gets both (`## 1`
Feature bright line). Any other request whose interview fires opens
with the goal question as Q1; the rest of that round holds only
questions whose answer does not depend on the reading picked, plus
a solution-fit alternative as Q2 when there is one. It has no
required solutions menu.

**Owner's label.** On a feature request, the title of every question
this section adds (the goal question, the solutions menu, the
one-solution confirmation) starts `OWNER PICKS —` in the digest
(`## 7`) only, never in the chat pause, and the pause that shows one
carries no other question. A manager's helper returns one decision for a whole round and keys on
that label to pass the round to the owner. Anything else still open
is asked in the round after the pick.

**One pause or two.** Apply the Stop rule's test to the request: can
you write two readings that would lead to different solution menus?

- **No — one pause (the common case).** The pause's `**TLDR:**` line
  reads `Goal as I read it: <goal>` and says that the reply may
  correct it; the solutions menu is its one question. If the reply
  corrects the goal, rebuild the menu from the corrected goal and
  ask once more.
- **Yes — two pauses.** Ask the goal question alone. The solutions
  menu is the next round, built from the settled goal.

This picks the shape of the pause, never whether to ask: the goal
reading is always shown and the menu is always asked. A wrong call
costs one redone menu.

**Goal question.** One question under **Intent/Goal** asking what the
owner is after. Its options are readings of the request:

- the literal reading, always;
- one or two step-ups: the same goal, one level further up the why
  ladder (Ladder Up in discovery-playbook.md);
- a different-direction reading, a goal that excludes the others,
  only when one genuinely exists. Never pad the menu.

Say which options are levels of one goal (pick one) and which are
different goals (may combine). Write every option in plain words:
the owner must be able to answer without knowing flow's vocabulary.
How much to build is not a goal option; it belongs to the solutions
menu. `Recommended:` is the reading step 1's goal-framing inferred.

**Stop rule.** The goal is settled when you can no longer write two
readings that would lead to different solution menus. A letter pick
settles it. After a freeform answer, restate the goal in one line
and ask again only if two such readings remain. Never loop until a
letter is picked.

**Solutions menu.** Built from the goal (the settled goal, or in the
one-pause shape the goal line above it), not from the request's
wording. One question under **Constraints & trade-offs** offering
two to four solutions, simplest first:

- each takes ONE line in this fixed shape, so every option shows
  what the finished system would contain in the same terms:
  `<letter>) <solution> — adds: <moving parts>; removes: <moving parts, or nothing>; build: small|medium|large; gives up <what>`.
  A moving part is something the finished system contains that
  someone has to run, answer, pay for or keep in mind. Every
  moving part is one of these kinds: a command, helper or agent;
  a pause or question put to the owner; saved state; a step or
  phase in a run; a model or paid call; a setting or flag;
  written rules agents follow, where each new skill, new
  reference file or new numbered section of rules is its own
  part and edits to existing rules together are one. A part
  that fits none is named under the closest kind, never left
  out. Name each with a count and a word or two, and leave out
  a kind the option does not change, so the line stays one
  line. A model call says how often it runs. A paid call, one
  that spends money beyond the existing subscriptions (a billed
  model call, a paid eval, cloud spend), also says about how
  much: `1 paid call (about $<amount>, once|every run)`.
  `build:` is one rough word for the one-time work of making the
  change. It is information for the owner and never the ceiling:
  a large build can leave a simpler system, and a small one can
  add a paid call. The lists are estimates: the question's title
  line names their basis once (what was read, or a precedent),
  because planning has not studied the code yet. The title's basis
  covers the part lists; the `Recommended:` line's basis covers only
  that line's own claim;
- the request as literally written is always on the menu, so
  what it adds sits beside what the simplest option adds;
- at least one uses a different mechanism from the one the request
  named, when a viable one exists (a solution-fit alternative is
  one source);
- `Recommended:` is the solution you judge best overall for the
  settled goal, weighed on user value, accuracy, cost to build and
  to run, upkeep, and risk (how hard it is to undo). It is not the
  smallest by default and not the largest. The simplest option is
  the baseline: when you recommend another, the `Recommended:`
  line says what the extra buys the owner and what it costs over
  the simplest; when two options are close, recommend the simpler.
  When it adds more moving parts than the request as written,
  the line says so. It always names what the recommendation
  leaves out.

**A pick is required.** The recommendation is information for the
owner, never a default. Only a pick settles the menu: a letter, or
the owner's own words naming what to build (restate them in one
line, with `adds:`, `removes:` and `build:` in the same form).
`proceed` and a vague reply do not: remind once, in one line that
names the letters, then leave the question open without asking
again until a pick, `skip interview` or `cancel` arrives. A
manager's `answer` never settles an `OWNER PICKS —` question; only
the owner's reply does.

**Pause shape.** The pause that shows the menu follows
`pause-output-contract.md` and uses the `## 8` slot grammar under the
heading `### ❓ Pick a solution before I plan this` (written here as a
code span so this section has no heading line of its own), with its
own summary and reply lines. `**TLDR:**` reads
`Goal as I read it: <goal> — reply with a correction if that is wrong`
(in the two-pause shape, `Goal: <the settled goal>`).
`**Needs attention:**` holds the
one question, with no category sub-heading and no stakes line: its
options, one line each, then `Recommended:` and `Flips if:`.
`**Next action:**` reads: Reply with a letter, or say in your own
words what to build; `skip interview` plans the request as written
with no ceiling; `cancel` stops the pipeline. It does not offer
`proceed`. Four options make eleven lines, inside the pause
contract's ceiling. An option line is long and may wrap on screen;
shorten it by wording, never by dropping `removes:` or `gives up`.

Skip the menu when you cannot name two materially different
solutions, and record it in the digest on a line of its own:
`Solutions round: skipped — one viable solution`. The pause then
shows the goal line and that one solution as a single question,
and `proceed` accepts it.

**What the pick binds.** Once the owner has picked, the digest
(`## 7`) opens with these four lines, each starting its own line:

```
GOAL: <the settled goal, one line>
CHOSEN SOLUTION: <the pick, in words> — adds: <as on its menu line>; removes: <as on its menu line>; build: <its word> — a ceiling: build this and add no other moving part
NOT CHOSEN: <each other option on the menu, with its adds, removes and build>
LEFT OPEN: <what the pick did not decide>
```

Never write the `CHOSEN SOLUTION:` line while the menu is still
open; an open menu is carried as `still-open`. A feature request's
frontier is not empty until the digest carries `CHOSEN SOLUTION:`
or the skipped line. Planning holds to the ceiling
(`discovery-instructions.md` `## 1.4`; step 3's Chosen-solution
ceiling), and the blind method survey does not run once the digest
carries `CHOSEN SOLUTION:` (`blind-survey.md` `## Gate`). When
`skip interview` ends the interview first, no ceiling exists and
planning proceeds on the request as written.
