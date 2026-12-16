---
name: flow-ux-copy
description: >-
  Write or reword product copy a stranger reads right on first read. TRIGGER on
  "reword this dialog", "make this copy plainer", "this dialog is confusing",
  "what should this button say", "write the error message", "empty state
  copy", "add a confirm dialog", "quota or limit line", "waiting or status
  line". SKIP layout, hierarchy and state judgment (flow-ui-ux).
---

# Goal

Make every dialog, button, quota, empty, error and waiting string answer the reader's own questions (what does this click do, what does it cost, what do I have now) in words they would use, so a stranger reading it once acts correctly. Copy that restates itself, counts two quotas at once or narrates the system's work reads as confident and still misleads. These rules are the checks that catch that before the owner has to.

# When to Use

- A request rewords or plans a dialog, button, toast, quota or limit line, empty state, error message or waiting/status line.
- A task builds a UI that carries such strings, even when the request never says "copy".
- `/flow-new-feature` lists this skill's path in an edit-set entry's `skill_docs` because the entry touches a UI or copy file.

# When NOT to Use

- Layout, visual hierarchy, spacing and component-state judgment (including whether a confirm should exist at all) — defer to `flow-ui-ux`.
- Framework mechanics that render the words — defer to the stack skills (`svelte`, `tailwind-shadcn`).
- Whether a quota or pricing model should exist — that is the owner's call; note it, do not decide it.

# Context

- [references/rules.md](references/rules.md): one fail and one pass example per rule, the mechanics-vs-outcomes table, and the sources. Read on demand, not up front.
- A repo may carry `.flow/copy-glossary.md`: its product nouns, counting directions and banned terms. Four lines is enough: `## Nouns` (name, meaning), `## Counting` (per quota: `used` or `remaining`), `## Never say`, `## Notes`. No schema.

# Instructions

The rules, in the order a reader trips on them. R1-R3 are house rules from a real owner review (econ-data PR 1311); R4-R8 follow published guidance (see the reference).

<!-- prettier-ignore -->
| Id | Rule | Check |
|---|---|---|
| R1 | One decision, one cost per click: name only what this click charges, with its own noun and the same format. An allowance spent later by a separate action belongs on that action's control, not here. | count resource nouns tied to the primary action |
| R2 | One counting direction per quota, matching the persistent meter (`used` or `remaining`). | quota strings use the meter's direction |
| R3 | Ground numbers in the reader's state: current value, then the change ("You've used 2 of 10 slots. Following uses 1."). | every count has a denominator and a starting point |
| R4 | Say each fact once; the body never restates the title. | no fact repeats across title, body, caption, buttons |
| R5 | A decision dialog has one confirm and one dismiss; the confirm label is the title's verb ("Follow AAPL?" then "Follow"). | button count and verb match |
| R6 | Confirm only costly or irreversible actions, naming the consequence and how to undo it; otherwise act and offer Undo. | a dialog exists only for costly or irreversible actions |
| R7 | Outcome, not mechanics: say what the reader gets, when and at what cost, never the system's process, parts, vendors, data sources or internal stage and object names. | no system-work term; no clause with the system as actor |
| R8 | Waiting and failed states describe the reader's state: what they have now, when that changes (a time, or "no estimate"), whether they must act, what they keep or lose. Never "ready" before it is, never a promise the code does not keep. | each such string carries a time-or-no-estimate phrase and an act-or-nothing-to-do clause |

## Carve-outs

- A verb naming the reader's own action on a control they press stays: beside a "Generate report" button, "Generating uses 1 of your 3 free reads" is a product verb (the glossary decides).
- A disclosure the reader needs to judge the content (written by AI, data from a named third party) stays, in a disclaimer, not in action copy.

## Translation procedure

Run per string after the facts are written:

1. Strike every clause whose subject is the system's work.
2. Answer from the facts: what do I have now; what will I have, and when; what does it cost me or what must I do.
3. Keep a struck clause only if it was the sole carrier of one answer, rewritten as that answer.
4. Check each remaining noun against the never-say list below and the glossary's `## Never say`.

## Never say (any product)

Where it names the system's own work, not the reader's: server, database, backend, API, job, queue, worker, pipeline, cache, batch, sync, poll, model, LLM, prompt, run, stage, retry or tries. Also any internal stage or object name from the code.

## Working order

1. Read `.flow/copy-glossary.md` if present. When absent, take nouns and counting direction from the surface's existing meter and labels; propose a glossary only as a note, never commit one.
2. Decide whether this is a dialog at all (R6). When a task contract or type signature requires a dialog, keep the contracted interface and state the cost the code charges (zero only when it charges nothing), without contradicting the meter; when the action is free and easily undone, also note the Undo alternative.
3. Write the facts from the code before any wording: what the click charges, the current state with its denominator, the undo rule, the waiting and failed states. Never invent a number.
4. Draft the whole surface from scratch, not line by line. Exception: text the owner quotes with an explicit "verbatim", "exact words" or "use this exact string" stays as given (a casual phrasing, or a string drafted in a plan, is intent to translate); when it breaks a rule, note the rule id and an alternative.
5. Check R1-R8 and run the translation procedure on every string.
6. Self-check by quoting the exact words in the draft that answer each question. A decision: "what does this click do", "what does it cost", "what does the meter read after", "can I undo it". A status line: "what do I have now", "when does it change", "must I act". A question with no quotable words, or two strings answering it differently, fails; rewrite that part. Answering from the code you just read does not count.
7. When explaining the costs or exceptions takes more than two sentences, note it as a question about the product model, not a wording fix.

## Where notes go

When you own the PR description, put notes there. When running as `/flow-coder`'s edit-applier, put them in `coder-result.json`'s `anti_patterns_found`, so they reach the PR. A kept owner-verbatim string that breaks a rule is recorded there as a conformance deviation (the same treatment as a `DESIGN_CONTEXT` deviation in `flow-coder-instructions`), not a fix-now defect, and is not rewritten.

# Verification

- Every string passed R1-R8 and the translation procedure.
- Each self-check question has quoted words in the draft that answer it.
- No number, time or promise appears that the code does not back.

# Constraints

- NEVER name a second resource in a dialog whose click does not charge it.
- NEVER describe the system's work where an outcome statement says the same.
- NEVER commit a glossary; propose one as a note.
- NEVER quote a source's text; name it and paraphrase the rule.
