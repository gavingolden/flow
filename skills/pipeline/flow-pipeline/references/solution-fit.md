# Solution fit — surfacing a better mechanism than the one requested

Full contract for the Step 1 solution-fit check in
`skills/pipeline/flow-pipeline/SKILL.md`. It runs right after the
ultimate-goal line (the Ladder Up move from
`skills/pipeline/flow-product-planning/references/discovery-playbook.md`)
and applies that playbook's **Challenge** (simpler alternative) and
**Connect** (relate to existing code) techniques to the request's named
mechanism. It adds no phase, no state field, and no spawn.

## When a case exists

A **case** exists only when the request's named mechanism (the file,
flag, helper, or approach it prescribes) may not serve the ultimate goal
you just inferred, and a bounded read shows why. No case, no output —
say nothing.

Bounded reads: the recipes in `references/prompt-sanity.md`, at most 3
files, at most 60 lines each.

## The chat line

State exactly one line, in plain user terms:

`Solution fit: <the request's named mechanism> may not serve <ultimate goal> — <what the user would gain or lose, in plain terms>`

The supporting `path:line` evidence never goes in the chat line; it goes
to the interview digest or the `SOLUTION-FIT:` line below.

## Confident vs. not confident

**Confident** if and only if the case cites a `path:line` or a zero-hit
grep AND names a concrete alternative.

- **Confident:** hold the alternative for the intent interview, per
  [interview-playbook.md](interview-playbook.md) `## 9`. On a feature
  request it is one option on the solutions menu, never the seed of Q1.
  On any other request it is asked as Q2, beside the goal question,
  using the grammar in `## 3` (the template below, numbered Q2):

  ```
  Q2. <Title>
  <what the answer decides and why it matters>
    a) <the concrete alternative> — + <upside> − <downside>
    b) as requested — + <upside> − <downside>
    (freeform also accepted)
  Recommended: a — <rationale> [confidence: high] [anchor: <read path:line, or searched "<pattern>" in <where>: 0 hits>]
  Flips if: <the one piece of evidence that would change the pick>
  ```

  Chat renders the pick line in the interview playbook `## 3` form,
  `(<level>, <basis>)`. This fires the interview even under the expert-specified carve-out
  (see interview-playbook.md `**Solution-fit override.**`). When
  `state.interviewMode` is `skip`, degrade to the `SOLUTION-FIT:` thread
  line below instead.

- **Not confident:** append `SOLUTION-FIT: <one-line case>` to the
  ultimate-goal line in the `/flow-product-planning` invocation. Discovery
  treats it as Case-against input under `## Request vetting`. Omit the
  line when there is no case.
