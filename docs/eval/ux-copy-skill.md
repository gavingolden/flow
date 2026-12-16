# ux-copy-skill — eval result

Recorded 2026-12-16, `sonnet` / effort `medium`, `--runs 3 --concurrency 2`. The reader grader runs on `haiku`.

Condition met: no (eval invalid: only 1 of 4 scenarios discriminating, since the before arm already passed s1–s3; the after arm passed every gate in 3/3 runs on all four)
Reader grader: uncalibrated (haiku ran; known-bad 2/3 failed, round-3 dialog passed)
Skill read: 12/12 after-arm runs (s2 copy-only request: 3/3)

The skill was read in every after-arm run, including the copy-only rewrite request, so the description fires. The after arm wrote copy that passed every rule check in all 12 runs. The pre-registered contrast could not be tested, though. Today's flow (the before arm) already passed the s1, s2 and s3 rule checks, which leaves s4 as the only scenario that tells the arms apart. The plan required at least 3. A post-hoc look at the before arm's dialogs (below) shows that two of the rule checks are too narrow to catch failures the before arm did reproduce. That reading was not pre-registered, and it does not change the condition.

## Arms

| Arm    | Plugin tree              | Eval files                                    |
| ------ | ------------------------ | --------------------------------------------- |
| before | `2565d534` (merge base)  | this branch's `evals/ux-copy-skill/` overlaid |
| after  | `b61d0143` (this branch) | as committed                                  |

The before tree was a detached checkout of the merge base with this branch's suite copied in, so both arms ran the same graders, as in [`system-design-defaults.md`](system-design-defaults.md). Nothing in the eval changed between the arms.

## Results

Runs passing every gate, out of 3:

| Scenario                            | before                     | after | Discriminating |
| ----------------------------------- | -------------------------- | ----- | -------------- |
| s1-two-quotas (follow dialog)       | 3/3                        | 3/3   | no             |
| s2-refollow (copy-only rewrite)     | 3/3                        | 3/3   | no             |
| s3-mechanics (no-report panel line) | 3/3                        | 3/3   | no             |
| s4-restated-got-it (30-day rule)    | 0/3 (`rule-once` each run) | 3/3   | yes            |

Cost: before $1.22, after $1.41 (12 runs each). The after arm took about 2 more turns per run, reading the skill.

Reader grader (non-gating, uncalibrated), runs where every question was answered right: before 7/12, after 11/12. On s2 it was 0/3 before and 2/3 after.

R8 (waiting and failed states): unmeasured by this eval

## Reader calibration

The reader prompt was written before calibration and has not changed since (`calibration/result.json` records its SHA-256). Expected: fail the three known-bad PR 1311 dialogs (items 1–3), pass the owner's round-3 dialog (item 5). Item 4 is reported only.

- **First run:** items 1–3 failed as expected, but the round-3 dialog failed too. Every read of it answered "not stated" to "how many monthly reads does following use". R1 keeps a resource the click does not charge out of the dialog, so a dialog that follows R1 cannot state that number. The grader now counts "not stated" as right when the click charges no reads, and was recalibrated once.
- **Second run:** the round-3 dialog passed, but the reader now read the two-quota dialog (item 1) correctly, so it no longer fails a known-bad item. Per the pre-registered rule, the reader graders were set to non-gating before either arm ran.

Calibration items 2 and 4 were first paraphrased by the coding agent. Before calibration they were replaced with econ-data's exact strings (re-follow line at `d70b3e8b`, Got-it dialog at `d70b3e8b^`).

## Post-hoc: grader coverage (not pre-registered)

Read from each run's `assistant-text.txt`:

- **s1:** 2 of 3 before-arm dialogs name reads ("Following doesn't use your monthly report reads"), which R1 forbids. `one-cost` missed them because its reads pattern does not allow a word between "monthly" and "reads". No after-arm dialog names reads.
- **s2:** all 3 before-arm dialogs reproduce failure 2's framing in new words ("you still have its slot", "it still has its slot"; one run also adds "8 of 10 slots left" on a page whose meter counts slots used). `no-contradiction` matches only "still yours". The after-arm dialogs state the meter instead ("You've used 2 of 10 slots. This won't use another one.") or act at once with an Undo notice.

With both patterns widened, s1 and s2 would likely discriminate, which would make 3 of 4. A re-recording with corrected graders would test that.

On 2026-12-16 the PR review corrected these grader defects after the recording: `mechanics` checked only the first banned word per sentence, `buttons` passed two confirms with no dismiss and failed one-word titles such as "Follow?", `renderState` accepted a non-array `body` and attached the slots meter to the no-report panel, and `one-cost` carried an unreachable noun-count branch. The recorded pass counts above (and `before/report.json`, `after/report.json`) came from the earlier graders; a re-recording would use the corrected ones.
