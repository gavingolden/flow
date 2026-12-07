import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCompletion } from "./completion";
import { resolveFlowSource } from "./paths";
import { VERBS } from "./verbs";

const FLOW_SOURCE = resolveFlowSource();

describe("flow completion", () => {
  let stderrSpy!: ReturnType<typeof vi.spyOn>;
  let captured!: string;
  let stderrCaptured!: string[];

  function out(s: string): void {
    captured += s;
  }

  beforeEach(() => {
    captured = "";
    stderrCaptured = [];
    stderrSpy = vi.spyOn(console, "error").mockImplementation((msg: string) => {
      stderrCaptured.push(msg);
    });
  });

  afterEach(() => {
    stderrSpy.mockRestore();
  });

  it("prints the bash script byte-for-byte", () => {
    const code = runCompletion("bash", { out });
    expect(code).toBe(0);
    const onDisk = fs.readFileSync(
      path.join(FLOW_SOURCE, "completions", "flow.bash"),
      "utf8",
    );
    expect(captured).toBe(onDisk);
  });

  it("prints the zsh script byte-for-byte", () => {
    const code = runCompletion("zsh", { out });
    expect(code).toBe(0);
    const onDisk = fs.readFileSync(
      path.join(FLOW_SOURCE, "completions", "flow.zsh"),
      "utf8",
    );
    expect(captured).toBe(onDisk);
  });

  it.skipIf(spawnSync("zsh", ["-c", "exit 0"]).status !== 0)(
    "ships a zsh script that parses",
    () => {
      const r = spawnSync(
        "zsh",
        ["-n", path.join(FLOW_SOURCE, "completions", "flow.zsh")],
        { encoding: "utf8" },
      );
      expect(r.stderr).toBe("");
      expect(r.status).toBe(0);
    },
  );

  it("exits 2 with an error message for an unsupported shell", () => {
    const code = runCompletion("fish", { out });
    expect(code).toBe(2);
    expect(stderrCaptured).toEqual([
      "flow completion: unsupported shell 'fish' (supported: bash, zsh)",
    ]);
    expect(captured).toBe("");
  });

  it("exits 2 when no shell is provided", () => {
    const code = runCompletion(undefined, { out });
    expect(code).toBe(2);
    expect(stderrCaptured[0]).toBe(
      "flow completion: shell argument is required",
    );
    expect(stderrCaptured[1]).toBe("usage: flow completion <bash|zsh>");
  });

  for (const flag of ["--help", "-h"]) {
    it(`exits 0 with verb-specific help for '${flag}' (no fs read)`, () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      const code = runCompletion(flag, { out });
      expect(code).toBe(0);
      expect(captured).toBe("");
      expect(log).toHaveBeenCalled();
      expect(log.mock.calls[0][0]).toMatch(
        /^flow completion — print a shell completion/,
      );
      expect(stderrCaptured).toEqual([]);
      log.mockRestore();
    });

    it(`exits 0 and prints help for 'bash ${flag}' (no script emitted)`, () => {
      // Regression: `flow completion bash --help` previously printed the
      // bash completion script because runCompletion only inspected the
      // first arg. Every other verb honours --help anywhere — completion
      // must match.
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      const code = runCompletion("bash", { out }, [flag]);
      expect(code).toBe(0);
      expect(captured).toBe("");
      expect(log).toHaveBeenCalled();
      expect(log.mock.calls[0][0]).toMatch(
        /^flow completion — print a shell completion/,
      );
      expect(stderrCaptured).toEqual([]);
      log.mockRestore();
    });
  }
});

describe("completion scripts stay in sync with VERBS", () => {
  // The verb-list-stays-in-sync property test: every verb dispatched by
  // bin/flow must appear in both shell scripts. Without this assertion, the
  // static scripts silently rot when a new verb lands. The test reads both
  // scripts from disk and looks for each verb as a whole-word match.
  //
  // Aliases (`a`) and short flags (`-v`, `-h`) have to use word-boundary
  // checks rather than substring checks to avoid spurious matches inside
  // longer words (e.g. "bash" contains "a"). The regex below requires a
  // non-word character on each side.

  function verbInScript(verb: string, script: string): boolean {
    const escaped = verb.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^\\w-])${escaped}([^\\w-]|$)`).test(script);
  }

  it("bash script lists every verb", () => {
    const script = fs.readFileSync(
      path.join(FLOW_SOURCE, "completions", "flow.bash"),
      "utf8",
    );
    const missing = VERBS.filter((v) => !verbInScript(v, script));
    expect(missing).toEqual([]);
  });

  it("bash script carries an explicit 'prompt' verb entry in its verbs list", () => {
    // Non-vacuous guard for `prompt` specifically: the generic verbInScript
    // regex above is enough for bash (no other substring collides), but the
    // equivalent zsh assertion below exists because the generic guard passes
    // there even when the verb is absent from the real verbs=( … ) array.
    const script = fs.readFileSync(
      path.join(FLOW_SOURCE, "completions", "flow.bash"),
      "utf8",
    );
    const verbsLine = script
      .split("\n")
      .find((l) => l.includes('local verbs="'));
    expect(verbsLine).toBeDefined();
    expect(verbsLine!.split(/\s+/)).toContain("prompt");
  });

  it("zsh script carries an explicit 'prompt:…' verbs array element (non-vacuous guard)", () => {
    // WHY this exists (scout-verified): the generic verbInScript regex
    // `/(^|[^\w-])prompt([^\w-]|$)/` already matches the UNRELATED
    // `'*::prompt:'` positional descriptor used by `epic create`'s zsh
    // completion arm, so "zsh script lists every verb" above passes even if
    // the verbs=( … ) array never gets a `prompt:` element. This assertion
    // targets the array element specifically and fails if it's removed.
    const script = fs.readFileSync(
      path.join(FLOW_SOURCE, "completions", "flow.zsh"),
      "utf8",
    );
    expect(script).toMatch(/'prompt:[^']*'/);
  });

  it("zsh script lists every verb", () => {
    const script = fs.readFileSync(
      path.join(FLOW_SOURCE, "completions", "flow.zsh"),
      "utf8",
    );
    const missing = VERBS.filter((v) => !verbInScript(v, script));
    expect(missing).toEqual([]);
  });

  it("bash script contains the registration line", () => {
    const script = fs.readFileSync(
      path.join(FLOW_SOURCE, "completions", "flow.bash"),
      "utf8",
    );
    expect(script).toContain("complete -F _flow flow");
  });

  it("zsh script starts with the #compdef directive and ends with compdef registration", () => {
    const script = fs.readFileSync(
      path.join(FLOW_SOURCE, "completions", "flow.zsh"),
      "utf8",
    );
    expect(script.startsWith("#compdef flow")).toBe(true);
    expect(script).toContain("compdef _flow flow");
  });

  it("zsh `feature resume` completes a repeating slug list, not a single value", () => {
    // Pins the multi-slug resume intent: the `feature resume` subcommand path
    // must use the repeating `*::pipeline:_flow_slugs` rest-spec (mirroring
    // `done`), not the old single-value `--resume:pipeline:_flow_slugs` optarg.
    const script = fs.readFileSync(
      path.join(FLOW_SOURCE, "completions", "flow.zsh"),
      "utf8",
    );
    expect(script).toContain("'*::pipeline:_flow_slugs'");
    expect(script).not.toContain(
      "'--resume[resume a crashed pipeline]:pipeline:_flow_slugs'",
    );
  });

  it("both scripts advertise every per-phase --model-<phase> feature-create flag with the alias value set", () => {
    for (const shell of ["bash", "zsh"] as const) {
      const script = fs.readFileSync(
        path.join(FLOW_SOURCE, "completions", `flow.${shell}`),
        "utf8",
      );
      for (const flag of [
        "--model-planning",
        "--model-implement",
        "--model-review",
        "--model-fix-applier",
        "--model-consolidator",
        "--model-merge-resolver",
      ]) {
        expect(
          script.includes(flag),
          `flow.${shell} must advertise the ${flag} feature-create flag`,
        ).toBe(true);
      }
      // The alias value set is offered for the per-phase flags.
      expect(script).toContain("opus haiku sonnet fable");
    }
  });

  it("both scripts offer `epic grant` with --autonomy high|off and no model/effort flags", () => {
    for (const shell of ["bash", "zsh"] as const) {
      const script = fs.readFileSync(
        path.join(FLOW_SOURCE, "completions", `flow.${shell}`),
        "utf8",
      );
      const marker = shell === "bash" ? 'esub" = "grant"' : 'line[2]" == grant';
      const armStart = script.indexOf(marker);
      expect(
        armStart,
        `flow.${shell} must have an epic grant arm`,
      ).toBeGreaterThan(-1);
      const armEnd = script.indexOf("else", armStart);
      const arm = script.slice(armStart, armEnd === -1 ? undefined : armEnd);
      expect(arm).toContain("--autonomy");
      expect(arm).toContain("high");
      expect(arm).not.toContain("--model");
      expect(arm).not.toContain("--effort");
    }
  });

  it("both scripts advertise --all/-a, --done, and --all-repos scoped to the `epic ls` arm", () => {
    for (const shell of ["bash", "zsh"] as const) {
      const script = fs.readFileSync(
        path.join(FLOW_SOURCE, "completions", `flow.${shell}`),
        "utf8",
      );
      // Slice out just the `epic ls` arm (mirroring the run/launch arm-scoped
      // idiom above) so this assertion can't pass because `--all` happens to
      // migrate to the wrong arm, or survives elsewhere in the script while
      // the `epic ls` arm itself is deleted.
      const marker = shell === "bash" ? 'esub" = "ls"' : 'line[2]" == ls ';
      const armStart = script.indexOf(marker);
      expect(
        armStart,
        `flow.${shell} must have an epic ls arm`,
      ).toBeGreaterThan(-1);
      const armEnd = script.indexOf("else", armStart);
      const lsArm = script.slice(armStart, armEnd === -1 ? undefined : armEnd);
      expect(lsArm).toContain("--all");
      expect(lsArm).toContain("-a");
      expect(lsArm).toContain("--done");
      expect(lsArm).toContain("--all-repos");
    }
  });

  it("both scripts complete the top-level `manage` verb and its flags", () => {
    for (const shell of ["bash", "zsh"] as const) {
      const script = fs.readFileSync(
        path.join(FLOW_SOURCE, "completions", `flow.${shell}`),
        "utf8",
      );
      const armStart = script.indexOf("manage)");
      expect(
        armStart,
        `flow.${shell} must have a top-level manage arm`,
      ).toBeGreaterThan(-1);
      const armEnd = script.indexOf(";;", script.indexOf("--stop", armStart));
      const arm = script.slice(armStart, armEnd);
      for (const f of [
        "--repo",
        "--watch",
        "--scope",
        "--model",
        "--effort",
        "--heartbeat",
        "--stop-when-idle",
        "--stop",
      ]) {
        expect(arm, `flow.${shell} manage arm`).toContain(f);
      }
      expect(arm).toContain("sonnet");
      expect(arm).toContain("xhigh");
    }
  });

  it("both scripts advertise --cost, --detail, --all-repos, --all, and -a scoped to the TOP-LEVEL `ls` arm", () => {
    for (const shell of ["bash", "zsh"] as const) {
      const script = fs.readFileSync(
        path.join(FLOW_SOURCE, "completions", `flow.${shell}`),
        "utf8",
      );
      // The top-level `ls)` case label is unique in both scripts (unlike the
      // `epic ls` arm's `esub`/`line[2]` guard, which is nested one level
      // deeper) — slice from there. Both scripts close this arm with `;;`,
      // NOT `else` (that end-marker belongs to the `epic)` arm's if/elif
      // chain), so an `else`-based slice would over-grab the rest of the
      // script.
      const armStart = script.indexOf("ls)");
      expect(
        armStart,
        `flow.${shell} must have a top-level ls arm`,
      ).toBeGreaterThan(-1);
      const armEnd = script.indexOf(";;", armStart);
      expect(
        armEnd,
        `flow.${shell}'s top-level ls arm must close with ';;'`,
      ).toBeGreaterThan(-1);
      const lsArm = script.slice(armStart, armEnd);
      expect(lsArm).toContain("--cost");
      expect(lsArm).toContain("--detail");
      expect(lsArm).toContain("--all-repos");
      expect(lsArm).toContain("--all");
      expect(lsArm).toContain("-a");
    }
  });

  it("both scripts lock the `done` epic-subcommand entry in the epic subcommand list", () => {
    for (const shell of ["bash", "zsh"] as const) {
      const script = fs.readFileSync(
        path.join(FLOW_SOURCE, "completions", `flow.${shell}`),
        "utf8",
      );
      // Scope to the epic subcommand list specifically: `done` is also a
      // top-level verb, so a bare-token check across the whole script would
      // pass even if this epic-subcommand entry were removed.
      const marker =
        shell === "bash"
          ? 'compgen -W "create run status bind launch ls done manage grant"'
          : "'done:remove the per-machine epic run state'";
      expect(
        script.includes(marker),
        `flow.${shell} must list \`done\` in the epic subcommand list`,
      ).toBe(true);
    }
  });

  it("both scripts advertise the config-group models subcommand + --slug/--json tokens", () => {
    for (const shell of ["bash", "zsh"] as const) {
      const script = fs.readFileSync(
        path.join(FLOW_SOURCE, "completions", `flow.${shell}`),
        "utf8",
      );
      for (const token of ["models", "--slug", "--json"]) {
        expect(
          script.includes(token),
          `flow.${shell} must advertise the config-group ${token} token`,
        ).toBe(true);
      }
    }
  });

  it("both scripts advertise feature create --skills-from with directory completion", () => {
    const bash = fs.readFileSync(
      path.join(FLOW_SOURCE, "completions", "flow.bash"),
      "utf8",
    );
    const zsh = fs.readFileSync(
      path.join(FLOW_SOURCE, "completions", "flow.zsh"),
      "utf8",
    );
    expect(bash).toContain("--model-merge-resolver --skills-from");
    expect(bash).toMatch(
      /--skills-from\)\s+# shellcheck disable=SC2207\s+COMPREPLY=\( \$\(compgen -d/,
    );
    expect(zsh).toMatch(/'--skills-from\[[^\]]*\]:checkout:_files -\/'/);
  });

  it("both scripts advertise the new feature-create flags and the config launch/launcher subcommands", () => {
    for (const shell of ["bash", "zsh"] as const) {
      const script = fs.readFileSync(
        path.join(FLOW_SOURCE, "completions", `flow.${shell}`),
        "utf8",
      );
      for (const token of [
        "--no-wait-for-copilot",
        "--no-research",
        "--interview",
        "--no-interview",
        "launcher",
      ]) {
        expect(
          script.includes(token),
          `flow.${shell} must advertise ${token}`,
        ).toBe(true);
      }
      // "--auto-merge" alone is a substring of the pre-existing
      // "--no-auto-merge"; anchor it to its own delimiter so the assertion
      // can actually fail if `--auto-merge` itself is dropped.
      if (shell === "bash") {
        expect(script).toContain("--auto-merge --no-auto-merge");
      } else {
        expect(script).toMatch(/'--auto-merge\[/);
      }
      // "launch" alone is a substring of the pre-existing epic "launch"
      // subcommand; anchor to the config-group entry that this PR added.
      if (shell === "bash") {
        expect(script).toContain("models launcher launch");
      } else {
        expect(script).toMatch(/'launch:show resolved launch defaults/);
      }
    }
  });

  it("both scripts advertise the epic --model-planning (create) + --model (run), the bind/launch subcommands, and drop --model-judge", () => {
    for (const shell of ["bash", "zsh"] as const) {
      const script = fs.readFileSync(
        path.join(FLOW_SOURCE, "completions", `flow.${shell}`),
        "utf8",
      );
      expect(script).toContain("--model-planning");
      // The loop-era judgment knob is gone from both scripts.
      expect(script).not.toContain("--model-judge");
      // The new safe-write actuators complete (zsh uses `bind:<desc>`, bash a
      // bare word in the subcommand list — both contain the bare tokens).
      expect(script).toContain("bind");
      expect(script).toContain("launch");
    }
  });

  it("both scripts advertise epic run --effort and epic launch --model/--effort", () => {
    for (const shell of ["bash", "zsh"] as const) {
      const script = fs.readFileSync(
        path.join(FLOW_SOURCE, "completions", `flow.${shell}`),
        "utf8",
      );
      // `run`'s completion arm gains --effort alongside the existing --model.
      const runArm =
        shell === "bash"
          ? script.slice(
              script.indexOf('esub" = "run"'),
              script.indexOf('esub" = "status"'),
            )
          : script.slice(
              script.indexOf('line[2]" == run '),
              script.indexOf('line[2]" == status '),
            );
      expect(runArm).toContain("--effort");
      expect(runArm).toContain("low medium high xhigh max");

      // `launch`'s completion arm gains --model and --effort alongside --force.
      const launchArm =
        shell === "bash"
          ? script.slice(script.indexOf('esub" = "launch"'))
          : script.slice(script.indexOf('line[2]" == launch '));
      expect(launchArm).toContain("--model");
      expect(launchArm).toContain("--effort");
      expect(launchArm).toContain("--context-file");
      expect(launchArm).toContain("opus haiku sonnet fable");
      expect(launchArm).toContain("low medium high xhigh max");
    }
  });

  it("both scripts complete the epic manage subcommand and its flags", () => {
    for (const shell of ["bash", "zsh"] as const) {
      const script = fs.readFileSync(
        path.join(FLOW_SOURCE, "completions", `flow.${shell}`),
        "utf8",
      );
      const manageArm =
        shell === "bash"
          ? script.slice(
              script.indexOf('esub" = "manage"'),
              script.indexOf('esub" = "ls"'),
            )
          : script.slice(
              script.indexOf('line[2]" == manage '),
              script.indexOf('line[2]" == ls '),
            );
      expect(
        manageArm.length,
        `flow.${shell} must have a manage arm`,
      ).toBeGreaterThan(0);
      for (const token of [
        "--model",
        "--effort",
        "--autonomy",
        "--foreground",
      ]) {
        expect(manageArm).toContain(token);
      }
      expect(manageArm).toContain("observe");
      expect(manageArm).toContain("opus haiku sonnet fable");
      expect(manageArm).toContain("low medium high xhigh max");
    }
    const zsh = fs.readFileSync(
      path.join(FLOW_SOURCE, "completions", "flow.zsh"),
      "utf8",
    );
    expect(zsh).toContain(
      "'manage:run the zero-token sequencer for an approved epic'",
    );
  });

  it("both scripts complete the feature create/resume subcommands and drop new/setup/migrate", () => {
    // The `feature` mini-dispatcher must offer `create`/`resume` (mirroring
    // `epic`'s subcommand arm), and the removed verbs must not linger in the
    // top-level verb list.
    for (const shell of ["bash", "zsh"] as const) {
      const script = fs.readFileSync(
        path.join(FLOW_SOURCE, "completions", `flow.${shell}`),
        "utf8",
      );
      expect(script).toContain("create");
      expect(script).toContain("resume");
      // No lingering old verb arms / verb-list entries. `setup` and `migrate`
      // are pinnable as bare words (zero legitimate occurrences); `new` is NOT
      // bare-word-assertable because the `create` subcommand's description
      // ("start a new pipeline") legitimately contains the word.
      expect(script).not.toMatch(/(^|[^\w-])setup([^\w-]|$)/m);
      expect(script).not.toMatch(/(^|[^\w-])migrate([^\w-]|$)/m);
    }
  });
});
