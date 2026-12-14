# Discovery Step 1.5 research procedure (read only when research fires)

When `RESEARCH_ON` is `true` (or `FORCE_RESEARCH` is `true`), also resolve the four **optional budget overrides** from the same `.research` object before building the manifest in (c). Each is **tolerant by construction with one twist over the boolean read in discovery-instructions.md Step 1.5 (a)**: an absent key silently takes its v1 default; a key that is **present but the wrong JSON type emits a loud `stderr` warning and then falls back to the default** — it never throws and never aborts the pass (a config typo must degrade to a warning, mirroring the `allSkipped` graceful-skip discipline — research never blocks planning). A bare `// default` is **insufficient** because it only defaults on `null`/missing, not on a present wrong-type value, so each read type-guards explicitly:

```bash
CFG=~/.flow/config.json

# Module precheck FIRST: a deselected `research` module prunes flow-research-run
# (and every other research helper) from PATH, so no model lookup may run before it.
flow-module-status --check research || RESEARCH_MODULE_INACTIVE=1

# Tolerant per-key read. $1=key $2=expected-jq-type $3=default.
# absent -> silent default; present-but-wrong-type -> loud stderr warning + default;
# missing/malformed config file -> default. Never throws, never aborts.
read_budget() {
  local raw
  raw=$(jq -r "
    if (.research.$1) == null then \"__ABSENT__\"
    elif (.research.$1 | type) == \"$2\" then (.research.$1 | tostring)
    else \"__INVALID__\" end" "$CFG" 2>/dev/null) || raw="__ABSENT__"
  if [ "$raw" = "__ABSENT__" ] || [ -z "$raw" ]; then
    printf '%s' "$3"
  elif [ "$raw" = "__INVALID__" ]; then
    printf 'warn: research.%s is present but not a %s; using default %s\n' "$1" "$2" "$3" >&2
    printf '%s' "$3"
  else
    printf '%s' "$raw"
  fi
}

RESEARCH_MAX_CALLS=$(read_budget maxCalls number 12)
RESEARCH_TIMEOUT=$(read_budget timeout string "20m")

# Models come from ONE helper, so the config keys, built-in defaults and the
# cross-model diversity guard (the REFUTE entry must run on a DIFFERENT model
# from GATHER) live in flow-research-run, not in this prose.
if [ -z "${RESEARCH_MODULE_INACTIVE:-}" ]; then
  MODELS=$(flow-research-run --print-models --config "$CFG") || MODELS=""
  RESEARCH_MODEL=$(printf '%s' "$MODELS" | jq -r '.gather // empty' 2>/dev/null) || RESEARCH_MODEL=""
  RESEARCH_REFUTE_MODEL=$(printf '%s' "$MODELS" | jq -r '.refute // empty' 2>/dev/null) || RESEARCH_REFUTE_MODEL=""
  if [ -z "$RESEARCH_MODEL" ] || [ -z "$RESEARCH_REFUTE_MODEL" ]; then
    RESEARCH_MODEL_LOOKUP_FAILED=1
  fi
  # The validated limit (1m-60m, the same bounds `flow config models` shows). A helper on PATH
  # that predates --print-timeout fails here, so the raw read above stands.
  VALIDATED_TIMEOUT=$(flow-research-run --print-timeout --config "$CFG" 2>/dev/null) || VALIDATED_TIMEOUT=""
  [ -n "$VALIDATED_TIMEOUT" ] && RESEARCH_TIMEOUT="$VALIDATED_TIMEOUT"
fi
printf 'RESEARCH_MAX_CALLS=%s\nRESEARCH_TIMEOUT=%s\nRESEARCH_MODEL=%s\nRESEARCH_REFUTE_MODEL=%s\nRESEARCH_MODEL_LOOKUP_FAILED=%s\n' "${RESEARCH_MAX_CALLS:-12}" "${RESEARCH_TIMEOUT:-20m}" "${RESEARCH_MODEL:-}" "${RESEARCH_REFUTE_MODEL:-}" "${RESEARCH_MODEL_LOOKUP_FAILED:-0}"
```

The four resolved variables — `RESEARCH_MAX_CALLS` (from `research.maxCalls`, default `12`), `RESEARCH_TIMEOUT` (from `research.timeout`, default `20m`, validated to 1m-60m by `flow-research-run --print-timeout`), `RESEARCH_MODEL` (the gather model) and `RESEARCH_REFUTE_MODEL` (the refute model) — are printed by the block's last line (shell variables do not survive to later Bash calls, so copy the printed values into the manifest and branch on the printed `RESEARCH_MODEL_LOOKUP_FAILED`); they are threaded into the manifest and the `flow-delegate-fanout` invocation in (c). `--concurrency` stays pinned at `4` (not operator-tunable — it is load-bearing in the runtime-ceiling arithmetic). The two budget defaults are frozen by `bin/flow-research-budget-lint.test.ts`, which also asserts the `flow-research-run --print-models` call and that this file names no model, and goes red if an edit drops a default or breaks the tolerant-fallback contract. The two models come from `flow-research-run --print-models`: the gather model from the legacy `research.model` key or `delegate.models.researchGather`, the refute model from `research.refuteModel` or `delegate.models.researchRefute`, each falling back to the built-in default that `flow config` prints. When the lookup fails or prints nothing (`RESEARCH_MODEL_LOOKUP_FAILED`), take the graceful-skip path in (e) with reason `research-model-lookup-failed`, distinct from `research-deselected`.

**(c) Run the bounded research by driving `flow-delegate-fanout` directly (Bash).** You deliberately do **NOT** load `/flow-research` via the `Skill` tool (its default budget suits an interactive caller; see the HARD INVARIANT). Instead, `Read` the `/flow-research` procedure for the recipe — it is on disk globally at `~/.flow/claude-home/.claude/skills/universal/flow-research/SKILL.md` (the gather→refute→synthesize shape, the cap discipline) — and run the fan-out yourself.

**Module precheck (the first line of the bash block above, before model resolution and before the cache read below).** A deselected `research` module means every helper this step touches — `flow-research-run`, `flow-research-cache`, `flow-delegate-fanout`, `flow-delegate` — was pruned from PATH entirely, so the probe runs first, by bare PATH name, and model resolution is skipped when it trips.

When `$RESEARCH_MODULE_INACTIVE` is set, the helper already emitted the named notice to stderr — skip the fan-out (and the cache read) entirely and take the SAME graceful-skip path as (e), reusing its machinery rather than inventing a new one: write `research-status.json` with `"reason": "research-deselected"` (extending the (e)/Visibility-note reason enum in discovery-instructions.md Step 1.5) and the SAME `> [!NOTE]` visibility-note write, naming the deselected module in place of the agy-unavailable reason text. Then proceed to step 2 unchanged.

**Cache-read first (before building the manifest).** A prior identical run may already have synthesized this exact question, so check the host-wide research cache before paying for a fresh fan-out. Run it by **bare PATH name** via Bash — exactly like the `jq` and `flow-delegate-fanout` invocations above, NOT a `bin/lib` import (Step 1.5 runs in the consumer/target worktree where flow's `bin/lib` is absent):

```bash
CACHED_SYNTHESIS=$(flow-research-cache get --question "<the sharp question from 1.5(b)>" 2>/dev/null) && CACHE_HIT=true || CACHE_HIT=false
```

The cache key is the **normalized** sharp question (lowercase / trim / collapse-whitespace → SHA-256), so a same-scope redirect or a crash-resume forms the same question → same key → **hit**, while a scope-changing redirect forms a NEW question → new key → **miss** → re-research. The cache is host-wide at `~/.flow/research-cache/` with a default 48h TTL. Discovery keys on the **bare** normalized question; direct `/flow-research` invocations share the same cache under a **distinct namespaced keyspace** (the direct path's namespace prefix), so the two paths don't serve each other the wrong-shaped artifact (discovery's bounded plan summary vs. direct's full cited report). That isolation is by construction, not an absolute key-collision impossibility — a collision would require a discovery question that itself began with the direct path's namespace prefix, which discovery never composes.

- **On exit 0 (hit):** the cached synthesis is now captured in `$CACHED_SYNTHESIS` (printed to stdout by the `get`). Reuse `$CACHED_SYNTHESIS` as the research prior context and **SKIP the entire fan-out below AND the 1.5(d) synthesis** — fold it directly into your plan per the (d) constraints (confidence labels intact, refuted claims → risks, no raw artifacts).
- **On any NON-ZERO exit (miss / stale / corrupt — exit 3, or even a 2 from a wiring bug):** `$CACHED_SYNTHESIS` is empty; treat it as a **graceful miss** and run the fan-out live exactly as below. The `get` must NEVER error the discovery run — branch on the cache miss and proceed.

When you take the live path (cache miss), build the manifest and run the fan-out:

1. Build a small manifest JSON file with THREE entries: a GATHER entry on the resolved gather model `$RESEARCH_MODEL` (agy has native Google web search — instruct it to return cited source URLs) asking your sharp question; an adversarial REFUTE entry on the resolved `$RESEARCH_REFUTE_MODEL` (the cross-model guard inside `flow-research-run --print-models` keeps it a **different** variant from gather) that checks the gathered claim; and a third `refute-approach` entry, also on `$RESEARCH_REFUTE_MODEL`, prompted to find evidence that the user's CHOSEN APPROACH (not just the gathered claim) fails or is worse than the obvious alternative — its artifact feeds the `## Request vetting` `- **Case against:**` line (see the "Request vetting" sub-section, step 5) as a bonus grounding source on top of in-repo anchors. Each entry's shape is `{ "task": "...", "model": "...", "prompt": "...", "timeout": "...", "skipPermissions": true, "outputFormat": "json" }` — **set every entry's `model` to the resolved gather/refute variant, every entry's `timeout` to the resolved `$RESEARCH_TIMEOUT` (default `"20m"`), and every entry's `skipPermissions` to `true` with `outputFormat` set to `"json"`**. **Do NOT set `addDirs` on any entry** — omitting it is what keeps the auto-approval grant bounded to agy's own tools (no workspace directory reachable); `outputFormat: "json"` makes a refused tool nameable via the envelope's `deniedActions` (see the rationale below). Three entries at `--concurrency 4` still fit in ONE wave, so the runtime-ceiling arithmetic below is unaffected.
2. Launch the fan-out **detached** and wait on its `--out` file. A sub-agent gets no wake-up notifications, so you wait in the **foreground**, one bounded call at a time (each ≤ 9 minutes, Bash `timeout: 600000`), never one call that holds the whole run. Shell variables do not survive between Bash calls, so the pid and start time live in files next to `<out.json>`:

   Launch (one Bash call):

   ```bash
   rm -f <out.json>
   date +%s > <out.json>.start
   PID=$(flow-spawn --detach --stdout <log> --stderr <err> -- flow-delegate-fanout --manifest <file> --max-calls "$RESEARCH_MAX_CALLS" --concurrency 4 --out <out.json> --default-entry-timeout "$RESEARCH_TIMEOUT")
   echo "$PID" > <out.json>.pid
   ```

   Wait (re-run this Bash call, with the Bash tool's `timeout` set to `600000`, until it ends the wait):

   ```bash
   PID=$(cat <out.json>.pid)
   flow-plan-review-wait <out.json> --complete-line --pid "$PID" --max-sec 540
   echo "elapsed: $(( $(date +%s) - $(cat <out.json>.start) ))s"
   ```

   (`$RESEARCH_MAX_CALLS` defaults to `12`; `$RESEARCH_TIMEOUT` defaults to `20m`; `--concurrency` stays pinned at `4`.) The `rm -f` is load-bearing: a stale `<out.json>` from an earlier pass would satisfy the waiter instantly. The fan-out writes `--out` through a temp file and a rename and ends it with a newline, so `--complete-line` never sees a half-written aggregate. Re-run the wait call (it re-reads the saved pid) whenever it returns without a `"outcome":"complete"` line, until the file is complete, the process is gone (`"outcome":"process-exited-without-result"` — take the graceful skip in (e)), or the **give-up time** passes: one wave × the research limit + 5 minutes of slack, measured from the saved start time (the `elapsed:` line). On give-up, kill the fan-out's process group (`kill -- -"$(cat <out.json>.pid)"`; `$PID` is unset in a later Bash call) and take the graceful skip in (e) with reason `agy-unavailable` (the visibility note names the timeout in plain language).

3. **The fan-out's own result is the agy-availability check — no separate probe.** If the aggregate is `allSkipped: true` (every entry `ran: false` with `skipReason: agy-not-found` / `agy-not-authenticated`), agy is unavailable: take the graceful skip in (e). Otherwise read the per-entry artifacts under `<out-dir>/artifacts/` and synthesize the report yourself (d). A non-`allSkipped` aggregate carrying any `ran: false` entry is folded into the plan as a named limitation (in plain language), never read as an absence of findings.

**Budget is config-tunable within a HARD runtime ceiling:** `--max-calls` (the resolved `$RESEARCH_MAX_CALLS`, default `12`) is a real `flow-delegate-fanout` flag that hard-caps the total call count; the per-call timeout is the per-manifest-entry `timeout` field (the resolved `$RESEARCH_TIMEOUT`, default `"20m"`) you set on every entry. `--default-entry-timeout "$RESEARCH_TIMEOUT"` is the fanout-level **backstop** that HARD-enforces that per-call cap: any entry that omits its own `timeout` is dispatched with the resolved `$RESEARCH_TIMEOUT` instead of silently falling back to agy's 5-minute default. You SHOULD still set `timeout` on every manifest entry yourself — a per-entry `timeout` always wins over the flag, and being explicit keeps the manifest self-documenting; the flag is the safety net for when an entry forgets it. (Note: per-entry `--timeout` is **not** a `flow-delegate-fanout` flag — its parser rejects unknown flags — so the per-call cap lives only in the per-manifest-entry `timeout` field; `--default-entry-timeout` is the fanout-level default for that field, not a per-entry override.) An operator may override `maxCalls`, `timeout`, `model`, and `refuteModel` via `~/.flow/config.json` (resolved in (a)); `--concurrency` stays pinned at `4` and is **not** tunable, because it is load-bearing in the runtime-ceiling arithmetic below.

_Runtime-ceiling rationale._ You are a **one-shot Task sub-agent with no yield/resume** and no wake-up notifications, so the detached fan-out is awaited by re-running the waiter in the foreground, in ≤ 9-minute steps — the run is never held inside one tool call, and the old "must finish inside ~10 minutes of sub-agent wall-clock" ceiling no longer bounds the research limit. The runtime is **one wave × the research limit, waited in ≤ 9-minute steps**: the three manifest entries fit one wave at `--concurrency 4`, so the worst case is `ceil(entries / concurrency) × timeout` = one `$RESEARCH_TIMEOUT` (20 minutes by default), and the give-up time adds 5 minutes of slack for the helper's own startup. The fan-out's own `--max-calls` still hard-caps the call count, and the per-entry `timeout` stays the load-bearing per-call cap (at agy's 5-minute default an entry could run shorter than a slow search needs). Evidence that sub-agents survive this: in the pipeline that raised the limit, two discovery sub-agents ran 16.5 and 9.6 minutes to completion. **Advisory (now that `maxCalls`/`timeout` are tunable):** raising `research.timeout` lengthens every pipeline that reaches this step by up to that much; keep it to what a gather actually needs (`flow-research-run`'s sizing rule in `docs/eval/argon-latency-probe/README.md`) — this is advisory, not enforced (there is no executable parser to validate it, by design).

**(d) Synthesize, then fold a bounded, confidence-labeled findings summary into your prior context.** Read the fan-out's per-entry artifacts (the gather's cited findings + the refute's adversarial check, under `<out-dir>/artifacts/`). Each artifact is now a `--output-format json` envelope, not raw prose — before synthesizing, unwrap it: prefer `structured_output` when present, else `response`, else (only if the file fails to parse as JSON) fall back to the raw artifact text. Check `denied_actions` on each envelope too — a non-empty list means agy refused a tool and the entry may carry little or no usable content; fold that into the plan as a named limitation (see the fan-out-result step above), never silently read as "nothing was found." Once unwrapped, synthesize a confidence-ranked summary yourself, and fold a **bounded** version into your discovery reasoning — and, where load-bearing, surface a short **"Research findings (prior context)"** note in `plan.md`. Constraints on what enters the plan:

- **Each finding carries its confidence label (high/medium/low) INTACT.** Never flatten the gathered confidence ranking into false certainty.
- **Refuted, contested, or low-confidence claims become RISKS or open questions — NEVER firm plan assumptions or decisions.** This is the uncertainty-laundering guard: a gathered-but-shaky claim must not become a load-bearing decision.
- **Never paste raw per-source artifacts or full-length quotes into `plan.md`.** Only the bounded summary — bound your own synthesis (top-N ranked claims, capped quotes, no raw pages), exactly as the `/flow-research` procedure you read prescribes.

**Cache-write (after the synthesis is produced).** Persist the bounded synthesis so the next identical re-run (same-scope redirect / crash-resume) hits and skips the fan-out. Write the synthesis to a file and store it by **bare PATH name** under the SAME normalized sharp question used for the read in (c):

```bash
flow-research-cache put --question "<the same sharp question from 1.5(b)>" --synthesis-file <synthesis-file>
```

(or pipe the synthesis via `--synthesis -`). This is a no-op on the cache-hit path — you only reach (d) on a miss. The `put` is best-effort: a write failure must not error discovery.
