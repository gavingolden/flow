# Gemini 4 Carbon (Medium) smoke record, 2026-11-12

This record decides which Google-plan steps default to Gemini 4 Carbon
(Medium) and which keep their previous Argon default. The machine-readable
twin is `carbon-4-smoke-2026-11.json`; a parity test in
`bin/lib/delegate-models.test.ts` keeps the code defaults in line with its
verdicts.

## What ran

One production-shaped call per Google-plan step, through
`docs/eval/argon-latency-probe/run.ts`, on Gemini 4 Carbon (Medium). Each
call used the step's real prompt shape. The probe ran under its own per-step
timeout cap (one review-lens attempt ran 1235 s, see below), not the
production limit; the verdicts below are judged
against `productionLimitsSec` in the JSON twin.

## Gate rule (fixed before the run)

A step passes when its call ran, returned a non-empty answer, had no denied
tool action, did not time out, and 3 x the answer time fits inside the
step's production limit. The refused-review re-run is judged from the Gemini
review call against its 180 s floor. That is a proxy, not the same thing:
the re-run uses the Claude-lens checklist prompt.

## Results

| Step                                                      | Wall seconds | Production limit | Verdict                                |
| --------------------------------------------------------- | ------------ | ---------------- | -------------------------------------- |
| Research gather                                           | 250.6        | 1200 s           | pass                                   |
| Survey judge A (blind survey)                             | 188.1        | 600 s            | pass                                   |
| PR intent guess                                           | 79.7         | 600 s            | pass                                   |
| Plan reviewer 1                                           | 284.8        | 900 s            | pass (3 x 284.8 = 854 s, within 900 s) |
| Gemini review lens                                        | 595.0        | 600 s            | fail (no headroom)                     |
| Refused-review re-run (proxy: review call vs 180 s floor) | 595.0        | 180 s floor      | fail                                   |

The first review-lens attempt timed out after 1235 s on a DNS error
(`no such host`, skip reason `agy-timeout`). It is kept under
`discardedAttempts` in the JSON and was re-run once; the table uses the re-run.

## Outcome

- Carbon Medium: research gather, survey judge A, PR intent guess, and plan
  reviewer 1. Reviewer 1 passes against its production limit raised from 13m
  (780 s) to 15m (900 s): 3 x 285 s = 854 s <= 900 s.
- Gemini review lens fails and keeps its previous default, Argon High (not
  Argon Medium). The owner prioritises review quality, and Argon's tiers tie on
  flow's fixtures, so dropping a tier was an unmeasured quality risk.
- Refused-review re-run fails and keeps Argon Medium.
- Research fact-check fallback stays GPT-OSS 120B (Medium).

## Limits of this evidence

This measures time and non-emptiness only, not answer quality, and n=1 per
step. A full Carbon evaluation (quality, both tiers) is planned as a separate pipeline. Argon
evidence stays in `argon-4-routing-2026-10.md`.

## Addendum, 2026-12-06: the Argon defaults are withdrawn

**Basis.** This is not a new measurement. `agy models`, run on 2026-12-06,
lists Gemini 4 Carbon (High) and (Medium) and no Argon variant, so the two
steps that kept Argon in the table above would fail with "model no longer
offered". It also no longer lists `GPT-OSS 120B (Medium)`, the research
fact-check fallback. The owner asked for the defaults to be moved and for
similar withdrawals to be covered in the same change. The JSON record beside
this file is left as written.

**New defaults.** Gemini review lens: Gemini 4 Carbon (High). Refused-review
re-run: Gemini 4 Carbon (Medium). Research fact-check fallback: Claude Sonnet
5.5 (Medium), which keeps the stand-in refuter a different vendor from the
Gemini gather pass. `WITHDRAWN_MODELS` in `bin/lib/delegate-models.ts` lists
the three names, and a test asserts no default is in it.

**Per-step limit rule (the owner's decision).** A step's default limit rises
above today's value only where a recorded successful call would be cut by it;
otherwise today's value stays. The limit that rule gives each step, with the
production telemetry it rests on (`delegate.call` events, successful calls
only):

| Step (config key)                          | Default   | Basis                                                                            |
| ------------------------------------------ | --------- | -------------------------------------------------------------------------------- |
| Review lens (`reviewLens`)                 | 20m       | Carbon High median 501 s, slowest 882 s, n=30; 10m (600 s) would cut the slowest |
| Refused-review re-run (`lensReroute`)      | 20m       | Carbon Medium review-shaped median 468 s, slowest 1127 s, n=27                   |
| Intent guess (`intentGuess`)               | 10m       | slowest 173 s, n=61                                                              |
| Plan reviewers (`planReview`, `...Second`) | 15m / 15m | slowest successes 556 s / 358 s; reviewer 1's four timeouts were stall-shaped    |
| Survey judges (`blindSurvey`, `...Second`) | 10m / 6m  | slowest 483 s / 73 s                                                             |
| Delegated Claude lenses (`claudeLenses`)   | 8m        | slowest 288 s, 0 timeouts in 108                                                 |
| Research (`research.timeout`)              | 20m       | slowest 709 s                                                                    |

**What is not applied.** The committed rule above (3 x the answer time must fit
the limit) is not applied to the plan reviewers: it would raise reviewer 1 for
calls that stalled rather than ran long. The 60m bound on `delegate.timeouts.*`
and `research.timeout` amends the rule's 20m cap for owner-set values only; no
default is above 20m.

**Reproduce the numbers.** Run this against `~/.flow/telemetry/events.jsonl`
and read the row for each step's `task` and `model`:

```sh
jq -rs '[.[] | select(.event=="delegate.call" and .attrs.ran==true and .attrs.duration_ms!=null)]
  | group_by([.attrs.task, .attrs.model])
  | map({task: .[0].attrs.task, model: .[0].attrs.model, n: length,
         medianSec: (map(.attrs.duration_ms) | sort | .[length/2|floor] / 1000 | floor),
         slowestSec: (map(.attrs.duration_ms) | max / 1000 | floor)})
  | .[] | [.task, .model, .n, .medianSec, .slowestSec] | @tsv' ~/.flow/telemetry/events.jsonl
```
