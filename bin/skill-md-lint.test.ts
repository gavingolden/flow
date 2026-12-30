import { describe, expect, it } from "vitest";
import { parseAgentFailure } from "./lib/agent-failure";
import picomatch from "picomatch";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { NEXT_STEP_BY_PHASE } from "./flow-stop-guard";
import { approvalNextAction } from "./flow-gate-summary";
import { extractLinks, validateFile } from "./flow-md-validate";
import {
  formatPrBodyBlock,
  PR_BODY_BLOCK_FILENAME,
} from "./flow-post-findings";
import { CONTINUE_PHASE_BY_EPIC_STEP } from "./flow-epic-resume-decide";
import {
  PENDING_PHASES,
  STEP_PHASES,
  TERMINAL_EXIT_TRANSITIONS,
} from "./lib/state";
import { AGENT_LENS_MAP } from "./flow-pr-agent-lens";
import { ALWAYS_ON_LENSES, evaluateGates } from "./lib/review-lens-gates";
import { extractLensSections, LENS_HEADINGS } from "./lib/lens-prompt";
import { CHECKPOINT_SITES } from "./flow-checkpoint";
import {
  EARLY_PHASE_WRITES,
  PHASE_EMITTERS,
  TERMINAL_PHASE_EMITTERS,
} from "./lib/phase-advance";
import { SURVEY_VERDICTS, VETTING_VERDICTS } from "./flow-step3-route";
import { UI_EXTENSIONS } from "./flow-ui-validate";
import { MOVING_PART_KINDS } from "./lib/plan-pick";
import { PIPELINE_ERROR_TYPES } from "./lib/exec-review-envelope";
import {
  PIPELINE_SKILL_DIR,
  parseDispatchTable,
  parseReferenceIndex,
  readPipelineSkillCore,
  readPipelineSkillCorpus,
} from "./lib/pipeline-skill-corpus";

/**
 * Structural lint for `skills/pipeline/flow-pipeline/SKILL.md`.
 *
 * The supervisor's "do not end the turn between sub-skills" contract
 * is now enforced by the `flow-stop-guard` Stop hook (see SKILL.md's
 * "Harness-level enforcement (Stop hook)" section). The previous
 * load-bearing layer was a leading "DO NOT END THE TURN" blockquote
 * at every step heading; that text-only defence proved insufficient
 * in the May 2026 chore-intent incident and was removed. The lint now
 * anchors on what the harness mechanism reads (the new pending-end
 * phase strings + a reference to the helper) so a doc rename can't
 * silently drift away from the guard's contract.
 *
 * Also lints two cross-doc invariants for the named Task-tool
 * exemptions: .claude/rules/flow-supervisor-contracts.md `## Don'ts` and flow-pipeline/SKILL.md "Hard
 * rules" must list the same set of exemptions, and the JSON schema
 * for the Fix-Applier Subagent's artifact must match between
 * flow-pr-review/SKILL.md and flow-fix-applier-instructions/SKILL.md.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL_MD_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-pipeline",
  "SKILL.md",
);
// The pipeline SKILL.md is read as a corpus (core + phase docs); any other
// path reads as the single file it names.
const readSkillText = (p: string): string =>
  path.resolve(p) === SKILL_MD_PATH
    ? readPipelineSkillCorpus()
    : fs.readFileSync(p, "utf8");
const AGENTS_MD_PATH = path.resolve(HERE, "..", "AGENTS.md");
const SUPERVISOR_RULES_PATH = path.resolve(
  HERE,
  "..",
  ".claude",
  "rules",
  "flow-supervisor-contracts.md",
);
const BIN_RULES_PATH = path.resolve(
  HERE,
  "..",
  ".claude",
  "rules",
  "flow-bin-conventions.md",
);
const EXEMPTION_CONTRACTS_PATH = path.resolve(
  HERE,
  "..",
  "references",
  "exemption-contracts.md",
);
const PR_REVIEW_SKILL_MD_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-pr-review",
  "SKILL.md",
);
const FIX_APPLIER_INSTRUCTIONS_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-fix-applier-instructions",
  "SKILL.md",
);
const CODER_SKILL_MD_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-coder",
  "SKILL.md",
);
const CODER_INSTRUCTIONS_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-coder-instructions",
  "SKILL.md",
);
const PRODUCT_PLANNING_TOP_SKILL_MD_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-product-planning",
  "SKILL.md",
);
const REPORT_TEMPLATE_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-pr-review",
  "references",
  "report-template.md",
);
const MANUAL_TEST_RUBRIC_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-pr-review",
  "references",
  "manual-test-rubric.md",
);
const AUTO_MERGE_RUBRIC_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-pipeline",
  "references",
  "auto-merge-rubric.md",
);
const REDIRECT_HANDLING_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-pipeline",
  "references",
  "redirect-handling.md",
);
const FAILURE_RECOVERY_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-pipeline",
  "references",
  "failure-recovery.md",
);
const POLLING_PROTOCOL_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-pipeline",
  "references",
  "polling-protocol.md",
);
const FIX_APPLIER_SPAWN_PROMPT_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-pr-review",
  "references",
  "fix-applier-spawn-prompt.md",
);
const MERGE_RESOLVER_SPAWN_PROMPT_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-pipeline",
  "references",
  "merge-resolver-spawn-prompt.md",
);
const MERGE_RESOLVER_INSTRUCTIONS_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-merge-resolver-instructions",
  "SKILL.md",
);
const DISCOVERY_INSTRUCTIONS_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-product-planning",
  "references",
  "discovery-instructions.md",
);
const DISCOVERY_REFERENCES_DIR = path.dirname(DISCOVERY_INSTRUCTIONS_PATH);
const DISCOVERY_RESEARCH_PATH = path.join(
  DISCOVERY_REFERENCES_DIR,
  "discovery-research.md",
);
const DISCOVERY_UI_PATH = path.join(
  DISCOVERY_REFERENCES_DIR,
  "discovery-ui.md",
);
const DISCOVERY_REVISION_PATH = path.join(
  DISCOVERY_REFERENCES_DIR,
  "discovery-revision.md",
);
const DISCOVERY_SURVEY_EPIC_PATH = path.join(
  DISCOVERY_REFERENCES_DIR,
  "discovery-survey-epic.md",
);
const DISCOVERY_PROMPT_INTERPRETATION_PATH = path.join(
  DISCOVERY_REFERENCES_DIR,
  "discovery-prompt-interpretation.md",
);
const EPIC_DISCOVERY_INSTRUCTIONS_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-product-planning",
  "references",
  "epic-discovery-instructions.md",
);
const DISCOVERY_PLAYBOOK_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-product-planning",
  "references",
  "discovery-playbook.md",
);
const BLIND_SURVEY_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-pipeline",
  "references",
  "blind-survey.md",
);
const PRD_TEMPLATE_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-product-planning",
  "templates",
  "prd-template.md",
);
const EXAMPLE_PRD_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-product-planning",
  "references",
  "example-prd.md",
);
const NEW_FEATURE_SKILL_MD_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-new-feature",
  "SKILL.md",
);
const CODER_CONTEXT_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-new-feature",
  "references",
  "coder-context.md",
);
const SCOUT_INSTRUCTIONS_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-scout-instructions",
  "SKILL.md",
);
const PR_DESCRIPTION_AUTHORING_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-new-feature",
  "references",
  "pr-description-authoring.md",
);
const PULL_REQUEST_TEMPLATE_PATH = path.resolve(
  HERE,
  "..",
  ".github",
  "PULL_REQUEST_TEMPLATE.md",
);
const AGENT_PROMPTS_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-pr-review",
  "references",
  "agent-prompts.md",
);
const VERIFY_SKILL_MD_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-verify",
  "SKILL.md",
);
const UI_UX_SKILL_MD_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "universal",
  "flow-ui-ux",
  "SKILL.md",
);
const CHECKPOINT_SKILL_MD_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "universal",
  "flow-checkpoint",
  "SKILL.md",
);
const SVELTE_SKILL_MD_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "stacks",
  "flow-svelte",
  "SKILL.md",
);
const TAILWIND_SHADCN_SKILL_MD_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "stacks",
  "flow-tailwind-shadcn",
  "SKILL.md",
);
const AGENTS_TEMPLATE_PATH = path.resolve(
  HERE,
  "..",
  "templates",
  "AGENTS.md.template",
);
const AGENTS_TEMPLATE_UI_RULES_PATH = path.resolve(
  HERE,
  "..",
  "templates",
  "rules",
  "ui-validation.md",
);
const AGENTS_TEMPLATE_REF_VERIFICATION_PATH = path.resolve(
  HERE,
  "..",
  "templates",
  "references",
  "verification.md",
);
const AGENTS_TEMPLATE_REF_AGENT_CONDUCT_PATH = path.resolve(
  HERE,
  "..",
  "templates",
  "references",
  "agent-conduct.md",
);
const UI_VALIDATION_EVIDENCE_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-pr-review",
  "references",
  "ui-validation-evidence.md",
);
const UI_SMOKE_PASS_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-pipeline",
  "references",
  "ui-smoke-pass.md",
);
const UI_DRIVER_INSTRUCTIONS_PATH = path.resolve(
  HERE,
  "..",
  "skills",
  "pipeline",
  "flow-ui-driver-instructions",
  "SKILL.md",
);
const FLOW_UI_VALIDATE_PATH = path.resolve(HERE, "flow-ui-validate.ts");
const UI_VALIDATION_SCHEMA_PATH = path.resolve(
  HERE,
  "lib",
  "ui-validation-schema.ts",
);

const content = readPipelineSkillCorpus();
const agentsContent = fs.readFileSync(AGENTS_MD_PATH, "utf8");
const supervisorRulesContent = fs.readFileSync(SUPERVISOR_RULES_PATH, "utf8");
const binRulesContent = fs.readFileSync(BIN_RULES_PATH, "utf8");
const exemptionContractsContent = fs.readFileSync(
  EXEMPTION_CONTRACTS_PATH,
  "utf8",
);
const prReviewContent = fs.readFileSync(PR_REVIEW_SKILL_MD_PATH, "utf8");
const fixApplierContent = fs.readFileSync(
  FIX_APPLIER_INSTRUCTIONS_PATH,
  "utf8",
);
const coderContent = fs.readFileSync(CODER_SKILL_MD_PATH, "utf8");
const coderInstructionsContent = fs.readFileSync(
  CODER_INSTRUCTIONS_PATH,
  "utf8",
);
const reportTemplateContent = fs.readFileSync(REPORT_TEMPLATE_PATH, "utf8");
const manualTestRubricContent = fs.readFileSync(
  MANUAL_TEST_RUBRIC_PATH,
  "utf8",
);
const autoMergeRubricContent = fs.readFileSync(AUTO_MERGE_RUBRIC_PATH, "utf8");
const redirectHandlingContent = fs.readFileSync(REDIRECT_HANDLING_PATH, "utf8");
const failureRecoveryContent = fs.readFileSync(FAILURE_RECOVERY_PATH, "utf8");
const pollingProtocolContent = fs.readFileSync(POLLING_PROTOCOL_PATH, "utf8");
const checkpointSkillContent = fs.readFileSync(
  CHECKPOINT_SKILL_MD_PATH,
  "utf8",
);
const fixApplierSpawnPromptContent = fs.readFileSync(
  FIX_APPLIER_SPAWN_PROMPT_PATH,
  "utf8",
);
const mergeResolverSpawnPromptContent = fs.readFileSync(
  MERGE_RESOLVER_SPAWN_PROMPT_PATH,
  "utf8",
);
const mergeResolverInstructionsContent = fs.readFileSync(
  MERGE_RESOLVER_INSTRUCTIONS_PATH,
  "utf8",
);
const discoveryPlaybookContent = fs.readFileSync(
  DISCOVERY_PLAYBOOK_PATH,
  "utf8",
);
const discoveryInstructionsContent = fs.readFileSync(
  DISCOVERY_INSTRUCTIONS_PATH,
  "utf8",
);
const discoveryResearchContent = fs.readFileSync(
  DISCOVERY_RESEARCH_PATH,
  "utf8",
);
const discoveryUiContent = fs.readFileSync(DISCOVERY_UI_PATH, "utf8");
const discoveryRevisionContent = fs.readFileSync(
  DISCOVERY_REVISION_PATH,
  "utf8",
);
const discoverySurveyEpicContent = fs.readFileSync(
  DISCOVERY_SURVEY_EPIC_PATH,
  "utf8",
);
const discoveryPromptInterpretationContent = fs.readFileSync(
  DISCOVERY_PROMPT_INTERPRETATION_PATH,
  "utf8",
);
const discoveryCoreAndReferencesContent = [
  discoveryInstructionsContent,
  discoveryResearchContent,
  discoveryUiContent,
  discoveryRevisionContent,
  discoverySurveyEpicContent,
  discoveryPromptInterpretationContent,
].join("\n");
const epicDiscoveryInstructionsContent = fs.readFileSync(
  EPIC_DISCOVERY_INSTRUCTIONS_PATH,
  "utf8",
);
const productPlanningTopContent = fs.readFileSync(
  PRODUCT_PLANNING_TOP_SKILL_MD_PATH,
  "utf8",
);
const prdTemplateContent = fs.readFileSync(PRD_TEMPLATE_PATH, "utf8");
const blindSurveyContent = fs.readFileSync(BLIND_SURVEY_PATH, "utf8");
const examplePrdContent = fs.readFileSync(EXAMPLE_PRD_PATH, "utf8");
const newFeatureContent = fs.readFileSync(NEW_FEATURE_SKILL_MD_PATH, "utf8");
const coderContextContent = fs.readFileSync(CODER_CONTEXT_PATH, "utf8");
const scoutInstructionsContent = fs.readFileSync(
  SCOUT_INSTRUCTIONS_PATH,
  "utf8",
);
const prDescriptionAuthoringContent = fs.readFileSync(
  PR_DESCRIPTION_AUTHORING_PATH,
  "utf8",
);
const pullRequestTemplateContent = fs.readFileSync(
  PULL_REQUEST_TEMPLATE_PATH,
  "utf8",
);
const agentPromptsContent = fs.readFileSync(AGENT_PROMPTS_PATH, "utf8");
const verifyContent = fs.readFileSync(VERIFY_SKILL_MD_PATH, "utf8");

// Collapses hard-wrap whitespace so a pinned multi-word prose fragment
// matches regardless of where a given file happens to wrap the line — a
// pure re-wrap (prettier, or a word inserted earlier in the sentence)
// must not redden this lint with a misleading "contract rule dropped"
// message.
const flat = (s: string) => s.replace(/\s+/g, " ");
const uiUxContent = fs.readFileSync(UI_UX_SKILL_MD_PATH, "utf8");
const svelteContent = fs.readFileSync(SVELTE_SKILL_MD_PATH, "utf8");
const tailwindShadcnContent = fs.readFileSync(
  TAILWIND_SHADCN_SKILL_MD_PATH,
  "utf8",
);
const agentsTemplateContent = fs.readFileSync(AGENTS_TEMPLATE_PATH, "utf8");
const agentsTemplateUiRulesContent = fs.readFileSync(
  AGENTS_TEMPLATE_UI_RULES_PATH,
  "utf8",
);
const agentsTemplateRefVerificationContent = fs.readFileSync(
  AGENTS_TEMPLATE_REF_VERIFICATION_PATH,
  "utf8",
);
const agentsTemplateRefAgentConductContent = fs.readFileSync(
  AGENTS_TEMPLATE_REF_AGENT_CONDUCT_PATH,
  "utf8",
);
const uiValidationEvidenceContent = fs.readFileSync(
  UI_VALIDATION_EVIDENCE_PATH,
  "utf8",
);
const uiSmokePassContent = fs.readFileSync(UI_SMOKE_PASS_PATH, "utf8");
const uiDriverInstructionsContent = fs.readFileSync(
  UI_DRIVER_INSTRUCTIONS_PATH,
  "utf8",
);
const flowUiValidateContent = fs.readFileSync(FLOW_UI_VALIDATE_PATH, "utf8");
const uiValidationSchemaContent = fs.readFileSync(
  UI_VALIDATION_SCHEMA_PATH,
  "utf8",
);

/**
 * Strip markdown blockquote `> ` prefixes from line starts so cross-line
 * regexes can match contiguous prose. The "Hard rules" section in
 * flow-pipeline/SKILL.md is one big blockquote; without this preprocessing,
 * `\s+` in a regex doesn't match `\n> ` (the `>` isn't whitespace) and the
 * match silently falls through.
 */
function stripBlockquoteMarkers(text: string): string {
  return text.replace(/^>\s?/gm, "");
}

/**
 * Normalise an exemption's skill+heading text for cross-doc comparison.
 * Strips backticks, blockquote `> ` carryover, lowercases, collapses
 * whitespace, drops trailing punctuation. Two strings are "the same
 * exemption" iff their normalised forms match.
 */
function normaliseExemption(raw: string): string {
  return raw
    .replace(/[`*]/g, "")
    .replace(/^>\s?/gm, "")
    .replace(/\s+/g, " ")
    .replace(/[.,>]+$/, "")
    .trim()
    .toLowerCase();
}

function findStepHeadings(lines: string[]): string[] {
  return lines.filter((line) => /^## Step /.test(line));
}

describe("flow-pipeline SKILL.md structural lint", () => {
  it("ships exactly 12 numbered step headings (1, 2, 3, 4, 5, 5.5, 6, 7, 8, 9, 10, 11)", () => {
    const headings = findStepHeadings(content.split("\n"));
    expect(headings.length).toBe(12);
  });

  it("step 3 documents ## Request vetting rendering and routing", () => {
    for (const phrase of ["## Request vetting", "Vetting:", "push back"]) {
      expect(
        content.includes(phrase),
        `SKILL.md step 3 must reference '${phrase}' — the plan-summary ` +
          "Vetting: line, the cross-model reconciliation append, and the " +
          "non-feature push-back route all depend on this phrase staying " +
          "anchored in the doc.",
      ).toBe(true);
    }
  });

  it.each([
    "triaged-no-change",
    "triage-pending-clarification",
    "approval-pending-clarification",
  ])("references the new pending-end phase '%s'", (phase) => {
    expect(
      content.includes(phase),
      `SKILL.md must reference '${phase}' so flow-stop-guard's contract ` +
        `stays anchored in the doc. Add a write-this-phase note in the ` +
        `relevant step's End conditions if you removed it.`,
    ).toBe(true);
  });

  it("references flow-stop-guard so the harness mechanism is documented", () => {
    expect(
      content.includes("flow-stop-guard"),
      "SKILL.md must reference 'flow-stop-guard'. The Stop hook is the " +
        "load-bearing defence behind the never-end-the-turn contract; the " +
        "doc must link to it by name so future readers can find it.",
    ).toBe(true);
  });

  it("documents the --no-hooks opt-out", () => {
    expect(
      content.includes("--no-hooks"),
      "SKILL.md must document the '--no-hooks' opt-out so users who " +
        "manage settings.json by hand know how to skip the merge.",
    ).toBe(true);
  });

  it("references PIPELINE_PHASES so the canonical set is discoverable", () => {
    expect(
      content.includes("PIPELINE_PHASES"),
      "SKILL.md must reference 'PIPELINE_PHASES' so future readers can " +
        "find the canonical phase set in bin/lib/state.ts.",
    ).toBe(true);
  });

  it("references AskUserQuestion + the candidate-issues section", () => {
    expect(
      content.includes("AskUserQuestion"),
      "flow-pipeline SKILL.md must reference 'AskUserQuestion' — the " +
        "primitive the supervisor calls for its one authorised form: " +
        "step 9's gate-override sub-step. There is no candidate-issues " +
        "form; the plan-review checkpoint's --details disclosure and " +
        "mechanical reply verbs (pull/drop/defer) are the curation " +
        "surface instead.",
    ).toBe(true);
    expect(
      content.includes("# Candidate follow-up issues"),
      "flow-pipeline SKILL.md must reference '# Candidate follow-up issues' " +
        "so step 3/4's --details disclosure and step 10's post-merge sweep " +
        "stay anchored on the plan.md section name.",
    ).toBe(true);
  });

  it("step-3 feature-intent end condition routes through flow-step3-route", () => {
    // Regression guard for the hoist bug: the ROUTE=$(flow-step3-route ...)
    // call must run before the feature/non-feature intent split so a
    // pause-for-method survey verdict also pauses a feature-intent
    // pipeline, not just a non-feature one. Asserting the gate phrase alone
    // is too weak: a future edit could move the ROUTE= block back inside a
    // branch while leaving the gate phrase in place and still pass. Assert
    // ordering (the call precedes both gate phrases) and that there is
    // exactly one call site, so a re-introduced per-branch call can't
    // silently pass either.
    const routeCallIdx = content.indexOf("ROUTE=$(flow-step3-route --intent");
    const pauseIdx = content.indexOf("`$ROUTE` is `pause-for-method`");
    const featureRouteIndex = content.indexOf(
      "`$ROUTE` is `route-to-step-4` and intent is `feature`",
    );
    expect(
      featureRouteIndex,
      "flow-pipeline SKILL.md's feature-intent End condition must be gated " +
        "on '`$ROUTE` is `route-to-step-4` and intent is `feature`' — a bare " +
        "'Intent is `feature`' gate would skip the flow-step3-route call (and " +
        "its pause-for-method outcome) for feature intent entirely.",
    ).toBeGreaterThan(-1);
    expect(routeCallIdx, "the ROUTE= call must exist").toBeGreaterThan(-1);
    expect(
      routeCallIdx,
      "the ROUTE= call must precede the pause-for-method gate phrase (the hoist).",
    ).toBeLessThan(pauseIdx);
    expect(
      routeCallIdx,
      "the ROUTE= call must precede the feature-intent gate phrase (the hoist).",
    ).toBeLessThan(featureRouteIndex);
    expect(
      content.match(/ROUTE=\$\(flow-step3-route/g),
      "there must be exactly one ROUTE=$(flow-step3-route call site.",
    ).toHaveLength(1);
    expect(
      content.includes("${METHOD_RESOLVED:+--method-resolved}"),
      "the ROUTE= call must thread --method-resolved from the marker file.",
    ).toBe(true);
  });

  it("documents the step-3 non-feature advance-to-step-5 route and its disclosure obligation", () => {
    // advance-to-step-5 fires NO candidate-issues checkpoint (the plan
    // still exists on disk but the user is never asked to ratify it on
    // this fully-autonomous path) — disclosure instead happens later, via
    // the PR body's `Bundled:` bullets and the terminal recap. Anchor on
    // the co-occurrence of the route value and the helper name so this
    // no-checkpoint branch, and the disclosure obligation it substitutes,
    // can't be silently dropped without tripping this lint.
    expect(
      content.includes("advance-to-step-5"),
      "flow-pipeline SKILL.md must reference 'advance-to-step-5' — the " +
        "non-feature route on which no candidate-issues checkpoint fires; " +
        "disclosure instead happens via the PR body and terminal recap.",
    ).toBe(true);
    expect(
      content.includes("flow-candidate-issues"),
      "flow-pipeline SKILL.md must reference 'flow-candidate-issues' — the " +
        "LLM-free helper that owns the candidate-issues decision, called " +
        "from the feature-intent End condition and the non-feature " +
        "route-to-step-4 branch (never from advance-to-step-5, which has " +
        "no checkpoint to call it from).",
    ).toBe(true);
  });

  it("step 10 references flow-create-issue + the post-merge sweep", () => {
    expect(
      content.includes("flow-create-issue"),
      "flow-pipeline SKILL.md must reference 'flow-create-issue' — the " +
        "step 10 post-merge sweep fires it once per ticked candidate.",
    ).toBe(true);
    expect(
      content.includes("Post-merge follow-up sweep"),
      "flow-pipeline SKILL.md must include a 'Post-merge follow-up sweep' " +
        "heading or block in step 10 so the named exemption stays anchored.",
    ).toBe(true);
  });

  it("post-merge sweep block precedes flow-remove-worktree in step 10", () => {
    const sweepIdx = content.indexOf("Post-merge follow-up sweep");
    const removeIdx = content.indexOf("flow-remove-worktree", sweepIdx);
    expect(
      sweepIdx,
      "Post-merge follow-up sweep heading is missing",
    ).toBeGreaterThan(0);
    expect(
      removeIdx,
      "flow-remove-worktree must appear AFTER the post-merge sweep block " +
        "in step 10 — running it first would delete plan.md before the " +
        "sweep can read the candidate-issue list.",
    ).toBeGreaterThan(sweepIdx);
  });

  it("step 1 documents the goal-framing sub-step (ladder up to the ultimate goal)", () => {
    // The triage goal-framing sub-step is the skill-side entry point for the
    // AGENTS.md `## Output style` rule **Understand the ultimate goal behind the
    // request, not just the literal ask.** — step 1 ladders up from the surface
    // request to the inferred ultimate goal before the worktree exists. Anchor on
    // the sub-heading text (a single includes-check, not a brittle regex count) so
    // the sub-step can't be silently dropped.
    expect(
      content.includes("Goal-framing: ladder up to the ultimate goal"),
      "flow-pipeline SKILL.md step 1 must include the 'Goal-framing: ladder up " +
        "to the ultimate goal' sub-step so the triage altitude pass stays " +
        "anchored in the doc (AGENTS.md `## Output style` ultimate-goal rule).",
    ).toBe(true);
  });
});

describe("fix-loop cap wiring lint (state.json counters, not context)", () => {
  function stepSection(heading: string): string {
    const start = content.indexOf(`\n${heading} `);
    if (start === -1) return "";
    const next = content.indexOf("\n## ", start + 1);
    return content.slice(start, next === -1 ? content.length : next);
  }

  it.each([
    ["## Step 7", "ciFix", "3", "ci-fix-exhausted"],
    ["## Step 8", "reviewFix", "2", "review-fix-exhausted"],
  ])(
    "%s counts its fix-loop cap in state.json and gates on the read-back",
    (heading, key, cap, tag) => {
      const section = stepSection(heading);
      expect(section.length, `${heading} section not found`).toBeGreaterThan(0);
      expect(
        section.includes(`flow-state-update --increment-loop ${key}`),
        `${heading} must bump the '${key}' counter so the cap survives a compaction.`,
      ).toBe(true);
      expect(
        section.includes(`.loops.${key} // 0`),
        `${heading} must read the '${key}' counter back from state.json.`,
      ).toBe(true);
      expect(
        section.includes(cap),
        `${heading} must name its numeric cap ${cap}.`,
      ).toBe(true);
      expect(
        section.includes(tag),
        `${heading} must escalate 'NEEDS HUMAN: ${tag}' at the cap.`,
      ).toBe(true);
      const readBack = section
        .split("\n")
        .filter((line) => line.includes(`.loops.${key} // 0`));
      for (const line of readBack) {
        expect(
          line.includes("<slug>"),
          `The '${key}' read-back must not use the literal <slug> placeholder inside a runnable ` +
            `bash fence — the shell parses it as redirection. Use ~/.flow/state/"$SLUG".json.`,
        ).toBe(false);
        expect(
          line.includes('~/.flow/state/"$SLUG".json'),
          `The '${key}' read-back must use ~/.flow/state/"$SLUG".json, matching the file's own idiom.`,
        ).toBe(true);
      }
    },
  );

  it("mid-flight redirects clear the counts for work requested mid-run", () => {
    const redirects = fs.readFileSync(
      path.join(
        path.dirname(SKILL_MD_PATH),
        "references/phases/mid-flight-redirects.md",
      ),
      "utf8",
    );
    expect(redirects).toContain("flow-state-update --reset-loops");
  });
});

describe("pipeline-snapshot wiring lint", () => {
  // Pins the four post-review terminal `flow-pipeline-summary` call sites so
  // a future edit cannot silently drop the snapshot. The helper renders the
  // `## PIPELINE SNAPSHOT` block ABOVE the gate-summary block; the ordering
  // anchor below enforces "snapshot precedes gate-summary precedes the
  // terminal state transition" at the canonical MERGED block.

  it("wires flow-pipeline-summary at each of the three post-review terminal statuses", () => {
    for (const status of ["merged", "gated", "needs-human"] as const) {
      expect(
        content.includes(`flow-pipeline-summary --status ${status}`),
        `flow-pipeline SKILL.md must call 'flow-pipeline-summary --status ${status}' ` +
          "at the corresponding post-review terminal site so the snapshot " +
          "renders above the gate-summary block.",
      ).toBe(true);
    }
  });

  it("the MERGED snapshot precedes the MERGED gate-summary, which precedes worktree removal; no standalone --phase merged fence survives", () => {
    const snapIdx = content.indexOf("flow-pipeline-summary --status merged");
    const gateIdx = content.indexOf(
      "flow-gate-summary --status merged",
      snapIdx,
    );
    const removeIdx = content.indexOf("flow-remove-worktree", gateIdx);
    expect(
      snapIdx,
      "flow-pipeline-summary --status merged is missing from the MERGED block",
    ).toBeGreaterThan(0);
    expect(
      gateIdx,
      "flow-gate-summary --status merged must appear AFTER the snapshot — " +
        "the snapshot prints above the sentinel-bearing gate block.",
    ).toBeGreaterThan(snapIdx);
    expect(
      removeIdx,
      "flow-remove-worktree must appear AFTER the merged gate-summary render — " +
        "removing the worktree first deletes the artifacts the snapshot reads.",
    ).toBeGreaterThan(gateIdx);
    // flow-gate-summary now records phase: merged itself (see the
    // terminal-emitter lint below) — a standalone `--phase merged` fence
    // would mean the write regressed to the skippable prose shape #687
    // and this bundle exist to remove.
    expect(
      content.includes("--phase merged"),
      "flow-pipeline SKILL.md must carry no standalone `--phase merged` " +
        "fence — flow-gate-summary records the terminal phase itself, " +
        "after its block reaches stdout, as a side effect of the render.",
    ).toBe(false);
  });

  it("the step-10 sweep writes filed-issues.txt for the snapshot's FOLLOW-UP ISSUES source", () => {
    expect(
      content.includes("filed-issues.txt"),
      "flow-pipeline SKILL.md step-10 sweep must redirect filed/unfiled URLs to " +
        "filed-issues.txt — the flat-file source the snapshot reads as " +
        "--filed-issues-file.",
    ).toBe(true);
  });
});

describe("gate-stage echo-verbatim recap wiring lint", () => {
  // Pins the `--echo-prose` echo-verbatim contract: the supervisor must echo
  // the helper-computed recap block VERBATIM as assistant prose (not tool
  // output, which Claude Code truncates) at every gate site, the delimiter
  // markers must match the helper's emitted markers, and the bounded field set
  // must stay pinned so the recap can't grow into a second snapshot. Mirrors
  // the `pipeline-snapshot wiring lint` describe above.

  it("documents the echo-verbatim contract subsection (prose, not tool output)", () => {
    expect(
      content.includes("echo it VERBATIM"),
      "flow-pipeline SKILL.md must instruct the supervisor to 'echo it VERBATIM' — " +
        "the recap block is mirrored, not restated from memory.",
    ).toBe(true);
    expect(
      content.includes("prose, not tool output"),
      "flow-pipeline SKILL.md must name the 'prose, not tool output' rationale — " +
        "Claude Code truncates Bash tool results, so the recap must render as " +
        "assistant prose.",
    ).toBe(true);
    expect(
      content.includes("Gate-stage echo-verbatim recap"),
      "flow-pipeline SKILL.md must carry the single-source-of-truth " +
        "'Gate-stage echo-verbatim recap' subsection that the per-site " +
        "references point at.",
    ).toBe(true);
  });

  it("names both echo-recap delimiter markers so the extraction can't drift from the helper", () => {
    for (const marker of [
      "<!-- flow-echo-recap:start -->",
      "<!-- flow-echo-recap:end -->",
    ] as const) {
      expect(
        content.includes(marker),
        `flow-pipeline SKILL.md must name the delimiter marker '${marker}' so the ` +
          "extraction instruction stays in sync with bin/lib/echo-recap.ts's " +
          "emitted markers.",
      ).toBe(true);
    }
  });

  it("wires --echo-prose at the post-review gate sites and the awaiting-approval gate", () => {
    expect(
      /flow-pipeline-summary[^\n]*--echo-prose/.test(content),
      "flow-pipeline SKILL.md must pass '--echo-prose' to flow-pipeline-summary " +
        "at the post-review gate sites (MERGED / GATED / NEEDS HUMAN / " +
        "merged-externally).",
    ).toBe(true);
    expect(
      content.includes(
        "flow-gate-summary --status awaiting-approval --echo-prose",
      ),
      "flow-pipeline SKILL.md must pass '--echo-prose' to " +
        "'flow-gate-summary --status awaiting-approval' for the plan-approval gate.",
    ).toBe(true);
  });

  it("pins the bounded recap field set so the recap can't grow open-ended", () => {
    // Anchor on the `### ` heading (not the earlier cross-reference links that
    // share the title), and slice to the subsection's end (`# Resume mode`).
    const subsectionIdx = content.indexOf("### Gate-stage echo-verbatim recap");
    expect(
      subsectionIdx,
      "the '### Gate-stage echo-verbatim recap' subsection must exist to anchor " +
        "the bounded field set.",
    ).toBeGreaterThan(0);
    const subsectionEnd = content.indexOf("# Resume mode", subsectionIdx);
    const subsection = content.slice(subsectionIdx, subsectionEnd);
    for (const field of [
      "PR URL",
      "plan-file path",
      "branch",
      "PR number",
      "PR title",
      "current phase",
      "CI verdict",
      "review verdict",
      "finding count",
      "follow-up count",
    ] as const) {
      expect(
        subsection.includes(field),
        `the echo-verbatim contract subsection must pin the bounded field '${field}' ` +
          "so the recap stays a concise re-orientation block, not a second snapshot.",
      ).toBe(true);
    }
  });
});

describe("tab-delimited @tsv read must set IFS=$'\\t'", () => {
  // Guards against the PR #333 recap-garbling regression: a `read` that
  // parses a `jq ... @tsv` line splits on the default IFS (space, tab,
  // newline) unless prefixed with `IFS=$'\t'`, so a space-bearing PR title
  // spills across the following variable(s). Every documented `read -r`
  // whose process-substitution body emits `@tsv` must carry the
  // `IFS=$'\t'` command-prefix so the split is tab-only. The regex matches
  // a `read -r` and the `@tsv` on the same logical line (the table rows are
  // single long lines; the fenced blocks keep read+jq on one line), with an
  // optional leading IFS-prefix capture group.
  const tsvReadRe = /(IFS=\$'\\t'\s+)?read\s+-r\b[^\n]*?<\s*<\([^\n]*?@tsv/g;

  it("prefixes every @tsv-sourced read with IFS=$'\\t' (no bare split)", () => {
    const matches = [...content.matchAll(tsvReadRe)];
    expect(
      matches.length,
      "expected at least the five documented recap reads sourcing a jq @tsv " +
        "stream; if this dropped to zero the anchor is matching nothing and " +
        "must be repaired.",
    ).toBeGreaterThanOrEqual(5);
    const bare = matches
      .filter((m) => m[1] === undefined)
      .map((m) => m[0].slice(0, 60));
    expect(
      bare,
      "every `read -r ... < <(jq ... @tsv ...)` in flow-pipeline SKILL.md must " +
        "be prefixed with `IFS=$'\\t'` so the recap line splits on the tab " +
        "only — an un-prefixed read garbles space-bearing PR titles across " +
        "the PR_TITLE/PR_BRANCH variables (PR #333 regression).",
    ).toEqual([]);
  });
});

describe("pr-review deferral-tracker lint", () => {
  it("the wrapper SKILL.md names flow-create-issue and no ROADMAP.md fallback", () => {
    expect(
      prReviewContent.includes("flow-create-issue"),
      "pr-review SKILL.md must reference 'flow-create-issue' (even when the " +
        "actual deferral logic lives in the Fix-Applier Subagent's instructions, " +
        "the wrapper must name the helper so a doc-only reader sees the path).",
    ).toBe(true);
    expect(
      prReviewContent.includes("ROADMAP.md"),
      "pr-review SKILL.md must NOT name a 'ROADMAP.md' fallback tracker — " +
        "GitHub Issues via flow-create-issue is the single canonical durable " +
        "tracker; the no-GH-Issues path surfaces the deferral loudly instead " +
        "of silently appending to a file that may not exist.",
    ).toBe(false);
  });

  it("the Fix-Applier Subagent's instructions wire the flow-create-issue invocation", () => {
    expect(
      fixApplierContent.includes("flow-create-issue"),
      "flow-fix-applier-instructions/SKILL.md must contain a runnable 'flow-create-issue' " +
        "invocation in the deferral path. PR #100 moved Step 6 into the subagent; " +
        "this wiring lives there now.",
    ).toBe(true);
    expect(
      fixApplierContent.includes("flow-agent,deferred-review"),
      "flow-fix-applier-instructions/SKILL.md must use the 'flow-agent,deferred-review' " +
        "label combo so deferred findings are filterable via " +
        "`gh issue list --label deferred-review`.",
    ).toBe(true);
    expect(
      fixApplierContent.includes("ROADMAP.md"),
      "flow-fix-applier-instructions/SKILL.md must NOT name a 'ROADMAP.md' fallback " +
        "tracker — when the helper exits non-zero or no GH Issues surface " +
        "exists, the deferral is surfaced loudly with an empty tracker_entry_url " +
        "rather than written to a file that may not exist.",
    ).toBe(false);
  });

  it("the Fix-Applier Subagent's instructions mandate no commit on the merged-mid-review path", () => {
    expect(
      fixApplierContent.includes(
        "do NOT commit anywhere and do NOT switch branches",
      ),
      "flow-fix-applier-instructions/SKILL.md's already-merged branch of step 7 must " +
        "carry the explicit no-commit prohibition — this pins the prose's " +
        "presence, not just its absence elsewhere, so a future edit can't " +
        "silently drop the mandate while the surrounding structure survives.",
    ).toBe(true);
  });

  it("the report template names no ROADMAP.md deferral-tracker fallback", () => {
    expect(
      reportTemplateContent.includes("ROADMAP.md"),
      "report-template.md must NOT name a 'ROADMAP.md' anchor as a deferral " +
        "tracker — the deferred-finding annotation cites the flow-create-issue " +
        "URL, or surfaces the deferral loudly with no tracker URL when the repo " +
        "has no GH Issues surface.",
    ).toBe(false);
  });
});

describe("Task-tool exemption symmetry (AGENTS.md ↔ flow-pipeline/SKILL.md)", () => {
  /**
   * Pre-strip blockquote markers so cross-line regexes match. The "Hard
   * rules" section is one large blockquote; preserving the raw form for
   * other tests in this file means we strip locally for these tests.
   */
  const skillStripped = stripBlockquoteMarkers(content);

  /**
   * Extract exemption keys from flow-pipeline/SKILL.md "Hard rules" section.
   * Format: `**Task-tool exemption #N: <skill-and-heading>.**`
   */
  function extractSkillExemptions(): string[] {
    const re = /\*\*Task-tool exemption #\d+:\s*([^*]+?)\.\*\*/g;
    return [...skillStripped.matchAll(re)].map((m) => normaliseExemption(m[1]));
  }

  /**
   * Extract exemption keys from .claude/rules/flow-supervisor-contracts.md `## Don'ts` section. Format:
   * `**Task-tool exemption: \`/flow-pipeline\` → <skill-and-heading>.**`
   * The `/flow-pipeline` → prefix is stripped so the keys align with
   * the SKILL.md side (which doesn't include the `/flow-pipeline →` prefix).
   */
  function extractRulesExemptions(): string[] {
    const re =
      /\*\*Task-tool exemption:\s*`\/flow-pipeline`\s*→\s*([^*]+?)\.\*\*/g;
    return [...supervisorRulesContent.matchAll(re)].map((m) =>
      normaliseExemption(m[1]),
    );
  }

  /**
   * Extract exemption keys from references/exemption-contracts.md — the
   * offload target for the per-exemption contract bodies. Each exemption
   * is a `## <skill-and-heading>` section whose heading text matches the
   * AGENTS.md opener name (minus the `/flow-pipeline → ` prefix). The
   * file-level `# Task-tool exemption contracts` title is an h1 and is
   * not matched. This guards the offloaded file against silent drift
   * (a section deleted, renamed, or an eighth added) — the same drift
   * class the AGENTS.md ↔ SKILL.md symmetry above prevents.
   */
  function extractContractsExemptions(): string[] {
    const re = /^## (.+)$/gm;
    return [...exemptionContractsContent.matchAll(re)].map((m) =>
      normaliseExemption(m[1]),
    );
  }

  it("flow-pipeline/SKILL.md Hard rules lists exactly 8 Task-tool exemptions", () => {
    const exemptions = extractSkillExemptions();
    expect(
      exemptions.length,
      "flow-pipeline/SKILL.md must list exactly 8 Task-tool exemption blocks " +
        "(one each for /flow-pr-review Multi-Agent Review, /flow-product-planning Discovery " +
        "Subagent, /flow-new-feature Scout Subagent, /flow-pr-review Fix-Applier Subagent, " +
        "/flow-pipeline step 10's Merge-Conflict Resolver Subagent, /flow-coder " +
        "Edit-Applier Subagent, " +
        "/flow-pr-review Step 3.5 Consolidator-Validator Subagent, and " +
        "/flow-verify Independent UI-Driver Subagent). " +
        "Found: " +
        JSON.stringify(exemptions),
    ).toBe(8);
  });

  it(".claude/rules/flow-supervisor-contracts.md '## Don'ts' lists exactly 8 Task-tool exemption bullets", () => {
    const exemptions = extractRulesExemptions();
    expect(
      exemptions.length,
      ".claude/rules/flow-supervisor-contracts.md '## Don'ts' must list exactly 8 Task-tool exemption bullets. " +
        "Found: " +
        JSON.stringify(exemptions),
    ).toBe(8);
  });

  it(".claude/rules/flow-supervisor-contracts.md and flow-pipeline/SKILL.md list the same set of exemptions", () => {
    const skill = new Set(extractSkillExemptions());
    const agents = new Set(extractRulesExemptions());
    const onlyInSkill = [...skill].filter((x) => !agents.has(x));
    const onlyInAgents = [...agents].filter((x) => !skill.has(x));
    expect(
      onlyInSkill.length,
      `Exemptions in flow-pipeline/SKILL.md but missing from AGENTS.md: ${JSON.stringify(onlyInSkill)}. ` +
        "The two files document the same set of exemptions bidirectionally; if you add one to one " +
        "side, you must add it to the other.",
    ).toBe(0);
    expect(
      onlyInAgents.length,
      `Exemptions in AGENTS.md but missing from flow-pipeline/SKILL.md: ${JSON.stringify(onlyInAgents)}. ` +
        "Add the matching `**Task-tool exemption #N: ...**` block to flow-pipeline/SKILL.md " +
        "Hard rules so the bidirectional contract holds.",
    ).toBe(0);
  });

  it("references/exemption-contracts.md lists exactly 8 contract sections", () => {
    const exemptions = extractContractsExemptions();
    expect(
      exemptions.length,
      "references/exemption-contracts.md must hold exactly 8 `## ` contract " +
        "sections (one per Task-tool exemption). Found: " +
        JSON.stringify(exemptions),
    ).toBe(8);
  });

  it("references/exemption-contracts.md matches the .claude/rules/flow-supervisor-contracts.md exemption set", () => {
    const contracts = new Set(extractContractsExemptions());
    const agents = new Set(extractRulesExemptions());
    const onlyInContracts = [...contracts].filter((x) => !agents.has(x));
    const onlyInAgents = [...agents].filter((x) => !contracts.has(x));
    expect(
      onlyInContracts.length,
      `Sections in references/exemption-contracts.md but missing from .claude/rules/flow-supervisor-contracts.md openers: ${JSON.stringify(onlyInContracts)}. ` +
        "The offloaded contract file and the .claude/rules/flow-supervisor-contracts.md `## Don'ts` openers enumerate the same " +
        "eight exemptions; a section heading must match its rule-file opener name (minus the " +
        "`/flow-pipeline → ` prefix) so a reader hopping the rule file → references lands on the right section.",
    ).toBe(0);
    expect(
      onlyInAgents.length,
      `AGENTS.md openers but missing from references/exemption-contracts.md: ${JSON.stringify(onlyInAgents)}. ` +
        "Every offloaded exemption needs its full contract body in the references file so the " +
        "trimmed AGENTS.md bullet stays discoverable in ≤2 hops.",
    ).toBe(0);
  });

  it("flow-pipeline/SKILL.md Hard rules preamble references eight exemptions", () => {
    expect(
      skillStripped.match(
        /the\s+\*\*only eight\*\*\s+authorised\s+Task-tool\s+fan-out\s+sites/,
      ),
      "flow-pipeline/SKILL.md Hard rules preamble must say 'the **only eight** authorised " +
        "Task-tool fan-out sites'. If you added or removed an exemption, update the count " +
        "in the preamble too — the count is bidirectional with the block list below.",
    ).toBeTruthy();
  });

  it("flow-pipeline/SKILL.md Hard rules opening references eight Task-tool exceptions", () => {
    expect(
      skillStripped.match(
        /the\s+eight\s+narrowly-named Task-tool exceptions that\s+follow/,
      ),
      "flow-pipeline/SKILL.md Hard rules opening must say 'the eight narrowly-named " +
        "Task-tool exceptions that follow'. Drift here means a future reader sees a count " +
        "that doesn't match the exemption blocks.",
    ).toBeTruthy();
  });

  it("AGENTS.md upstream prose references eight exceptions", () => {
    expect(
      agentsContent.match(/\*\*with eight narrowly-named exceptions\*\*/),
      "AGENTS.md ## Supervisor and sub-skills must say '**with eight narrowly-named exceptions**'. " +
        "The count must match the bullet list under ## Don'ts.",
    ).toBeTruthy();
    expect(
      agentsContent.match(/The eight\s+named exceptions are/),
      "AGENTS.md ## Don'ts parent bullet must say 'The eight named exceptions are'. " +
        "Drift here is the most likely landmine when adding a new exemption.",
    ).toBeTruthy();
    expect(
      agentsContent.match(
        /the\s+\*\*only eight\*\*\s+authorised\s+Task-tool\s+fan-out\s+sites/,
      ),
      "AGENTS.md ## Don'ts closer must say 'the **only eight** authorised Task-tool fan-out sites'. " +
        "Same count, same wording as flow-pipeline/SKILL.md's closer.",
    ).toBeTruthy();
  });

  it("flow-pipeline/SKILL.md Verification (this skill) lists all eight exemptions by name", () => {
    const verificationSection =
      content.split("# Verification")[1] ??
      content.split("# Verification (this skill)")[1] ??
      "";
    expect(
      verificationSection.includes("Independent Multi-Agent Review"),
      "flow-pipeline/SKILL.md Verification section must reference 'Independent Multi-Agent Review' " +
        "as one of the named Task-tool exemptions.",
    ).toBe(true);
    expect(
      verificationSection.includes("Independent Discovery Subagent"),
      "flow-pipeline/SKILL.md Verification section must reference 'Independent Discovery Subagent' " +
        "as one of the named Task-tool exemptions.",
    ).toBe(true);
    expect(
      verificationSection.includes("Independent Scout Subagent"),
      "flow-pipeline/SKILL.md Verification section must reference 'Independent Scout Subagent' " +
        "as one of the named Task-tool exemptions.",
    ).toBe(true);
    expect(
      verificationSection.includes("Fix-Applier Subagent"),
      "flow-pipeline/SKILL.md Verification section must reference 'Fix-Applier Subagent' " +
        "as one of the named Task-tool exemptions.",
    ).toBe(true);
    expect(
      verificationSection.includes("Merge-Conflict Resolver Subagent"),
      "flow-pipeline/SKILL.md Verification section must reference 'Merge-Conflict Resolver Subagent' " +
        "as one of the named Task-tool exemptions.",
    ).toBe(true);
    expect(
      verificationSection.includes("Independent Edit-Applier Subagent"),
      "flow-pipeline/SKILL.md Verification section must reference 'Independent Edit-Applier Subagent' " +
        "as one of the named Task-tool exemptions. The sixth exemption was added in the " +
        "/flow-coder refactor; this list must enumerate all eight.",
    ).toBe(true);
    expect(
      verificationSection.includes(
        "Independent Consolidator-Validator Subagent",
      ),
      "flow-pipeline/SKILL.md Verification section must reference 'Independent Consolidator-Validator Subagent' " +
        "as one of the named Task-tool exemptions. The seventh exemption was added in the " +
        "/flow-pr-review Step 3.5 Consolidator-Validator refactor; this list must enumerate all eight.",
    ).toBe(true);
    expect(
      verificationSection.includes("Independent UI-Driver Subagent"),
      "flow-pipeline/SKILL.md Verification section must reference 'Independent UI-Driver Subagent' " +
        "as one of the named Task-tool exemptions. The eighth exemption was added in the " +
        "/flow-verify UI-smoke refactor; this list must enumerate all eight.",
    ).toBe(true);
  });

  // Pins references/task-tool-exemption-preamble.md's "all <N> Task-tool"
  // numeral to the count derived from extractRulesExemptions() (the same
  // helper the exactly-9 assertions above use) rather than a hardcoded
  // literal, so a tenth exemption landing without updating the preamble's
  // prose goes red here instead of silently drifting (the six → nine drift
  // this case guards against recurring).
  const NUMBER_WORDS = [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
    "thirteen",
    "fourteen",
    "fifteen",
  ];
  const numberToEnglish = (n: number): string => NUMBER_WORDS[n] ?? String(n);

  it("references/task-tool-exemption-preamble.md's exemption-count numeral matches .claude/rules/flow-supervisor-contracts.md's derived count", () => {
    const expectedCount = extractRulesExemptions().length;
    const expectedNumeral = numberToEnglish(expectedCount);
    const preambleContent = fs.readFileSync(
      path.resolve(
        HERE,
        "..",
        "skills",
        "pipeline",
        "flow-pr-review",
        "references",
        "task-tool-exemption-preamble.md",
      ),
      "utf8",
    );
    expect(
      preambleContent.includes(`all ${expectedNumeral} Task-tool`),
      "references/task-tool-exemption-preamble.md must say " +
        `'all ${expectedNumeral} Task-tool' — derived from .claude/rules/flow-supervisor-contracts.md's ` +
        `${expectedCount} exemption bullets (extractRulesExemptions()), not ` +
        "a hardcoded numeral. This is the count-drift guard for the six → " +
        "nine correction: if a tenth exemption lands, this numeral must " +
        "move to 'ten' in the same PR.",
    ).toBe(true);
  });

  it(".claude/rules/flow-supervisor-contracts.md's 'Shared rationale for the N Task-tool exemptions' numeral matches the derived count", () => {
    const expectedCount = extractRulesExemptions().length;
    const expectedNumeral = numberToEnglish(expectedCount);
    expect(
      supervisorRulesContent.includes(
        `Shared rationale for the ${expectedNumeral} Task-tool exemptions`,
      ),
      ".claude/rules/flow-supervisor-contracts.md's '## Don'ts' must say " +
        `'Shared rationale for the ${expectedNumeral} Task-tool exemptions' — ` +
        `derived from extractRulesExemptions()'s ${expectedCount} bullets, ` +
        "not a hardcoded numeral. Guards the exact drift this PR fixed " +
        "(the opener said 'eight' while the bullets below it numbered seven).",
    ).toBe(true);
  });

  it("removed scaffolds (pr-review-gatekeeper, Verify-Retry-Loop, verify-loop-instructions) never reappear", () => {
    const banned = [
      "flow-verify-prep",
      "Verify-Retry-Loop Subagent",
      "Gatekeeper Subagent",
      "flow-verify-loop-instructions",
    ];
    const roots = ["skills", "agents", "references", ".claude/rules"];
    const files: string[] = [path.resolve(HERE, "..", "AGENTS.md")];
    for (const root of roots) {
      const rootPath = path.resolve(HERE, "..", root);
      if (!fs.existsSync(rootPath)) continue;
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.name.endsWith(".md")) files.push(full);
        }
      };
      walk(rootPath);
    }
    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      for (const phrase of banned) {
        expect(
          text.includes(phrase),
          `${path.relative(path.resolve(HERE, ".."), file)} must not mention ` +
            `'${phrase}' — this scaffold was removed; only docs/eval/ may ` +
            "keep historical mentions.",
        ).toBe(false);
      }
    }
  });
});

describe("always-loaded context budget (helper-measured)", () => {
  /**
   * Replaces the old hand-maintained `AGENTS.md char-count budget` ledger
   * (19 commits of raise-the-constant history) with a helper-measured
   * budget over the ACTUAL always-loaded set: CLAUDE.md + its resolved
   * @import chain + any `.claude/rules/*.md` lacking a `paths:` key. A
   * budget that only measured AGENTS.md's own length could be dodged by
   * moving prose into a second unscoped import; summing the helper's eager
   * set closes that gap. ALWAYS_LOADED_BUDGET is set to the smallest
   * multiple of 500 at or above the measured eager-chars figure once every
   * pinned anchor (Output-style openers, Compact Instructions, the
   * Task-tool exemption pointer, the eight-exemption count) is kept —
   * measured via `bun bin/flow-context-budget.ts --json` at the
   * p6-context-budget diet (2026-09-09), post-diet eager set is
   * CLAUDE.md + AGENTS.md only. On a future trim, lower this constant
   * rather than letting silent headroom regrow; on a future addition that
   * cannot fit, offload the addition to a `.claude/rules/*.md` file with a
   * `paths:` key (lazy-loaded) before raising this budget.
   */
  const ALWAYS_LOADED_BUDGET = 10_000;
  const HEADROOM_CAP = 1_500;
  const CORE_LINE_LIMIT = 200;

  it("the eager always-loaded set stays within budget", async () => {
    const { resolveAlwaysLoaded } = await import("./flow-context-budget");
    const repoRoot = path.resolve(HERE, "..");
    const { alwaysLoaded } = await resolveAlwaysLoaded(repoRoot);
    const eagerChars = alwaysLoaded.totals.chars;
    expect(
      eagerChars,
      `The always-loaded set (CLAUDE.md + @imports + unscoped .claude/rules) is ` +
        `${eagerChars} chars; budget is ${ALWAYS_LOADED_BUDGET}. Offload the ` +
        `addition to a \`paths:\`-scoped file under .claude/rules/ (see ` +
        `.claude/rules/flow-supervisor-contracts.md for the pattern) rather ` +
        `than raising this budget.`,
    ).toBeLessThanOrEqual(ALWAYS_LOADED_BUDGET);
    expect(
      ALWAYS_LOADED_BUDGET - eagerChars,
      `The budget has ${ALWAYS_LOADED_BUDGET - eagerChars} chars of headroom ` +
        `over the measured eager set, above the ${HEADROOM_CAP}-char cap — on ` +
        `a trim, lower ALWAYS_LOADED_BUDGET to match rather than leaving ` +
        `silent headroom.`,
    ).toBeLessThanOrEqual(HEADROOM_CAP);
    const eagerBasenames = alwaysLoaded.files
      .map((f) => path.basename(f.path))
      .sort();
    expect(
      eagerBasenames,
      `The eager set must be exactly CLAUDE.md + AGENTS.md — found: ${JSON.stringify(eagerBasenames)}. ` +
        `A third eager file (or a .claude/rules/*.md missing its \`paths:\` key) ` +
        `means a rule file is loading unconditionally; give it a \`paths:\` key.`,
    ).toEqual(["AGENTS.md", "CLAUDE.md"]);
  });

  it("AGENTS.md stays at or under the 200-line core-file limit", () => {
    const lineCount = agentsContent.split("\n").length;
    expect(
      lineCount,
      `AGENTS.md is ${lineCount} lines; the always-loaded core must stay <= ` +
        `${CORE_LINE_LIMIT} lines. Offload surface-specific detail to ` +
        `.claude/rules/ instead of growing the core.`,
    ).toBeLessThanOrEqual(CORE_LINE_LIMIT);
  });

  it("AGENTS.md carries zero Task-tool exemption openers (moved to .claude/rules/flow-supervisor-contracts.md)", () => {
    expect(
      agentsContent.includes("Task-tool exemption:"),
      "AGENTS.md must not carry any 'Task-tool exemption:' opener — the full " +
        "catalogue lives in .claude/rules/flow-supervisor-contracts.md, loaded " +
        "only when an agent touches skills/, agents/, references/, or templates/.",
    ).toBe(false);
  });

  it(".claude/rules/flow-supervisor-contracts.md carries all eight Task-tool exemption openers (bidirectional with the core-file pin above)", () => {
    const count = (
      supervisorRulesContent.match(/Task-tool exemption: `\/flow-pipeline`/g) ??
      []
    ).length;
    expect(
      count,
      `.claude/rules/flow-supervisor-contracts.md must carry exactly 8 ` +
        `'Task-tool exemption: \`/flow-pipeline\`' openers; found ${count}.`,
    ).toBe(8);
  });

  it("both rule files carry a paths: frontmatter key (lazy-loaded, not eager)", async () => {
    const { hasPathsFrontmatter } = await import("./flow-context-budget");
    expect(
      hasPathsFrontmatter(supervisorRulesContent),
      ".claude/rules/flow-supervisor-contracts.md must carry a `paths:` " +
        "frontmatter key — without it, the file loads unconditionally and " +
        "defeats the always-loaded-budget diet.",
    ).toBe(true);
    expect(
      hasPathsFrontmatter(binRulesContent),
      ".claude/rules/flow-bin-conventions.md must carry a `paths:` " +
        "frontmatter key — without it, the file loads unconditionally and " +
        "defeats the always-loaded-budget diet.",
    ).toBe(true);
  });

  it(".claude/rules/flow-supervisor-contracts.md points at docs/skill-description-convention.md, and the document exists", () => {
    expect(
      supervisorRulesContent.includes("docs/skill-description-convention.md"),
      "the lazy skills/** rule is the zero-cost home for the pointer — " +
        "#852 refused a `## Where to look` row on the ALWAYS_LOADED_BUDGET " +
        "measurement",
    ).toBe(true);
    const docPath = path.resolve(
      HERE,
      "..",
      "docs/skill-description-convention.md",
    );
    expect(
      fs.existsSync(docPath),
      "a deleted document leaves a dangling pointer",
    ).toBe(true);
    expect(
      fs.statSync(docPath).size,
      "a deleted or gutted document leaves a dangling pointer",
    ).toBeGreaterThan(500);
  });

  /**
   * TEMPLATE_CORE_BUDGET covers the CONSUMER-facing template core
   * (templates/AGENTS.md.template) after the p2-context-diet-template-skills
   * split moved UI validation into templates/rules/ and the trigger-less
   * sections into templates/references/. Measured via
   * `bun bin/flow-context-budget.ts --json`'s `templatePayload.core`; set to
   * the smallest multiple of 500 at or above the measured chars. On a future
   * trim, lower this constant rather than letting silent headroom regrow; on
   * a future addition that cannot fit, offload it to templates/rules/ (a
   * `paths:`-scoped rule) or templates/references/ (a routing-table pointer)
   * rather than raising this budget.
   */
  const TEMPLATE_CORE_BUDGET = 8_000;
  // Raised 3_000 -> 3_050 (flow-metrics core skill): its always-loaded
  // description adds ~95 tokens (measured total 2954 -> 3049).
  // Raised 3_050 -> 3_183 (flow-system-design core skill): its always-loaded
  // description adds ~114 tokens and the flow-metrics SKIP clause ~19 (measured
  // total 3049 -> 3183).
  const SKILL_FRONTMATTER_BUDGET = 3_183;
  // Token-scale counterpart to HEADROOM_CAP (which is char-scale, for the
  // two char-based budgets above): SKILL_FRONTMATTER_BUDGET is measured in
  // tokens, so it needs its own cap rather than reusing HEADROOM_CAP's
  // char-scale number.
  const FRONTMATTER_HEADROOM_CAP = 200;

  it("the consumer template carries no repo-relative docs/ pointer, and every flow blob/main URL it cites exists on disk", () => {
    const urlRe =
      /https:\/\/github\.com\/gavingolden\/flow\/blob\/main\/([^\s`)>"]+)/g;
    // Strip the blob/main URLs before checking for a bare docs/ pointer —
    // otherwise the docs/ segment inside a legitimate cited URL would trip
    // the guard. What remains is checked broadly (backtick, bare prose, or
    // markdown link), not just the backtick-prefixed case, so a future edit
    // can't reintroduce a repo-relative docs/ pointer in prose form and
    // still pass.
    const withoutFlowUrls = agentsTemplateContent.replace(urlRe, "");
    expect(
      /(^|[\s`(\[])docs\//m.test(withoutFlowUrls),
      "flow install ships skills/, agents/, bin/ only — a consumer cannot " +
        "follow a repo-relative docs/ path; cite the file by its " +
        "https://github.com/gavingolden/flow/blob/main/ URL instead",
    ).toBe(false);
    const matches = Array.from(agentsTemplateContent.matchAll(urlRe));
    expect(
      matches.length,
      "expected at least one https://github.com/gavingolden/flow/blob/main/ " +
        "URL citing a doc in templates/AGENTS.md.template",
    ).toBeGreaterThan(0);
    for (const m of matches) {
      const target = path.resolve(HERE, "..", m[1]);
      expect(
        fs.existsSync(target),
        `templates/AGENTS.md.template cites ${m[0]}, but ${m[1]} does not ` +
          "exist on disk.",
      ).toBe(true);
    }
  });

  it("the consumer template core stays within TEMPLATE_CORE_BUDGET", async () => {
    const { resolveTemplatePayload } = await import("./flow-context-budget");
    const repoRoot = path.resolve(HERE, "..");
    const { core } = await resolveTemplatePayload(repoRoot);
    const coreChars = core.totals.chars;
    expect(
      coreChars,
      `templates/AGENTS.md.template is ${coreChars} chars; budget is ` +
        `${TEMPLATE_CORE_BUDGET}. Offload the addition to templates/rules/ ` +
        "(a `paths:`-scoped rule) or templates/references/ (linked from the " +
        "core's `## Where to look` table) rather than raising this budget.",
    ).toBeLessThanOrEqual(TEMPLATE_CORE_BUDGET);
  });

  it("the consumer template core stays within HEADROOM_CAP of TEMPLATE_CORE_BUDGET", async () => {
    const { resolveTemplatePayload } = await import("./flow-context-budget");
    const repoRoot = path.resolve(HERE, "..");
    const { core } = await resolveTemplatePayload(repoRoot);
    const coreChars = core.totals.chars;
    expect(
      TEMPLATE_CORE_BUDGET - coreChars,
      `The budget has ${TEMPLATE_CORE_BUDGET - coreChars} chars of headroom ` +
        `over the measured template core, above the ${HEADROOM_CAP}-char cap ` +
        "— on a trim, lower TEMPLATE_CORE_BUDGET to match rather than " +
        "leaving silent headroom.",
    ).toBeLessThanOrEqual(HEADROOM_CAP);
  });

  it("the consumer template core keeps the always-loaded safety rules", () => {
    // The new budget lints above (TEMPLATE_CORE_BUDGET, CORE_LINE_LIMIT)
    // instruct the next author to offload content OUT of the core when it
    // grows — with nothing asserting what must never be offloaded. Without
    // this guard, a future trim could push a safety subsection behind a
    // paths:-scoped rule or a routing row, and every check above would
    // still pass: a session that works through bash/grep alone loads no
    // paths:-scoped rule and no routing-row target, so moving an approval
    // or safety rule out of the core silently deletes it for that session.
    for (const heading of [
      "## Safety (Sandbox Disabled)",
      "### Reversibility Principle",
      "### Requires Approval",
      "### Forbidden (No Exceptions)",
      "### Pre-Push Hook",
      "### Command Execution",
      "### Committing",
      "## Hardening",
      "## Security",
    ]) {
      expect(
        agentsTemplateContent.includes(heading),
        `templates/AGENTS.md.template must keep '${heading}' in the ` +
          "always-loaded core: a session that works through bash/grep " +
          "alone loads no paths:-scoped rule and no routing-row target, " +
          "so moving an approval or safety rule out of the core deletes " +
          "it for that session. Offload something else to fit the budget.",
      ).toBe(true);
    }
  });

  it("the consumer template core stays at or under CORE_LINE_LIMIT lines", async () => {
    const { resolveTemplatePayload } = await import("./flow-context-budget");
    const repoRoot = path.resolve(HERE, "..");
    const { core } = await resolveTemplatePayload(repoRoot);
    const coreLines = core.totals.lines;
    expect(
      coreLines,
      `templates/AGENTS.md.template is ${coreLines} lines; the consumer ` +
        `template core must stay <= ${CORE_LINE_LIMIT} lines. Offload ` +
        "surface-specific detail to templates/rules/ or templates/references/ " +
        "instead of growing the core.",
    ).toBeLessThanOrEqual(CORE_LINE_LIMIT);
  });

  it("every templates/rules/*.md file carries a paths: frontmatter key (lazy-loaded)", async () => {
    const { hasPathsFrontmatter } = await import("./flow-context-budget");
    const rulesDir = path.resolve(HERE, "..", "templates", "rules");
    const entries = fs.existsSync(rulesDir)
      ? fs.readdirSync(rulesDir).filter((f) => f.endsWith(".md"))
      : [];
    expect(
      entries.length,
      "templates/rules/ must contain at least one *.md rule file.",
    ).toBeGreaterThan(0);
    for (const entry of entries) {
      const content = fs.readFileSync(path.join(rulesDir, entry), "utf8");
      expect(
        hasPathsFrontmatter(content),
        `templates/rules/${entry} must carry a \`paths:\` frontmatter key — ` +
          "without it, the file is eager-loaded once copied under an " +
          "adopting repo's .claude/rules/, defeating the point of the split.",
      ).toBe(true);
    }
  });

  it("every ## Where to look routing row in templates/AGENTS.md.template resolves relative to templates/ and names the right target", () => {
    const templatesRoot = path.resolve(HERE, "..", "templates");
    const tableMatch = agentsTemplateContent.match(
      /## Where to look\n\n\| You want \| Read \|\n\|---\|---\|\n([\s\S]*?)\n\n/,
    );
    expect(
      tableMatch,
      "templates/AGENTS.md.template must carry a `## Where to look` table " +
        "immediately after the opening paragraph.",
    ).not.toBeNull();
    const rows = (tableMatch?.[1] ?? "")
      .split("\n")
      .filter((line) => line.startsWith("|"));
    expect(
      rows.length,
      "the `## Where to look` table must carry at least one routing row.",
    ).toBeGreaterThan(0);
    for (const row of rows) {
      const cells = row
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      const [wantCell, readCell] = cells;
      const target = readCell.replace(/`/g, "");
      const targetPath = path.resolve(templatesRoot, target);
      expect(
        fs.existsSync(targetPath),
        `## Where to look row target '${target}' must resolve relative to ` +
          "templates/ (the core keeps its .md.template suffix, so " +
          "flow-md-validate cannot catch a broken row here).",
      ).toBe(true);
      const targetContent = fs.readFileSync(targetPath, "utf8");
      const phrases = wantCell.split(/[,/]/).map((p) => p.trim());
      const everyPhraseIsAHeading = phrases.every((phrase) => {
        const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp(`^#{2,3}\\s+.*${escaped}`, "im").test(targetContent);
      });
      expect(
        everyPhraseIsAHeading,
        `${target} must contain a heading matching EVERY one of the row's ` +
          `'You want' phrases (${JSON.stringify(phrases)}) — a row that ` +
          "still names a topic after the section it points to was deleted " +
          "would silently keep passing under a partial (some()) match.",
      ).toBe(true);
    }
  });

  it("the installed-skill frontmatter total stays within SKILL_FRONTMATTER_BUDGET", async () => {
    const { estimateFrontmatterCost } = await import("./lib/transcript-audit");
    const repoRoot = path.resolve(HERE, "..");
    const { total } = await estimateFrontmatterCost(
      path.join(repoRoot, "skills"),
    );
    expect(
      total,
      `Installed-skill frontmatter totals ~${total} tokens; budget is ` +
        `${SKILL_FRONTMATTER_BUDGET}. Trim the offending skill's ` +
        "`description:` field per docs/skill-description-convention.md " +
        "rather than raising this budget.",
    ).toBeLessThanOrEqual(SKILL_FRONTMATTER_BUDGET);
  });

  it("the installed-skill frontmatter total stays within FRONTMATTER_HEADROOM_CAP of SKILL_FRONTMATTER_BUDGET", async () => {
    const { estimateFrontmatterCost } = await import("./lib/transcript-audit");
    const repoRoot = path.resolve(HERE, "..");
    const { total } = await estimateFrontmatterCost(
      path.join(repoRoot, "skills"),
    );
    expect(
      SKILL_FRONTMATTER_BUDGET - total,
      `The budget has ${SKILL_FRONTMATTER_BUDGET - total} tokens of ` +
        "headroom over the measured frontmatter total, above the " +
        `${FRONTMATTER_HEADROOM_CAP}-token cap — on a trim (per ` +
        "docs/skill-description-convention.md), lower SKILL_FRONTMATTER_BUDGET to " +
        "match rather than leaving silent headroom.",
    ).toBeLessThanOrEqual(FRONTMATTER_HEADROOM_CAP);
  });
});

describe("auto-issue-create fire-site enumeration lint", () => {
  /**
   * Three documents independently enumerate the sites `flow-create-issue`
   * may fire from, and nothing pinned them to each other. They drifted:
   * AGENTS.md said four, references/git-workflow.md said two, and
   * flow-pipeline/SKILL.md's own blockquote — the one an in-session
   * supervisor actually reads — also said two.
   *
   * This pins all three to the same count and the same five sites, so the
   * next fire site cannot land in one document and silently rot in the
   * other two.
   */
  const GIT_WORKFLOW_PATH = path.resolve(
    HERE,
    "..",
    "references",
    "git-workflow.md",
  );
  const gitWorkflowContent = fs.readFileSync(GIT_WORKFLOW_PATH, "utf8");

  /** One regex per named site, matched against each enumeration passage. */
  const SITE_MARKERS: ReadonlyArray<readonly [string, RegExp]> = [
    ["pr-review Step 6 deferral", /Step 6 deferral/],
    ["fix-applier merged-mid-review consolidated issue", /merges mid-review/],
    ["pr-review Step 5 retrospective", /Step 5 retrospective/],
    ["flow-pipeline Step 10 post-merge sweep", /Step 10 post-merge sweep/],
    ["flow-untracked file <n>", /flow-untracked file `?<n>`?/],
    ["flow-file-issue hand-filed path", /flow-file-issue/],
  ];

  /**
   * Slice the enumeration passage out of a document: from the first mention
   * of `flow-create-issue` firing through the end of that passage. Kept
   * generous (1200 chars) so a reflow cannot push a site marker out of the
   * window, but bounded so an unrelated later mention cannot satisfy it.
   *
   * The slice is whitespace-normalised — blockquote `>` prefixes and list
   * indentation stripped, runs of whitespace collapsed to one space —
   * because all three passages are hard-wrapped prose. Without this, a site
   * name that happens to straddle a line break ("Step 6\n> deferral path")
   * reads as absent and the lint fails on formatting rather than on drift.
   */
  function enumerationPassage(source: string, label: string): string {
    const start = source.search(
      /`flow-create-issue` (?:may )?fires? only from|Auto-issue-create exemption:/,
    );
    expect(
      start,
      `${label} must contain an auto-issue-create fire-site enumeration ` +
        `(a "\`flow-create-issue\` fires only from …" sentence, or the ` +
        `"Auto-issue-create exemption:" bullet). None found — if the wording ` +
        `moved, update this lint alongside it rather than deleting it.`,
    ).toBeGreaterThanOrEqual(0);
    return source
      .slice(start, start + 1200)
      .replace(/^[ \t]*>?[ \t]*/gm, "")
      .replace(/\s+/g, " ");
  }

  const PASSAGES: ReadonlyArray<readonly [string, string]> = [
    [
      ".claude/rules/flow-supervisor-contracts.md",
      enumerationPassage(
        supervisorRulesContent,
        ".claude/rules/flow-supervisor-contracts.md",
      ),
    ],
    [
      "references/git-workflow.md",
      enumerationPassage(gitWorkflowContent, "references/git-workflow.md"),
    ],
    [
      "skills/pipeline/flow-pipeline/SKILL.md",
      enumerationPassage(content, "skills/pipeline/flow-pipeline/SKILL.md"),
    ],
  ];

  it.each(PASSAGES)("%s names all five fire sites", (label, passage) => {
    for (const [site, re] of SITE_MARKERS) {
      expect(
        re.test(passage),
        `${label}'s auto-issue-create enumeration omits the "${site}" site. ` +
          `All three enumerations (AGENTS.md, references/git-workflow.md, ` +
          `skills/pipeline/flow-pipeline/SKILL.md) must name the same set — ` +
          `they have drifted apart before.`,
      ).toBe(true);
    }
  });

  it.each(PASSAGES)("%s states the count as five", (label, passage) => {
    // The three passages count differently: AGENTS.md spells it ("these
    // five sites"), flow-pipeline/SKILL.md letters it ("(a) … (e)"), and
    // git-workflow.md does both. Accept either form, and treat an "(f)"
    // as drift — a sixth site must update every document, not just one.
    const spelled = /\bfive\b/i.test(passage);
    const lettered = /\(e\)/.test(passage) && !/\(f\)/.test(passage);
    expect(
      spelled || lettered,
      `${label}'s auto-issue-create enumeration must state five sites — ` +
        `either spelled ("five") or lettered through "(e)" with no "(f)". ` +
        `A stale count is how this drifted last time: the prose listed the ` +
        `sites correctly while the count still said two. When a sixth site ` +
        `is added, update the count in all three documents and this lint.`,
    ).toBe(true);
  });
});

describe("cheap-model fan-out subagent_type wiring lint", () => {
  // Pins the two always-cheap fan-out spawn sites to their cheap-model agent
  // definitions (agents/flow-fix-applier.md, agents/flow-ui-driver.md) with a
  // general-purpose fallback, and confirms each site still passes its
  // per-spawn model: override so the per-phase model flags keep working. A
  // future edit that reverts either site to a bare `subagent_type:
  // general-purpose` (dropping the sonnet-default model routing) goes red
  // here. Both definitions carry `effort: medium` as a fallback beneath the
  // per-spawn `effort:` argument `flow-spawn-effort` resolves on Claude Code
  // 2.1.292+ (the fallback applies on older builds or when a site omits it).

  // Shared negation vocabulary + clause-splitting helper for the two
  // "never mandates an X" prose-detector lints below (force-push,
  // base-branch-write). A mention naming the pattern as something to AVOID
  // (a NEVER-prohibition, or otherwise negated prose) is not a mandate.
  // Scope the negation to the CLAUSE holding the match rather than to a
  // character window around it: a Troubleshooting-table row keeps its whole
  // entry on one physical line, so both "anywhere on the line" and a fixed
  // ±N-char window let a real mandate hide behind an unrelated NEVER clause
  // in the same row. Splitting on sentence/table-cell boundaries makes the
  // prohibition have to govern the mention itself.
  const NEGATION = /\b(never|not|don't|do not|avoid)\b/i;
  const mandatesClause = (
    pattern: RegExp,
    text: string,
    extra?: (clause: string) => boolean,
  ): boolean =>
    text
      .split("\n")
      .some((line) =>
        line
          .split(/[.;|]/)
          .some(
            (clause) =>
              pattern.test(clause) &&
              (extra ? extra(clause) : true) &&
              !NEGATION.test(clause),
          ),
      );

  it("the pr-review fix-applier spawn site names flow-fix-applier with a general-purpose fallback", () => {
    expect(
      prReviewContent.includes("subagent_type: $FIX_APPLIER_SUBAGENT"),
      "pr-review SKILL.md Fix-Applier spawn must use `subagent_type: $FIX_APPLIER_SUBAGENT` " +
        "so the resolved cheap-model agent (or the general-purpose fallback) is passed.",
    ).toBe(true);
    expect(
      prReviewContent.includes(
        "FIX_APPLIER_SUBAGENT=flow-module-core:flow-fix-applier",
      ),
      "pr-review SKILL.md must resolve FIX_APPLIER_SUBAGENT to " +
        "`flow-module-core:flow-fix-applier` — the agents/flow-fix-applier.md " +
        "definition that falls back to a literal sonnet default.",
    ).toBe(true);
    expect(
      /FIX_APPLIER_SUBAGENT=general-purpose/.test(prReviewContent),
      "pr-review SKILL.md fix-applier site must fall back to `general-purpose` when the " +
        "flow-fix-applier definition is not symlinked.",
    ).toBe(true);
    expect(
      prReviewContent.includes("modelFixApplier"),
      "pr-review SKILL.md fix-applier site must still resolve the per-spawn fixApplier " +
        "model override so the per-phase model flags keep working.",
    ).toBe(true);
    // Guard the actual per-spawn wiring — not just the state field name —
    // mirroring the verify site's `model: "$VERIFY_MODEL"` pass-through check.
    // The fixApplier resolution puts the model in FIX_APPLIER_MODEL and passes
    // it as the Task call's per-spawn `model:`; a future edit that drops the
    // pass-through while keeping the `state.modelFixApplier` field reference
    // would otherwise leave the weaker `modelFixApplier`-only check green.
    expect(
      prReviewContent.includes("FIX_APPLIER_MODEL="),
      "pr-review SKILL.md fix-applier site must resolve the per-spawn model into " +
        "FIX_APPLIER_MODEL so it can be passed at the Task call.",
    ).toBe(true);
    expect(
      /FIX_APPLIER_MODEL[\s\S]{0,500}per-spawn `model:`/.test(prReviewContent),
      "pr-review SKILL.md fix-applier site must pass the resolved FIX_APPLIER_MODEL as " +
        "the Task call's per-spawn `model:` — mirroring the verify site's literal " +
        '`model: "$VERIFY_MODEL"` pass-through guard, not just naming the state field.',
    ).toBe(true);
  });

  it("the cheap-model fan-out agent definition does not pin a model; its `effort: medium` is only a fallback (per-spawn overrides must win)", () => {
    for (const name of ["flow-fix-applier.md"] as const) {
      const agentPath = path.resolve(HERE, "..", "agents", "core", name);
      expect(
        fs.existsSync(agentPath),
        `agents/${name} must exist — it is the cheap-model definition the spawn site resolves.`,
      ).toBe(true);
      const body = fs.readFileSync(agentPath, "utf8");
      const frontmatter = body.split("---")[1] ?? "";
      expect(
        /^model:/m.test(frontmatter),
        `agents/${name} frontmatter must NOT pin a 'model:' — the per-spawn model: ` +
          "override must win so the per-phase model flags keep working.",
      ).toBe(false);
      expect(
        /^effort:\s*medium\s*$/m.test(frontmatter),
        `agents/${name} frontmatter must carry 'effort: medium' — the ` +
          "deterministic fallback beneath the per-spawn effort: argument, " +
          "for builds before 2.1.292 or a spawn site that omits it.",
      ).toBe(true);
    }
  });

  // Frontmatter policy for the full thirteen-definition set
  // (p4-review-agents + p4-pipeline-agents): mechanical roles pin a cheap
  // sonnet-default model and the subagent_type wiring (checked above and
  // re-checked here), and NO row carries `effort:` except the three with a
  // built-in per-spawn default — fix-applier, ui-driver and the product
  // review lens (`wantEffort: "medium"`, mirrored by `effortDefault` in
  // `model-routing-table.ts`) — where it is a floor beneath the per-spawn
  // `effort:` argument; session effort and the spawn site's
  // per-spawn/config-threaded model win everywhere else. flow-discovery
  // is the one row with `inheritsAllTools: true` — plan Decision
  // analysis 2 deliberately leaves it with no `tools:` allowlist
  // (discovery's research + design-artifact passes span Bash/WebFetch/
  // MCP surfaces a fixed allowlist would silently break), so the
  // tools-presence assert below is skipped for that row only.
  const AGENT_FRONTMATTER_POLICY: Array<{
    file: string;
    wantModel?: string;
    wantTools?: string;
    inheritsAllTools?: boolean;
    wantMemory?: "local";
    wantMaxTurns?: number;
    wantSkills?: string;
    wantEffort?: string;
  }> = [
    {
      file: "flow-fix-applier.md",
      wantTools:
        "Bash, Edit, Write, Read, ToolSearch, Skill, mcp__chrome-devtools__\\*",
      wantMaxTurns: 200,
      wantSkills: "flow-fix-applier-instructions",
      wantEffort: "medium",
    },
    {
      file: "flow-consolidator.md",
      wantSkills: "flow-consolidator-instructions",
    },
    {
      file: "flow-review-bug-detection.md",
      wantTools: "Read, Grep, Glob, Write",
    },
    {
      file: "flow-review-intent-guess.md",
      wantTools: "Read, Grep, Glob, Write",
    },
    { file: "flow-review-security.md", wantTools: "Read, Grep, Glob, Write" },
    {
      file: "flow-review-product.md",
      wantTools: "Read, Grep, Glob, Write",
      wantEffort: "medium",
    },
    {
      file: "flow-product-critic.md",
      wantTools: "Read, Write",
    },
    {
      file: "flow-review-pattern-consistency.md",
      wantTools: "Read, Grep, Glob, Write",
    },
    {
      file: "flow-review-performance.md",
      wantTools: "Read, Grep, Glob, Write",
    },
    {
      file: "flow-review-supply-chain.md",
      wantTools: "Read, Grep, Glob, Write",
    },
    {
      file: "flow-review-test-coverage.md",
      wantTools: "Read, Grep, Glob, Write",
    },
    {
      file: "flow-scout.md",
      wantTools: "Bash, Read, Grep, Glob, Write",
      wantMemory: "local",
      wantSkills: "flow-scout-instructions",
    },
    {
      file: "flow-discovery.md",
      inheritsAllTools: true,
      wantMemory: "local",
    },
    {
      file: "flow-merge-resolver.md",
      wantTools: "Bash, Read, Edit, Write, Grep",
      wantMaxTurns: 80,
      wantSkills: "flow-merge-resolver-instructions",
    },
    {
      file: "flow-edit-applier.md",
      wantTools: "Bash, Read, Edit, Write, Grep, Glob, NotebookEdit",
      wantMaxTurns: 240,
      wantSkills: "flow-coder-instructions",
    },
    { file: "flow-backlog-verifier.md", wantTools: "Bash, Read, Grep, Glob" },
    {
      file: "flow-ui-driver.md",
      wantMaxTurns: 200,
      wantSkills: "flow-ui-driver-instructions",
      wantTools: "Bash, Read, Write, ToolSearch, mcp__chrome-devtools__\\*",
      wantEffort: "medium",
    },
  ];

  it("AGENT_FRONTMATTER_POLICY covers exactly the agents/ directory, with inheritsAllTools confined to flow-discovery.md", () => {
    const onDisk = fs
      .readdirSync(path.resolve(HERE, "..", "agents", "core"))
      .filter((f) => f.endsWith(".md"))
      .sort();
    expect(AGENT_FRONTMATTER_POLICY.map((r) => r.file).sort()).toEqual(onDisk);
    expect(
      AGENT_FRONTMATTER_POLICY.filter((r) => r.inheritsAllTools).map(
        (r) => r.file,
      ),
    ).toEqual(["flow-discovery.md"]);
  });

  it("every agents/*.md definition exists and follows the frontmatter policy", () => {
    for (const {
      file,
      wantModel,
      wantTools,
      inheritsAllTools,
      wantMemory,
      wantMaxTurns,
      wantSkills,
      wantEffort,
    } of AGENT_FRONTMATTER_POLICY) {
      const agentPath = path.resolve(HERE, "..", "agents", "core", file);
      expect(
        fs.existsSync(agentPath),
        `agents/${file} must exist — a spawn site resolves it by name.`,
      ).toBe(true);
      const frontmatter =
        fs.readFileSync(agentPath, "utf8").split("---")[1] ?? "";
      if (inheritsAllTools) {
        expect(
          /^tools:/m.test(frontmatter),
          `agents/${file} frontmatter must NOT declare a 'tools:' allowlist ` +
            "— plan Decision analysis 2 deliberately leaves this row inheriting " +
            "every session tool; a later edit that pins one must go red, not " +
            "silently narrow discovery's research surface.",
        ).toBe(false);
      } else {
        expect(
          /^tools:\s*\S/m.test(frontmatter),
          `agents/${file} frontmatter must declare a 'tools:' allowlist — ` +
            "tool containment is the point of the named definition.",
        ).toBe(true);
      }
      if (wantTools) {
        expect(
          new RegExp(`^tools:\\s*${wantTools}\\s*$`, "m").test(frontmatter),
          `agents/${file} frontmatter must declare exactly 'tools: ${wantTools}' ` +
            "— a later edit that adds Bash/Task back must go red, not silently " +
            "restore the injection surface this PR closes.",
        ).toBe(true);
      }
      if (wantModel) {
        expect(
          new RegExp(`^model:\\s*${wantModel}\\s*$`, "m").test(frontmatter),
          `agents/${file} frontmatter must pin 'model: ${wantModel}' — the ` +
            "declarative cost-routing record.",
        ).toBe(true);
      } else {
        expect(
          /^model:/m.test(frontmatter),
          `agents/${file} frontmatter must NOT pin 'model:' — the per-spawn ` +
            "model: override / config threading must win.",
        ).toBe(false);
      }
      // Only the rows naming `wantEffort` (fix-applier, ui-driver, the
      // product review lens) carry `effort:` — the fallback beneath the
      // per-spawn `effort:` argument `flow-spawn-effort` resolves. Every
      // other role omits it and follows the session.
      if (wantEffort) {
        expect(
          new RegExp(`^effort:\\s*${wantEffort}\\s*$`, "m").test(frontmatter),
          `agents/${file} frontmatter must declare 'effort: ${wantEffort}' — ` +
            "the fallback beneath the per-spawn effort: argument.",
        ).toBe(true);
      } else {
        expect(
          /^effort:/m.test(frontmatter),
          `agents/${file} frontmatter must NOT declare 'effort:' — only ` +
            "flow-fix-applier, flow-ui-driver and flow-review-product carry " +
            "a fallback; every other role follows the session's effort.",
        ).toBe(false);
      }
      if (wantMemory) {
        expect(
          new RegExp(`^memory:\\s*${wantMemory}\\s*$`, "m").test(frontmatter),
          `agents/${file} frontmatter must pin 'memory: ${wantMemory}'.`,
        ).toBe(true);
      } else {
        expect(
          /^memory:/m.test(frontmatter),
          `agents/${file} frontmatter must NOT declare 'memory:'.`,
        ).toBe(false);
      }
      if (wantMaxTurns !== undefined) {
        expect(wantMaxTurns).toBeGreaterThanOrEqual(20);
        expect(wantMaxTurns).toBeLessThanOrEqual(400);
        expect(
          new RegExp(`^maxTurns:\\s*${wantMaxTurns}\\s*$`, "m").test(
            frontmatter,
          ),
          `agents/${file} frontmatter must pin 'maxTurns: ${wantMaxTurns}'.`,
        ).toBe(true);
      } else {
        expect(
          /^maxTurns:/m.test(frontmatter),
          `agents/${file} frontmatter must NOT declare 'maxTurns:'.`,
        ).toBe(false);
      }
      expect(
        /^experimental:/m.test(frontmatter),
        `agents/${file} frontmatter must NOT declare 'experimental:'.`,
      ).toBe(false);
      if (wantSkills) {
        expect(
          new RegExp(`^skills:\\s*\\n\\s+-\\s+${wantSkills}\\s*$`, "m").test(
            frontmatter,
          ),
          `agents/${file} frontmatter must declare a 'skills:' block list ` +
            `naming '${wantSkills}'.`,
        ).toBe(true);
      } else {
        expect(
          /^skills:/m.test(frontmatter),
          `agents/${file} frontmatter must NOT declare 'skills:'.`,
        ).toBe(false);
      }
    }
  });

  it("flow-fix-applier.md and flow-ui-driver.md retain the mcp__chrome-devtools__* and ToolSearch grants (UI-running agents)", () => {
    for (const file of ["flow-fix-applier.md", "flow-ui-driver.md"]) {
      const content = fs.readFileSync(
        path.resolve(HERE, "..", "agents", "core", file),
        "utf8",
      );
      for (const grant of ["ToolSearch", "mcp__chrome-devtools__*"]) {
        expect(
          content.includes(grant),
          `agents/${file} must keep the '${grant}' grant in its tools: ` +
            "frontmatter — the sub-agent runs the browser UI pass; dropping " +
            "it silently re-breaks the browser gate (mcp-not-available).",
        ).toBe(true);
      }
    }
  });

  it("no agent other than flow-fix-applier.md or flow-ui-driver.md carries the chrome-devtools MCP grant", () => {
    const agentsDir = path.resolve(HERE, "..", "agents", "core");
    const uiRunningAgents = new Set([
      "flow-fix-applier.md",
      "flow-ui-driver.md",
    ]);
    const otherAgentFiles = fs
      .readdirSync(agentsDir)
      .filter((file) => file.endsWith(".md") && !uiRunningAgents.has(file));
    for (const file of otherAgentFiles) {
      const content = fs.readFileSync(path.resolve(agentsDir, file), "utf8");
      expect(
        content.includes("mcp__chrome-devtools"),
        `agents/${file} must NOT carry the chrome-devtools MCP grant — only ` +
          "flow-fix-applier.md and flow-ui-driver.md run browser UI passes; " +
          "granting it elsewhere silently widens the browser blast radius.",
      ).toBe(false);
    }
  });

  it("every guarded agent-file probe (`[ -f .../flow-module-<id>/agents/*.md ]`) targets a core-owned agent", () => {
    // Pins the invariant behind the hardcoded `flow-module-core/agents/`
    // guard paths sprinkled across SKILL.md/instructions files (PR #605):
    // `agents:` currently non-empty for exactly module `core` in
    // bin/lib/modules.ts, so every literal Task-tool guard probe in the
    // corpus must resolve into `flow-module-core/agents/`, never another
    // module's plugin root. Guards against a future guard site copy-pasting
    // the wrong module id when a non-core module later grows an agent.
    const guardRegex =
      /\[ -f ~\/\.flow\/claude-home\/\.claude\/skills\/flow-module-([a-z0-9-]+)\/agents\/([a-zA-Z0-9_-]+)\.md \]/g;
    const corpus = [
      ...agentDefinitionFiles,
      ...instructionsAndSpawnPromptFiles,
      SKILL_MD_PATH,
      PR_REVIEW_SKILL_MD_PATH,
      CODER_SKILL_MD_PATH,
    ].filter((p, i, arr) => fs.existsSync(p) && arr.indexOf(p) === i);
    let matchCount = 0;
    for (const file of corpus) {
      const content = readSkillText(file);
      for (const match of content.matchAll(guardRegex)) {
        matchCount++;
        const [, moduleId, agentName] = match;
        expect(
          moduleId,
          `${file} guards agent '${agentName}.md' against module ` +
            `'${moduleId}', but only 'core' owns any agents/ rows in ` +
            "bin/lib/modules.ts — every Task-tool agent-file guard must " +
            "target flow-module-core/agents/.",
        ).toBe("core");
      }
    }
    expect(
      matchCount,
      "expected at least one `[ -f .../flow-module-<id>/agents/*.md ]` guard " +
        "in the corpus — a collapsed glob or renamed guard shape would make " +
        "this assertion pass vacuously.",
    ).toBeGreaterThan(0);
  });

  it("the pr-review consolidator spawn site resolves its named agent with a guarded fallback", () => {
    expect(
      prReviewContent.includes(
        "CONSOLIDATOR_SUBAGENT=flow-module-core:flow-consolidator",
      ),
      "pr-review SKILL.md Step 3.5 must resolve CONSOLIDATOR_SUBAGENT to " +
        "`flow-module-core:flow-consolidator`.",
    ).toBe(true);
    expect(
      prReviewContent.includes(
        "[ -f ~/.flow/claude-home/.claude/skills/flow-module-core/agents/flow-consolidator.md ]",
      ),
      "pr-review SKILL.md consolidator site must guard on the installed definition file.",
    ).toBe(true);
    expect(
      prReviewContent.includes("subagent_type: $CONSOLIDATOR_SUBAGENT"),
      "pr-review SKILL.md consolidator spawn must pass `subagent_type: $CONSOLIDATOR_SUBAGENT`.",
    ).toBe(true);
  });

  it("the pr-review Step 3 fan-out resolves a named flow-review-<lens> agent per lens", () => {
    expect(
      prReviewContent.includes(
        'LENS_AGENT="flow-module-core:flow-review-$LENS"',
      ),
      "pr-review SKILL.md Step 3 must resolve each lens's subagent type to " +
        "`flow-module-core:flow-review-$LENS` (asserted in full by the " +
        "dedicated qualification test above).",
    ).toBe(true);
    expect(
      prReviewContent.includes("subagent_type: $LENS_AGENT"),
      "pr-review SKILL.md Step 3 spawn must pass `subagent_type: $LENS_AGENT`.",
    ).toBe(true);
    expect(
      prReviewContent.includes(
        "[ -f ~/.flow/claude-home/.claude/skills/flow-module-core/agents/flow-review-$LENS.md ]",
      ),
      "pr-review SKILL.md Step 3 must guard each lens on the installed definition file.",
    ).toBe(true);
  });

  it("every guarded fallback site emits the named agent-fallback notice", () => {
    for (const name of [
      "flow-review-$LENS",
      "flow-consolidator",
      "flow-fix-applier",
    ]) {
      expect(
        prReviewContent.includes(`agent-fallback: ${name} → general-purpose`),
        `pr-review SKILL.md must carry the named 'agent-fallback: ${name} → ` +
          "general-purpose' notice — a count-only assertion tolerates deleting " +
          "real guard notices as long as the prose mention survives.",
      ).toBe(true);
    }
    expect(
      content.includes("agent-fallback: flow-merge-resolver → general-purpose"),
      "flow-pipeline SKILL.md step-10 merge-resolver guard must emit the named " +
        "agent-fallback notice on its general-purpose fallback branch.",
    ).toBe(true);
    expect(
      newFeatureContent.includes(
        "agent-fallback: flow-scout → general-purpose",
      ),
      "flow-new-feature SKILL.md Step 1b scout guard must emit the named " +
        "agent-fallback notice on its general-purpose fallback branch.",
    ).toBe(true);
    expect(
      productPlanningTopContent.includes(
        "agent-fallback: flow-discovery → general-purpose",
      ),
      "flow-product-planning SKILL.md discovery guard must emit the named " +
        "agent-fallback notice on its general-purpose fallback branch.",
    ).toBe(true);
    expect(
      coderContent.includes(
        "agent-fallback: flow-edit-applier → general-purpose",
      ),
      "flow-coder SKILL.md edit-applier guard must emit the named " +
        "agent-fallback notice on its general-purpose fallback branch.",
    ).toBe(true);
  });

  it("the scout, discovery, merge-resolver, and edit-applier spawn sites resolve their named agents with guarded fallbacks", () => {
    expect(
      newFeatureContent.includes("SCOUT_SUBAGENT=flow-module-core:flow-scout"),
      "flow-new-feature SKILL.md Step 1b must resolve SCOUT_SUBAGENT to " +
        "`flow-module-core:flow-scout`.",
    ).toBe(true);
    expect(
      newFeatureContent.includes(
        "[ -f ~/.flow/claude-home/.claude/skills/flow-module-core/agents/flow-scout.md ]",
      ),
      "flow-new-feature SKILL.md scout site must guard on the installed definition file.",
    ).toBe(true);
    expect(
      newFeatureContent.includes("subagent_type: $SCOUT_SUBAGENT"),
      "flow-new-feature SKILL.md scout spawn must pass `subagent_type: $SCOUT_SUBAGENT`.",
    ).toBe(true);

    expect(
      productPlanningTopContent.includes(
        "DISCOVERY_SUBAGENT=flow-module-core:flow-discovery",
      ),
      "flow-product-planning SKILL.md must resolve DISCOVERY_SUBAGENT to " +
        "`flow-module-core:flow-discovery`.",
    ).toBe(true);
    expect(
      productPlanningTopContent.includes(
        "[ -f ~/.flow/claude-home/.claude/skills/flow-module-core/agents/flow-discovery.md ]",
      ),
      "flow-product-planning SKILL.md discovery site must guard on the installed definition file.",
    ).toBe(true);
    expect(
      productPlanningTopContent.includes("subagent_type: $DISCOVERY_SUBAGENT"),
      "flow-product-planning SKILL.md discovery spawn must pass `subagent_type: $DISCOVERY_SUBAGENT`.",
    ).toBe(true);

    expect(
      content.includes(
        "MERGE_RESOLVER_SUBAGENT=flow-module-core:flow-merge-resolver",
      ),
      "flow-pipeline SKILL.md step 10 must resolve MERGE_RESOLVER_SUBAGENT to " +
        "`flow-module-core:flow-merge-resolver`.",
    ).toBe(true);
    expect(
      content.includes(
        "[ -f ~/.flow/claude-home/.claude/skills/flow-module-core/agents/flow-merge-resolver.md ]",
      ),
      "flow-pipeline SKILL.md merge-resolver site must guard on the installed definition file.",
    ).toBe(true);
    expect(
      content.includes("subagent_type: $MERGE_RESOLVER_SUBAGENT"),
      "flow-pipeline SKILL.md merge-resolver spawn must pass `subagent_type: $MERGE_RESOLVER_SUBAGENT`.",
    ).toBe(true);

    expect(
      coderContent.includes(
        "CODER_SUBAGENT=flow-module-core:flow-edit-applier",
      ),
      "flow-coder SKILL.md must resolve CODER_SUBAGENT to " +
        "`flow-module-core:flow-edit-applier`.",
    ).toBe(true);
    expect(
      coderContent.includes(
        "[ -f ~/.flow/claude-home/.claude/skills/flow-module-core/agents/flow-edit-applier.md ]",
      ),
      "flow-coder SKILL.md edit-applier site must guard on the installed definition file.",
    ).toBe(true);
    expect(
      coderContent.includes("subagent_type: $CODER_SUBAGENT"),
      "flow-coder SKILL.md edit-applier spawn must pass `subagent_type: $CODER_SUBAGENT`.",
    ).toBe(true);
  });

  it("the merge-resolver contract never mandates a force-push", () => {
    // Broadened to catch every force-push spelling, not just the
    // `push --force` flag-immediately-after-push shape: `git push -f`,
    // a flag placed after the refspec (`git push origin <ref> --force`),
    // the `+HEAD:<branch>` force-refspec syntax, and `--force-if-includes`.
    const forcePushPattern =
      /force-with-lease|force-if-includes|push\b[^\n]*?(?:-f\b|--force\b)|\+[\w./-]+:[\w./-]+/;
    // NEGATION + the clause-splitting helper are hoisted to the enclosing
    // describe body (shared with the base-branch-write lint below); see the
    // comment there for the rationale.
    const mandatesForcePush = (text: string): boolean =>
      mandatesClause(forcePushPattern, text);
    const step10Section = content.slice(
      content.indexOf("## Step 10 — Merge"),
      content.indexOf("## Step 11"),
    );
    expect(
      mandatesForcePush(mergeResolverInstructionsContent),
      "flow-merge-resolver-instructions/SKILL.md must never mandate a force-push.",
    ).toBe(false);
    expect(
      mandatesForcePush(mergeResolverSpawnPromptContent),
      "merge-resolver-spawn-prompt.md must never mandate a force-push.",
    ).toBe(false);
    expect(
      mandatesForcePush(
        fs.readFileSync(
          path.resolve(HERE, "..", "agents", "core", "flow-merge-resolver.md"),
          "utf8",
        ),
      ),
      "agents/flow-merge-resolver.md must never mandate a force-push.",
    ).toBe(false);
    expect(
      mandatesForcePush(step10Section),
      "flow-pipeline SKILL.md's step-10 section must never mandate a force-push.",
    ).toBe(false);
  });

  // REGRESSION TRIPWIRE for the current phrasing, not a semantic guard:
  // verified rephrasings such as "check out `main` and land the fix there"
  // are NOT flagged by BASE_BRANCH_WRITE_VERB below (it only matches `git
  // (push|commit|switch|checkout)`, `commit (there|on|to)`, and `push
  // (to|the)`) — the prose prohibition in flow-fix-applier-instructions/SKILL.md is
  // the primary contract; this lint is the backstop that catches a literal
  // regression of the fixed phrasing, not every possible rewording of a
  // base-branch-write mandate.
  const BASE_BRANCH_TOKEN = /\b(main|master|base branch|default branch)\b/i;
  const BASE_BRANCH_WRITE_VERB =
    /\bgit (push|commit|switch|checkout)\b|\bcommit (there|on|to)\b|\bpush (to|the)\b/i;
  const mandatesBaseBranchWrite = (text: string): boolean =>
    mandatesClause(BASE_BRANCH_TOKEN, text, (clause) =>
      BASE_BRANCH_WRITE_VERB.test(clause),
    );

  // Corpus: every agent definition plus every subagent instructions/
  // spawn-prompt file, enumerated by glob rather than a literal path array
  // so a newly-added subagent file is picked up automatically. Filenames,
  // not a fixed list, are the source of truth.
  // Matches `discoverAgents`'s `.endsWith(".md")` filter (bin/lib/sources.ts)
  // rather than a narrower `/^flow-.*\.md$/` — every file `flow install`
  // actually ships as an agent belongs in this corpus, not just the ones
  // that happen to be `flow-`-prefixed today.
  const AGENTS_DIR = path.resolve(HERE, "..", "agents", "core");
  const agentDefinitionFiles = fs
    .readdirSync(AGENTS_DIR)
    .filter((name) => name.endsWith(".md"))
    .map((name) => path.join(AGENTS_DIR, name));

  const PIPELINE_SKILLS_DIR = path.resolve(HERE, "..", "skills", "pipeline");
  const instructionsAndSpawnPromptFiles: string[] = [];
  for (const entry of fs.readdirSync(PIPELINE_SKILLS_DIR, {
    withFileTypes: true,
  })) {
    if (!entry.isDirectory()) continue;
    // Sibling preloaded-instructions skill dirs (flow-<agent>-instructions/
    // SKILL.md) — the six instruction files that moved out of a references/
    // dir into their own skill dir so they can be Skill-preloaded. Checked
    // BEFORE the references/-dir continue below since these dirs carry no
    // references/ subdir of their own.
    if (/-instructions$/.test(entry.name)) {
      const skillMdPath = path.join(
        PIPELINE_SKILLS_DIR,
        entry.name,
        "SKILL.md",
      );
      if (fs.existsSync(skillMdPath)) {
        instructionsAndSpawnPromptFiles.push(skillMdPath);
      }
    }
    const refsDir = path.join(PIPELINE_SKILLS_DIR, entry.name, "references");
    if (!fs.existsSync(refsDir)) continue;
    for (const fileName of fs.readdirSync(refsDir)) {
      if (
        /instructions\.md$/.test(fileName) ||
        /spawn-prompt\.md$/.test(fileName)
      ) {
        instructionsAndSpawnPromptFiles.push(path.join(refsDir, fileName));
      }
    }
  }

  const baseBranchWriteCorpus = [
    ...agentDefinitionFiles,
    ...instructionsAndSpawnPromptFiles,
    AGENT_PROMPTS_PATH,
  ];

  // Per-bucket floors, not a bare `> 0` and not an exact pin. A bare `> 0`
  // stays green even if one glob collapses and the corpus shrinks from 27
  // files to 1 — the per-file assertions below would then pass vacuously for
  // the 26 files no longer being read. An exact pin would churn on every
  // added agent/instructions file. Floors sit below today's counts (15 agent
  // definitions, 11 instructions/spawn-prompt files) so adding files is free
  // while a collapsing glob goes red.
  it("the base-branch-write corpus buckets each resolve to a plausible file count (not a vacuously-green lint)", () => {
    expect(
      agentDefinitionFiles.length,
      "the agents/flow-*.md bucket resolved to too few files. A collapsed glob " +
        "makes the per-file assertions below pass vacuously for every file it " +
        "stopped reading — check the glob logic before trusting a green run.",
    ).toBeGreaterThanOrEqual(10);
    expect(
      instructionsAndSpawnPromptFiles.length,
      "the skills/pipeline/*/references/*instructions.md|*spawn-prompt.md bucket " +
        "resolved to too few files. See the comment above: a collapsed glob is a " +
        "vacuously-green lint, not a clean corpus.",
    ).toBeGreaterThanOrEqual(8);
    expect(
      fs.existsSync(AGENT_PROMPTS_PATH),
      `${AGENT_PROMPTS_PATH} must exist — it is added to the corpus explicitly ` +
        "because its filename matches neither glob pattern.",
    ).toBe(true);
  });

  it.each(
    baseBranchWriteCorpus.map((p) => [
      path.relative(path.resolve(HERE, ".."), p),
      p,
    ]),
  )("%s never mandates a write to the base branch", (_rel, absPath) => {
    const text = fs.readFileSync(absPath, "utf8");
    expect(
      mandatesBaseBranchWrite(text),
      `${absPath} must never mandate a commit/push/switch/checkout to the base ` +
        "branch (`main`, `master`, or whatever the PR/branch targets). Unaddressed " +
        "work routes through a deferral path instead of writing to the base branch.",
    ).toBe(false);
  });

  it("the base-branch-write detector catches the pre-fix phrasing and spares verified rephrasings", () => {
    expect(
      mandatesBaseBranchWrite(
        "- If the PR is **already merged**: switch to `main`, pull, commit there,",
      ),
      "the pre-fix flow-fix-applier-instructions/SKILL.md:342 phrasing must be caught by the detector.",
    ).toBe(true);
    expect(
      mandatesBaseBranchWrite(
        "Just `git commit` directly to main and move on.",
      ),
      "the detector must catch the `git commit` verb alternative, not only `switch`/`commit there`.",
    ).toBe(true);
    expect(
      mandatesBaseBranchWrite(
        "Then `git push` straight to master without a PR.",
      ),
      "the detector must catch the `git push` verb alternative.",
    ).toBe(true);

    // Fixtures are anchored to their live source lines (found by substring) (readFileSync, not
    // frozen string copies) so a rewording rots this test loudly instead of
    // leaving it silently green. The merge-resolver push line below is the
    // ONLY fixture that actually reaches the `!NEGATION.test(clause)`
    // branch — it matches both BASE_BRANCH_TOKEN and BASE_BRANCH_WRITE_VERB
    // and is spared only because it is negated. The other three fail the
    // verb/token gate before negation is ever evaluated; they still pin a
    // different (real) guarantee — ordinary prohibition prose about the
    // base branch that never even reaches the write-verb pattern — but
    // none of them alone would catch a regression in the NEGATION check
    // itself.
    const readAnchoredLine = (
      relPath: string,
      expectedSubstring: string,
    ): string => {
      const absPath = path.resolve(HERE, "..", relPath);
      const line = fs
        .readFileSync(absPath, "utf8")
        .split("\n")
        .find((l) => l.includes(expectedSubstring));
      expect(
        line,
        `${relPath} no longer contains ${JSON.stringify(expectedSubstring)} — update the fixture.`,
      ).toBeDefined();
      return line as string;
    };

    const negatedButMatchesTokenAndVerb = readAnchoredLine(
      "skills/pipeline/flow-merge-resolver-instructions/SKILL.md",
      "NEVER push to the base branch",
    );
    expect(
      mandatesBaseBranchWrite(negatedButMatchesTokenAndVerb),
      "a negated clause that DOES match both the token and write-verb gates " +
        `must still be spared by NEGATION: ${JSON.stringify(negatedButMatchesTokenAndVerb)}`,
    ).toBe(false);

    const verifiedNegativeFixtures: Array<[string, string]> = [
      [
        "skills/pipeline/flow-fix-applier-instructions/SKILL.md",
        "NEVER commit to or push the base branch",
      ],
      [
        "agents/core/flow-merge-resolver.md",
        "never `main`, `master`, or the base branch",
      ],
      [
        "skills/pipeline/flow-merge-resolver-instructions/SKILL.md",
        "NEVER use `git push --force`",
      ],
    ];
    for (const [relPath, expectedSubstring] of verifiedNegativeFixtures) {
      const line = readAnchoredLine(relPath, expectedSubstring);
      expect(
        mandatesBaseBranchWrite(line),
        `verified in-tree negative fixture must not be flagged: ${JSON.stringify(line)}`,
      ).toBe(false);
    }
  });

  it("the merge-resolver instructions document the merge conflict-marker orientation", () => {
    const sectionStart = mergeResolverInstructionsContent.indexOf(
      "### Conflict-marker orientation",
    );
    const sectionEnd = mergeResolverInstructionsContent.indexOf(
      "\n## ",
      sectionStart,
    );
    expect(sectionStart, "orientation section must exist").toBeGreaterThan(-1);
    const orientationSection = mergeResolverInstructionsContent.slice(
      sectionStart,
      sectionEnd === -1 ? undefined : sectionEnd,
    );

    expect(
      orientationSection.includes("<<<<<<< HEAD"),
      "flow-merge-resolver-instructions/SKILL.md must name the `<<<<<<< HEAD` marker in its " +
        "orientation section.",
    ).toBe(true);
    // Scoped to the section, not file-wide — `origin/` appears ~20x
    // across the file, so a bare file-wide substring check is vacuous
    // and would pass on inverted prose too.
    expect(
      orientationSection.includes("origin/"),
      "flow-merge-resolver-instructions/SKILL.md must name the `origin/<base>` side in its " +
        "orientation section.",
    ).toBe(true);
    expect(
      /inverse of a rebase/i.test(orientationSection),
      "flow-merge-resolver-instructions/SKILL.md must state the rebase-orientation inversion.",
    ).toBe(true);

    // Ordered-pair assertions: bind each marker to the CORRECT side so
    // inverted prose (e.g. "`<<<<<<< HEAD` / `ours` is THE BASE's
    // version") fails instead of silently passing a substring check —
    // exactly the regression that would make the resolver discard the
    // PR's own changes.
    const headIdx = orientationSection.indexOf("<<<<<<< HEAD");
    const headSideIdx = orientationSection.indexOf(
      "THIS PR's version",
      headIdx,
    );
    expect(
      headIdx,
      "`<<<<<<< HEAD` marker must appear in the orientation section.",
    ).toBeGreaterThan(-1);
    expect(
      headSideIdx,
      "`<<<<<<< HEAD` / `ours` must be bound to THIS PR's version, not the base's.",
    ).toBeGreaterThan(headIdx);

    const baseMarkerIdx = orientationSection.indexOf(
      ">>>>>>> origin/<base>",
      headSideIdx,
    );
    expect(
      baseMarkerIdx,
      "`>>>>>>> origin/<base>` marker must follow the HEAD-side binding.",
    ).toBeGreaterThan(headSideIdx);
    const baseSideIdx = orientationSection.indexOf(
      "THE BASE's version",
      baseMarkerIdx,
    );
    expect(
      baseSideIdx,
      "`>>>>>>> origin/<base>` / `theirs` must be bound to THE BASE's version, not the PR's.",
    ).toBeGreaterThan(baseMarkerIdx);
  });

  it("the merge-resolver's post-commit verification reads the committed tree, not the worktree", () => {
    const sec5Start = mergeResolverInstructionsContent.indexOf(
      "## 5. Verify the resolution",
    );
    const sec5End = mergeResolverInstructionsContent.indexOf(
      "## 6. Push",
      sec5Start,
    );
    expect(sec5Start, "Step 5 section must exist").toBeGreaterThan(-1);
    expect(sec5End, "Step 6 section must exist").toBeGreaterThan(sec5Start);
    const step5 = mergeResolverInstructionsContent.slice(sec5Start, sec5End);

    expect(
      step5.includes("$MARKER_CHECK_CMD --committed"),
      "Step 5 must invoke $MARKER_CHECK_CMD --committed.",
    ).toBe(true);
    expect(
      step5.includes("command -v"),
      "Step 5 must not reintroduce a command -v PATH probe — the " +
        "path-name-probe-with-inline-fallback alternative was rejected " +
        "for deadlocking on a legitimate line-start marker.",
    ).toBe(false);
    expect(
      /\bgit grep\b/.test(step5),
      "Step 5 must not hand-roll a bare git grep — the partition must " +
        "stay inside the flow-conflict-marker-check helper.",
    ).toBe(false);
    expect(
      step5.includes("git diff --check"),
      "Step 5 must not reuse git diff --check post-commit — worktree == " +
        "index == HEAD after Step 4's commit, so it is inert there.",
    ).toBe(false);
    expect(
      /inert/i.test(step5),
      "Step 5 must explain why a worktree-vs-index diff is inert post-commit.",
    ).toBe(true);
    expect(step5.includes("worktree"), "Step 5 must mention worktree").toBe(
      true,
    );
    expect(step5.includes("index"), "Step 5 must mention index").toBe(true);
    expect(step5.includes("`0`"), "Step 5 must name exit value 0").toBe(true);
    expect(step5.includes("`1`"), "Step 5 must name exit value 1").toBe(true);
    expect(step5.includes("`2`"), "Step 5 must name exit value 2").toBe(true);
    expect(
      step5.includes("HEAD:"),
      "Step 5 must name the HEAD: rev-prefix the helper strips (structural " +
        "pin — not a match on the explanation's wording).",
    ).toBe(true);
    expect(
      /spawn prompt/i.test(step5),
      "Step 5 must attribute $MARKER_CHECK_CMD's resolution to the spawn prompt.",
    ).toBe(true);

    // Outside Step 5: Step 3's per-file Layer-1 check and the
    // Troubleshooting table both still legitimately use git diff --check
    // (Layer 1 runs BEFORE the Step 4 commit); the Verification section
    // must not, since it was rewired onto the same helper as Step 5.
    const step3Start = mergeResolverInstructionsContent.indexOf(
      "## 3. Resolve each conflicted file",
    );
    const step3End = mergeResolverInstructionsContent.indexOf(
      "## 4. Complete the merge",
      step3Start,
    );
    const step3 = mergeResolverInstructionsContent.slice(step3Start, step3End);
    expect(
      step3.includes("git diff --check"),
      "Step 3 (Layer 1, pre-commit) must still use git diff --check.",
    ).toBe(true);

    const troubleshootingStart =
      mergeResolverInstructionsContent.indexOf("# Troubleshooting");
    const troubleshootingEnd = mergeResolverInstructionsContent.indexOf(
      "# Verification",
      troubleshootingStart,
    );
    const troubleshooting = mergeResolverInstructionsContent.slice(
      troubleshootingStart,
      troubleshootingEnd,
    );
    expect(
      troubleshooting.includes("git diff --check"),
      "Troubleshooting must still reference git diff --check (Step 3's Layer 1).",
    ).toBe(true);

    const verificationStart =
      mergeResolverInstructionsContent.indexOf("# Verification");
    const verificationEnd = mergeResolverInstructionsContent.indexOf(
      "# Constraints",
      verificationStart,
    );
    const verification = mergeResolverInstructionsContent.slice(
      verificationStart,
      verificationEnd,
    );
    expect(
      verification.includes("git diff --check"),
      "# Verification must not reference git diff --check — it was rewired " +
        "onto $MARKER_CHECK_CMD --committed alongside Step 5.",
    ).toBe(false);
  });

  it("the merge-resolver artifact field is push_status everywhere", () => {
    for (const [name, text] of [
      [
        "flow-merge-resolver-instructions/SKILL.md",
        mergeResolverInstructionsContent,
      ],
      ["flow-pipeline SKILL.md", content],
      ["references/exemption-contracts.md", exemptionContractsContent],
    ] as const) {
      expect(text.includes("push_status"), `${name} must use push_status`).toBe(
        true,
      );
      expect(
        text.includes("force_push_status"),
        `${name} must not use force_push_status`,
      ).toBe(false);
    }
  });
});

describe("Compact Instructions structural anchors", () => {
  // The `## Compact Instructions` compaction-steering section is load-bearing
  // governance the PR's one-shot Test-Steps greps cover but no durable lint
  // does. This anchor is the durable guard so a later edit deleting the
  // KEEP/DROP list or dropping the heading goes red on `npm run verify` —
  // same regression class the cross-doc `persist-back` and
  // `task-tool-exemption-preamble.md` existence guards above protect against.

  function compactSection(content: string): string {
    const start = content.indexOf("\n## Compact Instructions");
    if (start === -1) return "";
    const rest = content.slice(start + 1);
    const next = rest.search(/\n## /);
    return next === -1 ? rest : rest.slice(0, next);
  }

  it("AGENTS.md documents the Compact Instructions section with KEEP/DROP lists", () => {
    const section = compactSection(agentsContent);
    expect(
      section.length,
      "AGENTS.md must carry a top-level `## Compact Instructions` section " +
        "steering Claude Code compaction.",
    ).toBeGreaterThan(0);
    for (const keep of [
      "phase",
      "PR number",
      "worktree",
      "plan.md",
      "scout.md",
      "NEEDS HUMAN",
    ]) {
      expect(
        section.includes(keep),
        `AGENTS.md ## Compact Instructions KEEP list must name '${keep}'.`,
      ).toBe(true);
    }
    for (const drop of ["failure", "CI poll"]) {
      expect(
        section.includes(drop),
        `AGENTS.md ## Compact Instructions DROP list must name '${drop}'.`,
      ).toBe(true);
    }
  });

  it("templates/AGENTS.md.template carries the Compact Instructions section", () => {
    expect(
      compactSection(agentsTemplateContent).length,
      "templates/AGENTS.md.template must carry a `## Compact Instructions` " +
        "section so consumer repos get the same compaction steering.",
    ).toBeGreaterThan(0);
  });
});

describe("/flow-coder caller-list symmetry (AGENTS.md ↔ flow-pipeline/SKILL.md ↔ flow-coder/SKILL.md)", () => {
  /**
   * The /flow-coder skill is invoked by three callers via the wider-scope path of
   * each caller's hybrid threshold: /flow-new-feature step 5, /flow-verify step 3, and
   * /flow-refactoring step 3. The caller list is documented in three places:
   *
   *   - .claude/rules/flow-supervisor-contracts.md `## Don'ts` — /flow-coder Task-tool exemption bullet body prose.
   *   - flow-pipeline/SKILL.md "Hard rules" — Task-tool exemption #6 block.
   *   - flow-coder/SKILL.md frontmatter `description:` field.
   *
   * If a future change adds or removes a caller (e.g. a new skill starts
   * invoking /flow-coder, or one of the existing three stops doing so), all three
   * documents must update in lockstep. This lint anchors the three sets so a
   * unilateral edit on any one side fails fast with a message that names the
   * divergent file AND the missing/extra caller.
   *
   * Extraction strategy: within each anchor section, match backticked
   * `/skill-name` tokens that appear immediately before a `step <N>` body-
   * prose marker. The `/flow-pipeline` token is filtered out — it's the
   * supervisor, not a /flow-coder caller (and appears in two of the three sections
   * as "When `/flow-pipeline` step 5 loads ..." framing prose).
   */

  /**
   * Slice the /flow-coder Task-tool exemption bullet from AGENTS.md, bounded by
   * the next `**Task-tool exemption` marker or end-of-string.
   */
  function sliceAgentsCoderSection(): string {
    const startMarker =
      "**Task-tool exemption: `/flow-pipeline` → `/flow-coder` Independent";
    const startIdx = supervisorRulesContent.indexOf(startMarker);
    if (startIdx === -1) return "";
    const rest = supervisorRulesContent.slice(startIdx + startMarker.length);
    const nextMarkerIdx = rest.indexOf("**Task-tool exemption");
    return nextMarkerIdx === -1 ? rest : rest.slice(0, nextMarkerIdx);
  }

  /**
   * Slice the Task-tool exemption #6 detail from the flow-pipeline corpus,
   * bounded by the next `## ` heading. Strip blockquote
   * `> ` prefixes so cross-line regexes match contiguous prose.
   */
  function slicePipelineCoderSection(): string {
    // Skill split (flow-pipeline core + phase docs): the core keeps only the
    // exemption #6 heading; the callers moved verbatim into
    // references/hard-rules-detail.md under "Detail of exemption 6", so the
    // slice now runs over that chunk, bounded by the next "## " heading.
    const stripped = stripBlockquoteMarkers(content);
    const startMarker = "## Detail of exemption 6";
    const startIdx = stripped.indexOf(startMarker);
    if (startIdx === -1) return "";
    const rest = stripped.slice(startIdx + startMarker.length);
    const nextMarkerIdx = rest.indexOf("\n## ");
    return nextMarkerIdx === -1 ? rest : rest.slice(0, nextMarkerIdx);
  }

  /**
   * Slice the frontmatter `description:` block from flow-coder/SKILL.md, bounded
   * by the closing `---` frontmatter delimiter. The canonical text names all
   * three callers via the `<caller> step N` pattern.
   */
  function sliceCoderFrontmatter(): string {
    const lines = coderContent.split("\n");
    if (lines[0] !== "---") return "";
    let endIdx = -1;
    for (let i = 1; i < lines.length; i++) {
      if (lines[i] === "---") {
        endIdx = i;
        break;
      }
    }
    if (endIdx === -1) return "";
    return lines.slice(1, endIdx).join("\n");
  }

  /**
   * Extract `/skill-name` tokens that appear immediately before a `step <N>`
   * body-prose marker. Normalise: strip backticks, strip leading slash,
   * lowercase. Filter out `/flow-pipeline` (the supervisor, not a /flow-coder
   * caller). Dedupe + sort.
   */
  function extractCallers(section: string): string[] {
    const re = /`\/([a-z][a-z-]+)`\s+step\s+\d+/g;
    const raw = [...section.matchAll(re)].map((m) => m[1].toLowerCase());
    const filtered = raw.filter((name) => name !== "flow-pipeline");
    return [...new Set(filtered)].sort();
  }

  function extractAgentsCallers(): string[] {
    return extractCallers(sliceAgentsCoderSection());
  }

  function extractPipelineCallers(): string[] {
    return extractCallers(slicePipelineCoderSection());
  }

  function extractCoderCallers(): string[] {
    return extractCallers(sliceCoderFrontmatter());
  }

  it("AGENTS.md, flow-pipeline/SKILL.md, and flow-coder/SKILL.md each list exactly 3 /flow-coder callers", () => {
    const agentsCallers = extractAgentsCallers();
    const pipelineCallers = extractPipelineCallers();
    const coderCallers = extractCoderCallers();
    expect(
      agentsCallers.length,
      `AGENTS.md /flow-coder exemption section must list exactly 3 callers ` +
        `(/flow-new-feature, /flow-verify, /flow-refactoring). Found: ${JSON.stringify(agentsCallers)}. ` +
        `If you are intentionally adding a 4th caller, update this assertion in lockstep with the three docs.`,
    ).toBe(3);
    expect(
      pipelineCallers.length,
      `flow-pipeline/SKILL.md Task-tool exemption #6 block must list exactly 3 callers ` +
        `(/flow-new-feature, /flow-verify, /flow-refactoring). Found: ${JSON.stringify(pipelineCallers)}. ` +
        `If you are intentionally adding a 4th caller, update this assertion in lockstep with the three docs.`,
    ).toBe(3);
    expect(
      coderCallers.length,
      `flow-coder/SKILL.md frontmatter description must list exactly 3 callers ` +
        `(/flow-new-feature, /flow-verify, /flow-refactoring). Found: ${JSON.stringify(coderCallers)}. ` +
        `If you are intentionally adding a 4th caller, update this assertion in lockstep with the three docs.`,
    ).toBe(3);
  });

  it("AGENTS.md, flow-pipeline/SKILL.md, and flow-coder/SKILL.md list the same set of /flow-coder callers", () => {
    const agentsCallers = extractAgentsCallers();
    const pipelineCallers = extractPipelineCallers();
    const coderCallers = extractCoderCallers();

    const onlyInAgents = agentsCallers.filter(
      (c) => !pipelineCallers.includes(c) || !coderCallers.includes(c),
    );
    const onlyInPipeline = pipelineCallers.filter(
      (c) => !agentsCallers.includes(c) || !coderCallers.includes(c),
    );
    const onlyInCoder = coderCallers.filter(
      (c) => !agentsCallers.includes(c) || !pipelineCallers.includes(c),
    );

    expect(
      onlyInAgents,
      `Callers in AGENTS.md but missing from flow-pipeline/SKILL.md or flow-coder/SKILL.md: ${JSON.stringify(onlyInAgents)}. ` +
        `The three documents enumerate /flow-coder's callers bidirectionally; if you add one to one ` +
        `side, you must add it to the other two.`,
    ).toEqual([]);
    expect(
      onlyInPipeline,
      `Callers in flow-pipeline/SKILL.md but missing from AGENTS.md or flow-coder/SKILL.md: ${JSON.stringify(onlyInPipeline)}. ` +
        `The three documents enumerate /flow-coder's callers bidirectionally; if you add one to one ` +
        `side, you must add it to the other two.`,
    ).toEqual([]);
    expect(
      onlyInCoder,
      `Callers in flow-coder/SKILL.md but missing from AGENTS.md or flow-pipeline/SKILL.md: ${JSON.stringify(onlyInCoder)}. ` +
        `The three documents enumerate /flow-coder's callers bidirectionally; if you add one to one ` +
        `side, you must add it to the other two.`,
    ).toEqual([]);
  });
});

describe("flow-pr-agent-lens routing map ↔ flow-pr-review/SKILL.md agent table", () => {
  /**
   * Parses the bold agent names from the agent table in flow-pr-review/SKILL.md
   * (rows like `| **Bug Detection** | ...`) and kebab-cases them, then asserts
   * set-equality against Object.keys(AGENT_LENS_MAP). Same bidirectional
   * pattern as the "Task-tool exemption symmetry" block above.
   */
  const AGENT_NAME_TO_KEBAB: Record<string, string> = {
    "Bug Detection": "bug-detection",
    Security: "security",
    "Pattern/Consistency": "pattern-consistency",
    Performance: "performance",
    "Supply-Chain": "supply-chain",
    "Test Coverage": "test-coverage",
    Product: "product",
  };

  function extractSkillAgentKebabs(): string[] {
    const re = /^\|\s*\*\*([^*]+?)\*\*\s*\|/gm;
    return [...prReviewContent.matchAll(re)]
      .map((m) => m[1].trim())
      .filter((name) => name in AGENT_NAME_TO_KEBAB)
      .map((name) => AGENT_NAME_TO_KEBAB[name]);
  }

  it("flow-pr-review/SKILL.md agent table and AGENT_LENS_MAP list the same seven agents", () => {
    const skill = new Set(extractSkillAgentKebabs());
    const map = new Set(Object.keys(AGENT_LENS_MAP));
    const onlyInSkill = [...skill].filter((x) => !map.has(x));
    const onlyInMap = [...map].filter((x) => !skill.has(x));
    expect(
      onlyInSkill.length,
      `SKILL.md agent table contains ${JSON.stringify(onlyInSkill)} but bin/flow-pr-agent-lens.ts ` +
        "AGENT_LENS_MAP is missing them. Add the matching entry to the map (or rename the table " +
        "row) so the two stay in sync.",
    ).toBe(0);
    expect(
      onlyInMap.length,
      `bin/flow-pr-agent-lens.ts AGENT_LENS_MAP contains ${JSON.stringify(onlyInMap)} but ` +
        "flow-pr-review/SKILL.md agent table is missing them. Add the matching `| **<Name>** | ... |` " +
        "row to the table (or remove the map entry) so the two stay in sync.",
    ).toBe(0);
  });

  it("flow-pr-review/SKILL.md agent table parses exactly seven agent rows", () => {
    expect(
      extractSkillAgentKebabs().length,
      "flow-pr-review/SKILL.md agent table must have exactly seven rows with bold agent names. " +
        "If you added or removed an agent, update AGENT_LENS_MAP in bin/flow-pr-agent-lens.ts too.",
    ).toBe(7);
  });
});

describe("cross-model (Gemini) lens doc symmetry", () => {
  /**
   * The Gemini cross-model lens is a flow-delegate Bash fan-out (NOT a Task,
   * NOT an eighth agent-table row — it has no static-analysis lens, so it is
   * deliberately absent from AGENT_LENS_MAP and the seven-row table above). It
   * is documented as a separate Step 3 sub-step + Step 3.5 consolidator
   * input. This lint guards against the two halves drifting: the Step 3
   * spawn/note and the Step 3.5 consolidator input list must both name
   * `agent-output-gemini.json`, and the consolidator-instructions §2 input
   * list must too. A separately-anchored guard — it does NOT touch the
   * seven-row `.toBe(7)` lint or the nine-exemption-count lints.
   */
  const GEMINI_ARTIFACT = "agent-output-gemini.json";

  const consolidatorInstructionsPath = path.resolve(
    HERE,
    "..",
    "skills",
    "pipeline",
    "flow-consolidator-instructions",
    "SKILL.md",
  );
  const consolidatorContent = fs.readFileSync(
    consolidatorInstructionsPath,
    "utf8",
  );

  // Split flow-pr-review/SKILL.md at the Step 3.5 heading so we can assert the
  // artifact appears on BOTH sides (Step 3 sub-step AND Step 3.5 input list).
  const step35Marker = "## 3.5. Independent Consolidator-Validator";
  const step35Idx = prReviewContent.indexOf(step35Marker);

  it("flow-pr-review/SKILL.md Step 3.5 marker is present (split anchor)", () => {
    expect(
      step35Idx,
      "Expected the '## 3.5. Independent Consolidator-Validator' heading in " +
        "flow-pr-review/SKILL.md to split Step 3 from Step 3.5.",
    ).toBeGreaterThan(0);
  });

  it("flow-pr-review/SKILL.md Step 3 (before 3.5) names agent-output-gemini.json", () => {
    const step3 = prReviewContent.slice(0, step35Idx);
    expect(
      step3.includes(GEMINI_ARTIFACT),
      "flow-pr-review/SKILL.md Step 3 must document the cross-model Gemini lens " +
        `naming '${GEMINI_ARTIFACT}'. If you removed the Step 3 sub-step, the lens drifted ` +
        "out of the spawn half of the contract.",
    ).toBe(true);
  });

  it("flow-pr-review/SKILL.md Step 3.5 (consolidator input) names agent-output-gemini.json", () => {
    const step35 = prReviewContent.slice(step35Idx);
    expect(
      step35.includes(GEMINI_ARTIFACT),
      "flow-pr-review/SKILL.md Step 3.5 consolidator input list must name " +
        `'${GEMINI_ARTIFACT}' as the optional seventh (tolerated-absent) input. ` +
        "Drift here means the lens is spawned at Step 3 but never consumed.",
    ).toBe(true);
  });

  it("flow-consolidator-instructions/SKILL.md §2 input list names agent-output-gemini.json", () => {
    expect(
      consolidatorContent.includes(GEMINI_ARTIFACT),
      "flow-consolidator-instructions/SKILL.md §2 Inputs must name " +
        `'${GEMINI_ARTIFACT}' as the optional seventh input so the consolidator ` +
        "subagent's instructions stay in sync with flow-pr-review/SKILL.md.",
    ).toBe(true);
  });
});

describe("product lens doc symmetry", () => {
  /**
   * The product lens is the seventh, brief-gated agent-table row (unlike
   * Gemini, which is deliberately absent from the table). Its artifact is
   * still optional/tolerated-absent downstream — gated on a product brief
   * resolving rather than on `review.lensGates`. This lint guards against
   * the two halves drifting: the Step 3 spawn/note and the Step 3.5
   * consolidator input list must both name `agent-output-product.json`, and
   * the consolidator-instructions §2 input list must too. Cloned from the
   * Gemini symmetry block above — a separately-anchored guard that does NOT
   * touch the seven-row `.toBe(7)` lint or the nine-exemption-count lints.
   */
  const PRODUCT_ARTIFACT = "agent-output-product.json";

  const consolidatorInstructionsPathForProduct = path.resolve(
    HERE,
    "..",
    "skills",
    "pipeline",
    "flow-consolidator-instructions",
    "SKILL.md",
  );
  const consolidatorContentForProduct = fs.readFileSync(
    consolidatorInstructionsPathForProduct,
    "utf8",
  );

  const step35MarkerForProduct = "## 3.5. Independent Consolidator-Validator";
  const step35IdxForProduct = prReviewContent.indexOf(step35MarkerForProduct);

  it("flow-pr-review/SKILL.md Step 3 (before 3.5) names agent-output-product.json", () => {
    const step3 = prReviewContent.slice(0, step35IdxForProduct);
    expect(
      step3.includes(PRODUCT_ARTIFACT),
      "flow-pr-review/SKILL.md Step 3 must document the brief-gated product lens " +
        `naming '${PRODUCT_ARTIFACT}'. If you removed the agent table row, the lens drifted ` +
        "out of the spawn half of the contract.",
    ).toBe(true);
  });

  it("flow-pr-review/SKILL.md Step 3.5 (consolidator input) names agent-output-product.json", () => {
    const step35 = prReviewContent.slice(step35IdxForProduct);
    expect(
      step35.includes(PRODUCT_ARTIFACT),
      "flow-pr-review/SKILL.md Step 3.5 consolidator input list must name " +
        `'${PRODUCT_ARTIFACT}' as the optional eighth (tolerated-absent) input. ` +
        "Drift here means the lens is spawned at Step 3 but never consumed.",
    ).toBe(true);
  });

  it("flow-consolidator-instructions/SKILL.md §2 input list names agent-output-product.json", () => {
    expect(
      consolidatorContentForProduct.includes(PRODUCT_ARTIFACT),
      "flow-consolidator-instructions/SKILL.md §2 Inputs must name " +
        `'${PRODUCT_ARTIFACT}' as the optional eighth input so the consolidator ` +
        "subagent's instructions stay in sync with flow-pr-review/SKILL.md.",
    ).toBe(true);
  });
});

describe("blind product critic doc symmetry (plan-time, distinct from the PR-review product lens)", () => {
  /**
   * The plan-time blind critic (step 3 of /flow-pipeline) is a SEPARATE
   * feature from the PR-review product lens guarded above — it writes
   * `.flow-tmp/product-critique.md` and reconciles into plan.md's
   * `### Product critique (blind)` subsection, never `agent-output-product.json`.
   * This lint guards that both the gate/read side and the write side of
   * step3-threading.md, plus flow-pipeline/SKILL.md's pointer, keep naming
   * the same artifact and subsection heading.
   */
  const skillsDirForCritic = path.resolve(HERE, "..", "skills", "pipeline");
  const readForCritic = (rel: string) =>
    readSkillText(path.resolve(skillsDirForCritic, rel));
  const t3 = readForCritic("flow-pipeline/references/step3-threading.md");
  const flowPipelineSkill = readForCritic("flow-pipeline/SKILL.md");

  it("step3-threading.md names product-critique.md on both the gate and the write side", () => {
    expect(
      t3.includes("product-critique.md"),
      "step3-threading.md must name 'product-critique.md' as the blind " +
        "critic's artifact on both the staleness-gate read side and the " +
        "reconciliation write side.",
    ).toBe(true);
  });

  it("step3-threading.md and flow-pipeline/SKILL.md both name the '### Product critique (blind)' plan subsection", () => {
    for (const [label, content] of [
      ["step3-threading.md", t3],
      ["flow-pipeline/SKILL.md", flowPipelineSkill],
    ] as const) {
      expect(
        content.includes("Product critique (blind)"),
        `${label} must name the '### Product critique (blind)' plan ` +
          "subsection so the blind-critic contract stays in sync across docs.",
      ).toBe(true);
    }
  });
});

describe("cross-model plan review doc symmetry (AGENTS.md ↔ flow-pipeline/SKILL.md)", () => {
  /**
   * The Layer-2 cross-model plan review is a flow-delegate Bash fan-out (NOT a
   * Task, NOT a tenth exemption). Its "not a tenth exemption" sibling note must
   * appear in BOTH .claude/rules/flow-supervisor-contracts.md `## Don'ts` and flow-pipeline/SKILL.md "Hard
   * rules", using the SAME shared phrase as the Gemini-lens note so a rename
   * can't silently drift one doc out of sync. A separately-anchored guard — it
   * does NOT touch the nine-exemption-count `.toBe`/only-nine lints.
   */
  const PLAN_REVIEW_PHRASE = "cross-model plan review";
  const FANOUT_PHRASE = "Bash fan-out, not an eighth exemption";

  it(".claude/rules/flow-supervisor-contracts.md names the cross-model plan review Bash-fan-out sibling note", () => {
    expect(
      supervisorRulesContent.includes(PLAN_REVIEW_PHRASE),
      `.claude/rules/flow-supervisor-contracts.md '## Don'ts' must name the '${PLAN_REVIEW_PHRASE}' Layer-2 lens.`,
    ).toBe(true);
    expect(
      supervisorRulesContent.includes(FANOUT_PHRASE),
      `.claude/rules/flow-supervisor-contracts.md must carry the shared '${FANOUT_PHRASE}' phrase for the plan-review note.`,
    ).toBe(true);
  });

  it("flow-pipeline/SKILL.md names the cross-model plan review Bash-fan-out sibling note", () => {
    expect(
      content.includes(PLAN_REVIEW_PHRASE),
      `flow-pipeline/SKILL.md must name the '${PLAN_REVIEW_PHRASE}' Layer-2 lens.`,
    ).toBe(true);
    expect(
      content.includes(FANOUT_PHRASE),
      `flow-pipeline/SKILL.md Hard rules must carry the shared '${FANOUT_PHRASE}' phrase for the plan-review note.`,
    ).toBe(true);
  });
});

describe("blind method survey doc symmetry (AGENTS.md ↔ flow-pipeline/SKILL.md)", () => {
  /**
   * The Step-3 blind method survey is a flow-delegate-fanout Bash fan-out
   * (NOT a Task, NOT a tenth exemption). Its "not a tenth exemption"
   * sibling note must appear in BOTH .claude/rules/flow-supervisor-contracts.md `## Don'ts` and
   * flow-pipeline/SKILL.md "Hard rules", using the SAME shared phrase as
   * the Gemini-lens and cross-model-plan-review notes so a rename can't
   * silently drift one doc out of sync. A separately-anchored guard — it
   * does NOT touch the nine-exemption-count `.toBe`/only-nine lints.
   */
  const SURVEY_PHRASE = "blind method survey";
  const FANOUT_PHRASE = "Bash fan-out, not an eighth exemption";
  // Co-anchor both phrases in one regex (bounded to ~400 chars apart) so a
  // drift that leaves one phrase in place while moving/renaming the other
  // into an unrelated paragraph can't silently pass two independent
  // `.includes` checks.
  const coAnchorRe = new RegExp(
    `${SURVEY_PHRASE}[\\s\\S]{0,400}${FANOUT_PHRASE}|${FANOUT_PHRASE}[\\s\\S]{0,400}${SURVEY_PHRASE}`,
  );

  it(".claude/rules/flow-supervisor-contracts.md co-anchors the blind method survey phrase with the Bash-fan-out sibling note in the same Don'ts bullet", () => {
    expect(
      coAnchorRe.test(supervisorRulesContent),
      ".claude/rules/flow-supervisor-contracts.md must carry both phrases in the same Don'ts bullet.",
    ).toBe(true);
    expect(
      supervisorRulesContent.includes(
        "`flow-delegate`/`flow-plan-review`/`flow-blind-survey` calls",
      ),
    ).toBe(true);
  });

  it("flow-pipeline/SKILL.md co-anchors the blind method survey phrase with the Bash-fan-out sibling note", () => {
    expect(
      coAnchorRe.test(content),
      `flow-pipeline/SKILL.md must carry '${SURVEY_PHRASE}' and '${FANOUT_PHRASE}' ` +
        `within ~400 chars of each other in the same note — two independently-true ` +
        `.includes() checks can't catch one phrase drifting into an unrelated paragraph.`,
    ).toBe(true);
  });

  it.each(SURVEY_VERDICTS)(
    "the survey-verdict enum value '%s' and the '- **Survey verdict:**' label appear in discovery-survey-epic.md, prd-template.md, and blind-survey.md",
    (verdict) => {
      for (const [name, text] of [
        ["discovery-survey-epic.md", discoverySurveyEpicContent],
        ["prd-template.md", prdTemplateContent],
        ["blind-survey.md", blindSurveyContent],
      ] as const) {
        expect(
          text.includes(verdict),
          `${name} must contain the verbatim survey-verdict enum value '${verdict}'.`,
        ).toBe(true);
        expect(
          text.includes("- **Survey verdict:**"),
          `${name} must contain the '- **Survey verdict:**' label.`,
        ).toBe(true);
      }
    },
  );

  it.each(VETTING_VERDICTS)(
    "the vetting-verdict enum value '%s' and the '- **Verdict:**' label appear in discovery-instructions.md",
    (verdict) => {
      expect(
        discoveryInstructionsContent.includes(verdict),
        `discovery-instructions.md must contain the verbatim vetting-verdict enum value '${verdict}'.`,
      ).toBe(true);
      expect(
        discoveryInstructionsContent.includes("- **Verdict:**"),
        "discovery-instructions.md must contain the '- **Verdict:**' label.",
      ).toBe(true);
    },
  );

  it("prd-template.md's verdict line is exactly the code enum", () => {
    expect(prdTemplateContent).toContain(
      `- **Survey verdict:** ${SURVEY_VERDICTS.join(" | ")}`,
    );
  });
});

describe("cross-model design review doc symmetry (AGENTS.md ↔ flow-epic-create/SKILL.md)", () => {
  /**
   * The /flow-epic-create Step 4.5 cross-model design review is a flow-plan-review
   * Bash fan-out (NOT a Task, NOT a tenth exemption). Its "not a tenth exemption"
   * sibling note must appear in BOTH .claude/rules/flow-supervisor-contracts.md `## Don'ts` and flow-epic-create/SKILL.md,
   * using the SAME shared phrase as the /flow-pipeline plan-review note so a rename
   * can't silently drift one doc out of sync. A DISTINCT design-review phrase (not
   * the feature "cross-model plan review") independently anchors the epic note. A
   * separately-anchored guard — it does NOT touch the two-named-surface count.
   */
  const DESIGN_REVIEW_PHRASE = "cross-model design review";
  const FANOUT_PHRASE = "Bash fan-out, not an eighth exemption";
  const EPIC_CREATE_PATH = path.resolve(
    HERE,
    "..",
    "skills",
    "pipeline",
    "flow-epic-create",
    "SKILL.md",
  );
  const epicCreateSkillContent = fs.readFileSync(EPIC_CREATE_PATH, "utf8");

  it(".claude/rules/flow-supervisor-contracts.md names the cross-model design review Bash-fan-out sibling note", () => {
    expect(
      supervisorRulesContent.includes(DESIGN_REVIEW_PHRASE),
      `.claude/rules/flow-supervisor-contracts.md '## Don'ts' must name the '${DESIGN_REVIEW_PHRASE}' /flow-epic-create gate.`,
    ).toBe(true);
    expect(
      supervisorRulesContent.includes(FANOUT_PHRASE),
      `.claude/rules/flow-supervisor-contracts.md must carry the shared '${FANOUT_PHRASE}' phrase for the /flow-epic-create design-review note.`,
    ).toBe(true);
  });

  it("flow-epic-create/SKILL.md names the cross-model design review Bash-fan-out sibling note", () => {
    expect(
      epicCreateSkillContent.includes(DESIGN_REVIEW_PHRASE),
      `flow-epic-create/SKILL.md must name the '${DESIGN_REVIEW_PHRASE}' Step 4.5 gate.`,
    ).toBe(true);
    expect(
      epicCreateSkillContent.includes(FANOUT_PHRASE),
      `flow-epic-create/SKILL.md must carry the shared '${FANOUT_PHRASE}' phrase for the design-review note.`,
    ).toBe(true);
  });

  // Durable guard for the "epic decompositions always get two reviewers"
  // contract (SKILL.md prose: `auto` cannot reach `deep` on a design.md
  // artifact shape, so this call site must pin `--depth deep` explicitly).
  // Was a one-shot PR-body Test Steps grep; moved here per Durable-test
  // precedence so a future edit dropping the flag fails CI, not just review.
  it("flow-epic-create/SKILL.md invokes flow-plan-review with --depth deep", () => {
    expect(
      /flow-plan-review\b[\s\S]{0,200}?--depth deep/.test(
        epicCreateSkillContent,
      ),
      "flow-epic-create/SKILL.md's cross-model design review call site must pin " +
        "'--depth deep' — `auto` cannot resolve deep on a design.md artifact shape " +
        "(no `### Task N:` headings, no `### D` subsections), so an epic decomposition " +
        "only gets two reviewers if this flag stays explicit.",
    ).toBe(true);
  });
});

describe("cross-model plan review worktree + convergence pins", () => {
  /**
   * Pins two invariants added by the reviewer-engagement PR: every
   * flow-plan-review review-mode invocation across BOTH SKILL.md call
   * sites must thread `--worktree "$WORKTREE"` (a `worktree-not-provided`
   * skip is a wiring bug, not an environment condition), and
   * flow-pipeline/SKILL.md's convergence rule must be stated as
   * conditional on two genuinely `ran:true` reviewers — not merely "both
   * reviewers dispatched" — so a demoted (non-engaging/empty) reviewer
   * can never be silently re-admitted into the convergence count.
   */
  const EPIC_CREATE_SKILL_MD_PATH = path.resolve(
    HERE,
    "..",
    "skills",
    "pipeline",
    "flow-epic-create",
    "SKILL.md",
  );
  const epicCreateContent = fs.readFileSync(EPIC_CREATE_SKILL_MD_PATH, "utf8");

  it.each([
    ["flow-pipeline/SKILL.md", content],
    ["flow-epic-create/SKILL.md", epicCreateContent],
  ])(
    '%s\'s flow-plan-review call site threads --worktree "$WORKTREE"',
    (name, skillContent) => {
      // `(?!-)` — not `\b` — so this anchors on the real `--start`/review
      // invocation and can never match `flow-plan-review-wait`'s call
      // instead (the waiter's invocation carries no --worktree flag at
      // all, so a `\b`-anchored regex risked a false pass once the waiter
      // was invoked at these sites).
      expect(
        /flow-plan-review(?!-)[\s\S]{0,200}?--worktree "\$WORKTREE"/.test(
          skillContent,
        ),
        `${name}'s flow-plan-review call site must pass --worktree "$WORKTREE" ` +
          "— both tiers pass the repository itself as the reviewer's sole " +
          "--add-dir, and an omitted flag is a wiring bug (worktree-not-provided). " +
          "This must be anchored to the flow-plan-review invocation itself, not " +
          "merely present anywhere in the file (e.g. on an unrelated " +
          "flow-state-update call), and must not accidentally match " +
          "flow-plan-review-wait's invocation instead.",
      ).toBe(true);
    },
  );

  it("flow-pipeline/SKILL.md states the convergence rule is conditional on two ran:true reviewers", () => {
    expect(
      content.includes("reviewers[]` holds exactly two `ran:true` entries"),
      "flow-pipeline/SKILL.md's convergence-rule prose must require " +
        "reviewers[] to hold exactly two ran:true entries — a demoted " +
        "(non-engaging/empty) reviewer must not count as a survivor for " +
        "the convergence rule.",
    ).toBe(true);
  });

  // Short shared-phrase pins for the async wake-ladder contract, mirroring
  // the FANOUT_PHRASE precedent above — pinning a full sentence would turn
  // every prose improvement into a two-site byte-exact chore.
  const WAKE_LADDER_PHRASES = [
    "flow-plan-review --start",
    "flow-plan-review --check",
    "flow-plan-review-wait",
  ];

  it.each(
    WAKE_LADDER_PHRASES.flatMap((phrase) => [
      ["flow-pipeline/SKILL.md", content, phrase] as const,
      ["flow-epic-create/SKILL.md", epicCreateContent, phrase] as const,
    ]),
  )("%s carries the wake-ladder phrase %s", (name, skillContent, phrase) => {
    expect(
      skillContent.includes(phrase),
      `${name} must carry the phrase "${phrase}" — both call sites migrate ` +
        "to the async --start/--check/--wait wake ladder together, and a " +
        "change at only one site must fail this pin.",
    ).toBe(true);
  });

  it.each([
    ["flow-pipeline/SKILL.md", content],
    ["flow-epic-create/SKILL.md", epicCreateContent],
  ])(
    "%s no longer carries a timeout: 600000 override on a flow-plan-review call",
    (name, skillContent) => {
      expect(
        /flow-plan-review\b[\s\S]{0,80}?timeout:\s*600000/.test(skillContent),
        `${name} must not pass timeout: 600000 to a flow-plan-review Bash ` +
          "call — --start and --check are both sub-second, so the ceiling " +
          "override this PR removes must not reappear.",
      ).toBe(false);
    },
  );

  it("flow-pipeline/SKILL.md names its own pending phase (plan-review-pending)", () => {
    expect(content.includes("plan-review-pending")).toBe(true);
  });

  it("flow-epic-create/SKILL.md names its own pending phase (epic-plan-review-pending)", () => {
    expect(epicCreateContent.includes("epic-plan-review-pending")).toBe(true);
  });

  it("both SKILL.md sites name reviewer-timeout in the 'ran but produced nothing' class", () => {
    expect(content.includes("reviewer-timeout")).toBe(true);
    expect(epicCreateContent.includes("reviewer-timeout")).toBe(true);
  });
});

describe("Fix-Applier artifact JSON schema drift (flow-pr-review/SKILL.md ↔ flow-fix-applier-instructions/SKILL.md)", () => {
  const REQUIRED_KEYS = [
    "status",
    "commits",
    "deferred",
    "rejected_alternatives",
    "anti_patterns_found",
    "summary",
  ];

  it.each(REQUIRED_KEYS)(
    "flow-pr-review/SKILL.md declares the '%s' top-level key for the fix-applier artifact",
    (key) => {
      expect(
        prReviewContent.includes(`\`${key}\``),
        `flow-pr-review/SKILL.md must reference '\`${key}\`' as one of the artifact's typed fields. ` +
          `Missing the key here means a downstream Step (9/10/11/12) consumer drifts away from ` +
          `the schema documented in flow-fix-applier-instructions/SKILL.md.`,
      ).toBe(true);
    },
  );

  it.each(REQUIRED_KEYS)(
    "flow-fix-applier-instructions/SKILL.md declares the '%s' top-level key in the artifact schema",
    (key) => {
      expect(
        fixApplierContent.includes(`"${key}"`),
        `flow-fix-applier-instructions/SKILL.md step 9 must include '"${key}"' in the JSON schema fenced block. ` +
          `Drift between this file and flow-pr-review/SKILL.md silently breaks the wrapper-subagent contract.`,
      ).toBe(true);
    },
  );

  it("flow-pr-review/SKILL.md has a Fix-Applier Subagent section", () => {
    expect(
      prReviewContent.includes("# Fix-Applier Subagent"),
      "flow-pr-review/SKILL.md must have a top-level '# Fix-Applier Subagent' section that " +
        "documents the spawn procedure and prompt template. The exemption in flow-pipeline/SKILL.md " +
        "Hard rules and .claude/rules/flow-supervisor-contracts.md '## Don'ts' is anchored on this heading name.",
    ).toBe(true);
  });

  it("flow-pr-review/references/fix-applier-spawn-prompt.md instructs the subagent on negative-findings slots", () => {
    const hasNegativeFindings =
      fixApplierSpawnPromptContent.includes("rejected_alternatives") &&
      fixApplierSpawnPromptContent.includes("anti_patterns_found") &&
      fixApplierSpawnPromptContent.includes("silence is not the default");
    expect(
      hasNegativeFindings,
      "flow-pr-review/references/fix-applier-spawn-prompt.md must affirmatively instruct the subagent to " +
        "populate 'rejected_alternatives' and 'anti_patterns_found' (and warn that 'silence is " +
        "not the default'). Without this, the subagent defaults to leaving the slots empty and " +
        "the user-redirect contract is silently broken.",
    ).toBe(true);
  });

  it("flow-pr-review/references/agent-prompts.md instructs every review lens on the negative-findings slots", () => {
    // Slice to the shared block every lens actually reads (everything before
    // the per-lens sections starting at '## Bug Detection Agent') so this
    // guard can't pass merely because the tokens survive somewhere ELSE in
    // the file (e.g. the Gemini-only section) after the shared block itself
    // is deleted.
    const sharedBlockEnd = agentPromptsContent.indexOf(
      "## Bug Detection Agent",
    );
    expect(sharedBlockEnd).toBeGreaterThan(-1);
    const sharedBlock = agentPromptsContent.slice(0, sharedBlockEnd);
    const hasNegativeFindings =
      sharedBlock.includes("rejected_alternatives") &&
      sharedBlock.includes("anti_patterns_found") &&
      /silence is not the default/i.test(sharedBlock);
    expect(
      hasNegativeFindings,
      "flow-pr-review/references/agent-prompts.md's shared block (everything before " +
        "'## Bug Detection Agent') must affirmatively instruct every review lens to " +
        "populate 'rejected_alternatives' and 'anti_patterns_found' (and warn that 'silence is " +
        "not the default'). Without this, a lens defaults to leaving the slots empty (or omitting " +
        "the keys entirely) and the Consolidator's lens-negatives pass-through channel is silently starved.",
    ).toBe(true);
  });

  it("flow-pipeline/references/merge-resolver-spawn-prompt.md carries all nine spawn-prompt placeholders", () => {
    const placeholders = [
      "{{INSTRUCTIONS_PATH}}",
      "{{PR}}",
      "{{BASE_BRANCH}}",
      "{{MERGE_STDERR}}",
      "{{CONFLICTING_FILES}}",
      "{{WORKTREE}}",
      "{{PR_DESCRIPTION}}",
      "{{ARTIFACT_PATH}}",
      "{{MARKER_CHECK_CMD}}",
    ];
    const missing = placeholders.filter(
      (p) => !mergeResolverSpawnPromptContent.includes(p),
    );
    expect(
      missing,
      "flow-pipeline/references/merge-resolver-spawn-prompt.md must carry every " +
        "spawn-prompt placeholder the flow-pipeline SKILL.md Step 10 composer fills; a " +
        "silently dropped placeholder would spawn the merge-conflict resolver with an " +
        "unfilled template. Missing: " +
        missing.join(", "),
    ).toEqual([]);
  });

  it("flow-fix-applier-instructions/SKILL.md documents the per-entry 'introduced_by_this_pr' field", () => {
    expect(
      fixApplierContent.includes("introduced_by_this_pr"),
      "flow-fix-applier-instructions/SKILL.md must document the per-entry " +
        "'introduced_by_this_pr' boolean on anti_patterns_found entries. Dropping it here " +
        "breaks lockstep with the fix-applier-schema.ts validator that now requires the field.",
    ).toBe(true);
  });

  it("flow-fix-applier-instructions/SKILL.md documents why_not_fixed and the provenance-blind bar", () => {
    expect(fixApplierContent).toContain("why_not_fixed");
    expect(fixApplierContent).toContain("Pre-existing is not a reason");
  });

  it("flow-pr-review/references/fix-applier-spawn-prompt.md carries why_not_fixed and the Bundle continuation message", () => {
    expect(fixApplierSpawnPromptContent).toContain("why_not_fixed");
    expect(fixApplierSpawnPromptContent).toContain("## Bundle continuation");
  });

  it("flow-pr-review/SKILL.md Step 8 wires the bundle check with exactly one continuation", () => {
    expect(prReviewContent).toContain("flow-fix-applier-bundle-check");
    expect(prReviewContent).toContain("SendMessage");
    expect(prReviewContent).toContain("exactly ONE continuation");
    expect(prReviewContent).not.toContain("no new field is added");
  });

  it(".claude/rules/flow-supervisor-contracts.md names the bundle continuation carve-out", () => {
    expect(supervisorRulesContent).toContain("bundle continuation");
  });

  it("flow-pr-review/SKILL.md documents the per-entry 'introduced_by_this_pr' field", () => {
    expect(
      prReviewContent.includes("introduced_by_this_pr"),
      "flow-pr-review/SKILL.md must document the per-entry 'introduced_by_this_pr' boolean on " +
        "anti_patterns_found entries (Step-12 renderer note). Dropping it here breaks lockstep.",
    ).toBe(true);
  });

  it("flow-pr-review/references/fix-applier-spawn-prompt.md instructs the subagent on 'introduced_by_this_pr'", () => {
    expect(
      fixApplierSpawnPromptContent.includes("introduced_by_this_pr"),
      "flow-pr-review/references/fix-applier-spawn-prompt.md must instruct the subagent to set " +
        "'introduced_by_this_pr' on every anti_patterns_found entry. Dropping it here breaks lockstep.",
    ).toBe(true);
  });

  it("flow-fix-applier-instructions/SKILL.md documents the self-validate-before-exit step (validator invocation + re-emit-once)", () => {
    expect(
      fixApplierContent.includes("flow-fix-applier-schema --validate"),
      "flow-fix-applier-instructions/SKILL.md must invoke 'flow-fix-applier-schema --validate' " +
        "in section 9 so the subagent self-validates its candidate artifact before the mv. " +
        "Dropping it here lets the subagent exit with an off-shape artifact undetected.",
    ).toBe(true);
    const hasReEmitOnce =
      fixApplierContent.includes("re-emit") &&
      (fixApplierContent.includes("EXACTLY ONCE") ||
        fixApplierContent.includes("exactly once") ||
        fixApplierContent.includes("once"));
    expect(
      hasReEmitOnce,
      "flow-fix-applier-instructions/SKILL.md must document the re-emit-once contract " +
        "(re-emit a corrected artifact exactly once on validation failure). Dropping this prose " +
        "breaks the self-validate-before-exit hardening.",
    ).toBe(true);
  });
});

describe("Edit-Applier artifact JSON schema drift (flow-coder/SKILL.md ↔ flow-coder-instructions/SKILL.md)", () => {
  const CODER_REQUIRED_KEYS = [
    "status",
    "edits",
    "verify_status",
    "rejected_alternatives",
    "anti_patterns_found",
    "summary",
  ];

  it.each(CODER_REQUIRED_KEYS)(
    "flow-coder/SKILL.md declares the '%s' top-level key for the edit-applier artifact",
    (key) => {
      expect(
        coderContent.includes(`\`${key}\``),
        `flow-coder/SKILL.md must reference '\`${key}\`' as one of the artifact's typed fields. ` +
          `Missing the key here means a downstream consumer (/flow-new-feature step 5, /flow-verify step 3, /flow-refactoring step 3) ` +
          `drifts away from the schema documented in flow-coder-instructions/SKILL.md.`,
      ).toBe(true);
    },
  );

  it.each(CODER_REQUIRED_KEYS)(
    "flow-coder-instructions/SKILL.md declares the '%s' top-level key in the artifact schema",
    (key) => {
      expect(
        coderInstructionsContent.includes(`"${key}"`),
        `flow-coder-instructions/SKILL.md step 4 must include '"${key}"' in the JSON schema fenced block. ` +
          `Drift between this file and flow-coder/SKILL.md silently breaks the wrapper-subagent contract.`,
      ).toBe(true);
    },
  );

  it("flow-coder/SKILL.md has an Independent Edit-Applier Subagent section", () => {
    expect(
      coderContent.includes("## Independent Edit-Applier Subagent"),
      "flow-coder/SKILL.md must have an '## Independent Edit-Applier Subagent' section that " +
        "documents the spawn procedure and prompt template. The exemption in flow-pipeline/SKILL.md " +
        "Hard rules and .claude/rules/flow-supervisor-contracts.md '## Don'ts' is anchored on this heading name.",
    ).toBe(true);
  });

  it("flow-coder/SKILL.md spawn-prompt template instructs the subagent on negative-findings slots", () => {
    const hasNegativeFindings =
      coderContent.includes("rejected_alternatives") &&
      coderContent.includes("anti_patterns_found") &&
      coderContent.includes("silence is not the default");
    expect(
      hasNegativeFindings,
      "flow-coder/SKILL.md's spawn prompt template must affirmatively instruct the subagent to " +
        "populate 'rejected_alternatives' and 'anti_patterns_found' (and warn that 'silence is " +
        "not the default'). Without this, the subagent defaults to leaving the slots empty and " +
        "the user-redirect contract is silently broken.",
    ).toBe(true);
  });

  it("flow-coder-instructions/SKILL.md documents the per-entry 'introduced_by_this_pr' field", () => {
    expect(
      coderInstructionsContent.includes("introduced_by_this_pr"),
      "flow-coder-instructions/SKILL.md must document the per-entry 'introduced_by_this_pr' " +
        "boolean on anti_patterns_found entries. Dropping it here breaks lockstep with the " +
        "coder-schema.ts validator that now requires the field.",
    ).toBe(true);
  });

  it("flow-coder/SKILL.md documents the per-entry 'introduced_by_this_pr' field", () => {
    expect(
      coderContent.includes("introduced_by_this_pr"),
      "flow-coder/SKILL.md must document the per-entry 'introduced_by_this_pr' boolean on " +
        "anti_patterns_found entries (spawn-prompt template). Dropping it here breaks lockstep.",
    ).toBe(true);
  });

  it("flow-coder/SKILL.md cross-references AGENTS.md and flow-pipeline/SKILL.md", () => {
    expect(
      coderContent.includes("AGENTS.md"),
      "flow-coder/SKILL.md must reference 'AGENTS.md' so the bidirectional contract is discoverable.",
    ).toBe(true);
    expect(
      coderContent.includes("skills/pipeline/flow-pipeline/SKILL.md"),
      "flow-coder/SKILL.md must reference 'skills/pipeline/flow-pipeline/SKILL.md' so the named " +
        "exemption pointer is discoverable.",
    ).toBe(true);
  });

  it(".claude/rules/flow-supervisor-contracts.md cross-references flow-coder/SKILL.md", () => {
    expect(
      supervisorRulesContent.includes("skills/pipeline/flow-coder/SKILL.md"),
      ".claude/rules/flow-supervisor-contracts.md must reference 'skills/pipeline/flow-coder/SKILL.md' inside the fifth Task-tool " +
        "exemption block so the bidirectional contract holds.",
    ).toBe(true);
  });
});

describe("Metadata-triage artifact JSON schema drift (flow-pr-review/SKILL.md)", () => {
  // skip_kind is intentionally NOT in the required-keys list — it's emitted
  // only on `decision: "skip"` and omitted on `decision: "proceed"`. The
  // sibling Fix-Applier and Edit-Applier schemas list every key as required;
  // the metadata triage's optional skip_kind diverges from that pattern by
  // design.
  //
  // prompt_interpretation_tension IS in the required-keys list — it's emitted
  // on every verdict (always-emit boolean, never undefined) so the downstream
  // Pattern & Consistency Agent at Step 2 can read it from the artifact
  // unconditionally. Sibling contract: skills/pipeline/flow-product-planning/
  // references/discovery-prompt-interpretation.md "Prompt interpretation (conditional)"
  // is the single source of truth for the detection heuristic and the
  // four-value Recommended-path enum.
  const GATEKEEPER_REQUIRED_KEYS = [
    "decision",
    "reason",
    "summary",
    "prompt_interpretation_tension",
  ];

  it.each(GATEKEEPER_REQUIRED_KEYS)(
    "flow-pr-review/SKILL.md declares the '%s' top-level key for the metadata-triage artifact",
    (key) => {
      expect(
        prReviewContent.includes(`\`${key}\``),
        `flow-pr-review/SKILL.md must reference '\`${key}\`' as one of the metadata-triage ` +
          `artifact's typed fields. Drift here means the wrapper's branch-on-.decision ` +
          `logic at Step 1.5 silently falls through if a field gets renamed. Mirrors the ` +
          `parallel Fix-Applier and Edit-Applier schema-drift lints above.`,
      ).toBe(true);
    },
  );

  it("flow-pr-review/SKILL.md documents the optional 'skip_kind' field for the metadata-triage artifact", () => {
    expect(
      prReviewContent.includes("`skip_kind`") ||
        prReviewContent.includes('"skip_kind"'),
      "flow-pr-review/SKILL.md must reference 'skip_kind' (as `skip_kind` or \"skip_kind\") " +
        "in the metadata triage's documented artifact shape. The field is optional " +
        '(emitted only on decision: "skip") but the prose must still surface it so the ' +
        "wrapper's reader knows to expect it on skip verdicts.",
    ).toBe(true);
  });

  it("flow-pr-review/SKILL.md has a Step 1.5 Metadata Triage section", () => {
    expect(
      prReviewContent.includes("# Step 1.5 Metadata Triage"),
      "flow-pr-review/SKILL.md must have a top-level '# Step 1.5 Metadata Triage' " +
        "section describing the inline triage (no Task-tool spawn).",
    ).toBe(true);
  });

  it("pr-review-last-sha: read-site AND write-site both live in flow-pr-review/SKILL.md", () => {
    // The marker file is the load-bearing input to the metadata triage's
    // "no-new-commits" skip rule. Without a write site on the clean Step 13
    // completion path, the most cost-effective skip rule is permanently
    // unreachable — every invocation falls through to the full Sonnet fan-out
    // even when the PR head SHA is unchanged since the last clean review.
    // Since the triage went inline, both the read-site (Step 1.5) and the
    // write-site (Step 13's clean-completion block) live in the same file.
    // This lint asserts both sides of the paired contract so a future drift
    // can't silently break the skip rule.
    const occurrences = (prReviewContent.match(/pr-review-last-sha/g) ?? [])
      .length;
    expect(
      occurrences >= 2,
      `flow-pr-review/SKILL.md must reference 'pr-review-last-sha' at both the Step 1.5 ` +
        `read-site (no-new-commits skip rule) and the Step 13 write-site. Found ` +
        `${occurrences} occurrence(s); a missing read means the skip rule is dead code, ` +
        `a missing write means the marker is never created.`,
    ).toBe(true);
  });
});

describe("Consolidator artifact JSON schema drift (flow-pr-review/SKILL.md)", () => {
  // The Consolidator-Validator subagent's artifact at
  // <worktree>/.flow-tmp/consolidator-result.json has five REQUIRED
  // top-level keys, plus three OPTIONAL per-lens pass-through keys
  // (`lens_rejected_alternatives`, `lens_anti_patterns_found`,
  // `lens_negatives_missing`) — optional on the runtime validator, but
  // still documented prose the Consolidator's instructions must name so a
  // field rename in either direction can't silently drift the prose
  // contract away from bin/lib/agent-finding-schema.ts. This array (kept
  // under its original name for lint continuity) now pins all eight.
  const CONSOLIDATOR_REQUIRED_KEYS = [
    "consolidated_findings",
    "dropped_by_validation",
    "rejected_alternatives",
    "anti_patterns_found",
    "summary",
    "lens_rejected_alternatives",
    "lens_anti_patterns_found",
    "lens_negatives_missing",
  ];

  const CONSOLIDATOR_INSTRUCTIONS_PATH = path.resolve(
    HERE,
    "..",
    "skills",
    "pipeline",
    "flow-consolidator-instructions",
    "SKILL.md",
  );
  const consolidatorInstructionsContent = fs.readFileSync(
    CONSOLIDATOR_INSTRUCTIONS_PATH,
    "utf8",
  );

  it.each(CONSOLIDATOR_REQUIRED_KEYS)(
    "flow-pr-review/SKILL.md declares the '%s' top-level key for the consolidator artifact",
    (key) => {
      expect(
        prReviewContent.includes(`\`${key}\``),
        `flow-pr-review/SKILL.md must reference '\`${key}\`' as one of the ` +
          `consolidator artifact's typed fields. Drift here means a field ` +
          `rename in bin/lib/agent-finding-schema.ts could silently drift ` +
          `away from the prose contract — Step 4's reader would silently ` +
          `read the wrong key.`,
      ).toBe(true);
    },
  );

  it.each(CONSOLIDATOR_REQUIRED_KEYS)(
    "flow-consolidator-instructions/SKILL.md declares the '%s' top-level key in the artifact schema",
    (key) => {
      expect(
        consolidatorInstructionsContent.includes(key),
        `flow-consolidator-instructions/SKILL.md must include '${key}' in ` +
          `the artifact schema documentation. Drift between this file and ` +
          `flow-pr-review/SKILL.md silently breaks the wrapper-subagent contract.`,
      ).toBe(true);
    },
  );

  it("flow-pr-review/SKILL.md has an Independent Consolidator-Validator Subagent section", () => {
    expect(
      prReviewContent.includes("# Independent Consolidator-Validator Subagent"),
      "flow-pr-review/SKILL.md must have a top-level '# Independent Consolidator-Validator Subagent' " +
        "section. The exemption in flow-pipeline/SKILL.md Hard rules and " +
        ".claude/rules/flow-supervisor-contracts.md '## Don'ts' is anchored on this heading name.",
    ).toBe(true);
  });

  it("flow-pr-review/SKILL.md declares the Step 3.5 label and the consolidator-result.json path", () => {
    expect(
      prReviewContent.includes("3.5"),
      "flow-pr-review/SKILL.md must reference '3.5' as a canonical step label so " +
        "the result-artifact step enumeration stays in sync with the new step.",
    ).toBe(true);
    expect(
      prReviewContent.includes("consolidator-result.json"),
      "flow-pr-review/SKILL.md must reference 'consolidator-result.json' so the " +
        "artifact path is grep-discoverable. Drift here means the Step 3.5 " +
        "post-spawn existence check could silently fall through.",
    ).toBe(true);
  });
});

describe("AGENTS.md Output style anchors", () => {
  it("AGENTS.md contains the prompt-as-evidence-of-intent rule anchor phrase exactly once", () => {
    // The bolded anchor phrase **Treat user prompts as evidence of intent,
    // not exhaustive specifications.** is the stable lint hook for the rule
    // documented at AGENTS.md `## Output style`. Downstream contracts
    // (skills/pipeline/flow-product-planning/references/discovery-prompt-interpretation.md's
    // "Prompt interpretation (conditional)" sub-section,
    // skills/pipeline/flow-new-feature/SKILL.md Step 2's tension surfacing,
    // skills/pipeline/flow-pipeline/SKILL.md Step 3's non-feature-intent
    // routing, skills/pipeline/flow-pr-review/SKILL.md Step 1.5's metadata-triage
    // tension field) all refer to this rule by name. Renaming the rule's
    // anchor phrase requires updating this assertion in the same commit.
    const matches = agentsContent.match(
      /^- \*\*Treat user prompts as evidence of intent, not exhaustive specifications\.\*\*/gm,
    );
    expect(
      matches?.length ?? 0,
      "AGENTS.md must contain the rule anchor phrase " +
        "'- **Treat user prompts as evidence of intent, not exhaustive specifications.**' " +
        "exactly once at the start of a list item in `## Output style`. " +
        "Found " +
        (matches?.length ?? 0) +
        " match(es).",
    ).toBe(1);
  });

  it("AGENTS.md prompt-as-evidence rule names PR #170 as the canonical precedent", () => {
    // The rule body's PR #170 precedent reference is load-bearing: it grounds
    // the abstract "treat prompts as intent" instruction in a concrete failure
    // mode the reader can search for. If the precedent reference is lost in
    // a future rewrite, the rule becomes pure abstraction and the connection
    // to the canonical incident gets harder to recover.
    expect(
      agentsContent.includes("PR #170"),
      "AGENTS.md must reference 'PR #170' inside the prompt-as-evidence-of-intent " +
        "rule body. This is the canonical precedent for the rule (four prescribed " +
        "trims landed at -71 lines vs a <800-line target, with no tension surfaced).",
    ).toBe(true);
  });

  it("AGENTS.md contains the middle-ground rule anchor phrase exactly once", () => {
    // The bolded anchor phrase **Consider the middle ground when a request
    // is framed as a binary choice.** is the stable lint hook for the rule
    // documented at AGENTS.md `## Output style`. Downstream contracts
    // (skills/pipeline/flow-product-planning/references/discovery-instructions.md's
    // step 3 Trade-offs row + step 4 Architecture Checkpoint,
    // skills/pipeline/flow-product-planning/references/discovery-playbook.md's
    // "Fork" technique, skills/pipeline/flow-new-feature/SKILL.md Step 2's
    // "Consider alternatives" bullet) all refer to this rule by name.
    // Renaming the rule's anchor phrase requires updating this assertion
    // in the same commit.
    const matches = agentsContent.match(
      /^- \*\*Consider the middle ground when a request is framed as a binary choice\.\*\*/gm,
    );
    expect(
      matches?.length ?? 0,
      "AGENTS.md must contain the rule anchor phrase " +
        "'- **Consider the middle ground when a request is framed as a binary choice.**' " +
        "exactly once at the start of a list item in `## Output style`. " +
        "Found " +
        (matches?.length ?? 0) +
        " match(es).",
    ).toBe(1);
  });

  it("AGENTS.md contains the fix-now-vs-defer rule anchor phrase exactly once", () => {
    // The bolded anchor phrase **Fix cheap, in-scope robustness issues now
    // rather than deferring them.** is the stable lint hook for the rule
    // documented at AGENTS.md `## Output style`. The full fix-now-vs-defer
    // bar it summarises lives at the two enforcement sites
    // (templates/references/agent-conduct.md `## Anti-Overengineering` and
    // skills/pipeline/flow-fix-applier-instructions/SKILL.md);
    // this rule is the flow-repo-side decision-discipline pointer. Renaming
    // the rule's anchor phrase requires updating this assertion in the same
    // commit.
    const matches = agentsContent.match(
      /^- \*\*Fix cheap, in-scope robustness issues now rather than deferring them\.\*\*/gm,
    );
    expect(
      matches?.length ?? 0,
      "AGENTS.md must contain the rule anchor phrase " +
        "'- **Fix cheap, in-scope robustness issues now rather than deferring them.**' " +
        "exactly once at the start of a list item in `## Output style`. " +
        "Found " +
        (matches?.length ?? 0) +
        " match(es).",
    ).toBe(1);
  });

  it("AGENTS.md contains the production-bound rule anchor phrase exactly once", () => {
    // The bolded anchor phrase **Treat every request as production-bound, not
    // a hobby project.** is the stable lint hook for the rule documented at
    // AGENTS.md `## Output style`. It governs the include-vs-defer decision
    // (cohesion over size) and the production-quality bar; the full treatment
    // lives at templates/references/agent-conduct.md (`## Scope: bundle cohesive work,
    // defer only separate features`), and the skill-side enforcement sites
    // (skills/pipeline/flow-product-planning/references/discovery-instructions.md's
    // "Bar for inclusion" + skills/pipeline/flow-new-feature/SKILL.md Step 2's
    // "Suggest complementary enhancements" bullet) cite this rule by name.
    // Renaming the rule's anchor phrase requires updating this assertion in
    // the same commit.
    const matches = agentsContent.match(
      /^- \*\*Treat every request as production-bound, not a hobby project\.\*\*/gm,
    );
    expect(
      matches?.length ?? 0,
      "AGENTS.md must contain the rule anchor phrase " +
        "'- **Treat every request as production-bound, not a hobby project.**' " +
        "exactly once at the start of a list item in `## Output style`. " +
        "Found " +
        (matches?.length ?? 0) +
        " match(es).",
    ).toBe(1);
  });

  it("AGENTS.md contains the ultimate-goal rule anchor phrase exactly once", () => {
    // The bolded anchor phrase **Understand the ultimate goal behind the
    // request, not just the literal ask.** is the stable lint hook for the rule
    // documented at AGENTS.md `## Output style`. It governs request *altitude*
    // (ladder up from the proposed solution to the goal it serves); the full
    // technique lives at
    // skills/pipeline/flow-product-planning/references/discovery-playbook.md (Ladder
    // Up), and the skill-side entry point — skills/pipeline/flow-pipeline/SKILL.md
    // step 1's goal-framing sub-step + discovery-instructions.md's caller-supplied
    // ultimate-goal prior — reuses it. Renaming the rule's anchor phrase requires
    // updating this assertion in the same commit.
    const matches = agentsContent.match(
      /^- \*\*Understand the ultimate goal behind the request, not just the literal ask\.\*\*/gm,
    );
    expect(
      matches?.length ?? 0,
      "AGENTS.md must contain the rule anchor phrase " +
        "'- **Understand the ultimate goal behind the request, not just the literal ask.**' " +
        "exactly once at the start of a list item in `## Output style`. " +
        "Found " +
        (matches?.length ?? 0) +
        " match(es).",
    ).toBe(1);
  });

  it("AGENTS.md contains the impact-first-language rule anchor phrase exactly once", () => {
    // The bolded anchor phrase **Explain problems impact-first in plain
    // language.** is the stable lint hook for the rule documented at
    // AGENTS.md `## Output style`. Its rationale lives at
    // references/output-style.md `## Explain problems impact-first in
    // plain language`, and its applied contract — the six language
    // rules plus five worked before/after pairs — lives at
    // skills/pipeline/flow-pipeline/references/pause-output-contract.md
    // `## Language contract`. Renaming the rule's anchor phrase requires
    // updating this assertion in the same commit.
    const matches = agentsContent.match(
      /^- \*\*Explain problems impact-first in plain language\.\*\*/gm,
    );
    expect(
      matches?.length ?? 0,
      "AGENTS.md must contain the rule anchor phrase " +
        "'- **Explain problems impact-first in plain language.**' " +
        "exactly once at the start of a list item in `## Output style`. " +
        "Found " +
        (matches?.length ?? 0) +
        " match(es).",
    ).toBe(1);
  });

  it("AGENTS.md contains the scannable-numbered-steps rule anchor phrase exactly once", () => {
    // The bolded anchor phrase **Emit instructions as scannable numbered
    // steps.** is the stable lint hook for the rule documented at
    // AGENTS.md `## Output style`. Its rationale lives at
    // references/output-style.md `## Emit instructions as scannable
    // numbered steps`, and its enforceable shape — the numbered-step
    // rule, the SCOPE reconciliation with the informal pause-block
    // `**Next action:**` slot, the `discrete action` definition, and the
    // three carve-outs — lives at
    // skills/pipeline/flow-pipeline/references/pause-output-contract.md
    // `## Step contract`. Renaming the rule's anchor phrase requires
    // updating this assertion in the same commit.
    const matches = agentsContent.match(
      /^- \*\*Emit instructions as scannable numbered steps\.\*\*/gm,
    );
    expect(
      matches?.length ?? 0,
      "AGENTS.md must contain the rule anchor phrase " +
        "'- **Emit instructions as scannable numbered steps.**' " +
        "exactly once at the start of a list item in `## Output style`. " +
        "Found " +
        (matches?.length ?? 0) +
        " match(es).",
    ).toBe(1);
  });

  it("AGENTS.md contains the clickable-target rule anchor phrase exactly once", () => {
    // The bolded anchor phrase **Route every emitted path/PR/issue URL
    // through `bin/lib/link.ts` or a raw-target-labelled markdown link.**
    // is the stable lint hook for the rule documented at AGENTS.md
    // `## Output style`. Its rationale — the label-equals-raw-target
    // invariant, the terminal (OSC 8) vs markdown mode split, the
    // FORCE_COLOR carve-out in `hyperlinksEnabled`, the never-linkify
    // list, and the tmux `terminal-features` prerequisite — lives at
    // references/output-style.md `## Route every emitted path/PR/issue
    // URL through bin/lib/link.ts`. Renaming the rule's anchor phrase
    // requires updating this assertion in the same commit.
    const matches = agentsContent.match(
      /^- \*\*Route every emitted path\/PR\/issue URL through `bin\/lib\/link\.ts` or a raw-target-labelled markdown link\.\*\*/gm,
    );
    expect(
      matches?.length ?? 0,
      "AGENTS.md must contain the rule anchor phrase " +
        "'- **Route every emitted path/PR/issue URL through " +
        "`bin/lib/link.ts` or a raw-target-labelled markdown link.**' " +
        "exactly once at the start of a list item in `## Output style`. " +
        "Found " +
        (matches?.length ?? 0) +
        " match(es).",
    ).toBe(1);
  });

  it("references/output-style.md carries the clickable-target rule section", () => {
    // Every AGENTS.md `## Output style` bullet has a matching rationale
    // section in references/output-style.md — the file's documented
    // one-section-per-bullet convention. This is the second half of the
    // anchor-test pair above.
    const c = fs.readFileSync(
      path.join(HERE, "..", "references", "output-style.md"),
      "utf8",
    );
    expect(c).toContain(
      "## Route every emitted path/PR/issue URL through a click target",
    );
  });

  it("AGENTS.md contains the product-lens impact-first rule anchor phrase exactly once", () => {
    // The bolded anchor phrase **Frame every explanation impact-first for
    // a product-lens reader.** is the stable lint hook for the rule
    // documented at AGENTS.md `## Output style`. Its rationale (worked
    // examples, exclusion list, per-stage focus table) lives at
    // references/output-style.md `## Frame every explanation
    // impact-first for a product-lens reader`, and the pause-point
    // widening sentence lives at
    // skills/pipeline/flow-pipeline/references/pause-output-contract.md.
    // Renaming the rule's anchor phrase requires updating this assertion
    // in the same commit.
    const matches = agentsContent.match(
      /^- \*\*Frame every explanation impact-first for a product-lens reader\.\*\*/gm,
    );
    expect(
      matches?.length ?? 0,
      "AGENTS.md must contain the rule anchor phrase " +
        "'- **Frame every explanation impact-first for a product-lens " +
        "reader.**' exactly once at the start of a list item in " +
        "`## Output style`. Found " +
        (matches?.length ?? 0) +
        " match(es).",
    ).toBe(1);
  });
});

describe("Prompt-interpretation contract anchors", () => {
  // discovery-prompt-interpretation.md is the single source of truth for the four-value
  // Recommended-path enum that bin/flow-step3-route.ts exact-matches against.
  // bin/flow-step3-route.test.ts enumerates the four values, but nothing
  // catches a drop / rename in discovery-prompt-interpretation.md itself — that's the
  // upstream silent-drift footgun this anchor block guards.
  it.each([
    "methods plausibly reach target",
    "extend scope with named additional safe steps",
    "relax target",
    "split into multiple pipelines",
  ])(
    "discovery-prompt-interpretation.md contains the Recommended-path enum value '%s'",
    (enumValue) => {
      expect(
        discoveryPromptInterpretationContent.includes(enumValue),
        `discovery-prompt-interpretation.md must contain the verbatim Recommended-path enum ` +
          `value '${enumValue}'. This file is the single source of truth (see the ` +
          `"Single source of truth" paragraph in the same file); bin/flow-step3-route.ts ` +
          `exact-matches against the first string, and drift here silently routes ` +
          `pipeline runs the wrong way. Rename the value in lock-step across this ` +
          `file, bin/flow-step3-route.ts, and bin/flow-step3-route.test.ts.`,
      ).toBe(true);
    },
  );

  it("discovery-prompt-interpretation.md contains the '### Prompt interpretation (conditional)' heading", () => {
    expect(
      discoveryPromptInterpretationContent.includes(
        "### Prompt interpretation (conditional)",
      ),
      "discovery-prompt-interpretation.md must contain the heading " +
        "'### Prompt interpretation (conditional)' verbatim. The PRD template " +
        "(skills/pipeline/flow-product-planning/templates/prd-template.md), pr-review's " +
        "Step 1.5 metadata triage (skills/pipeline/flow-pr-review/SKILL.md), " +
        "and the AGENTS.md Output style rule all cite this heading by name. " +
        "Renaming requires a lock-step update across those four files.",
    ).toBe(true);
  });

  // agent-prompts.md's Pattern & Consistency Agent step 9 anchor is referenced
  // from skills/pipeline/flow-pr-review/SKILL.md step 5 (the {{PROMPT_INTERPRETATION_TENSION}}
  // template-variable substitution site). Dropping the step would leave the
  // template variable un-consumed, and the SKILL.md prose would still claim a
  // step exists that the linter can't find.
  it("agent-prompts.md Pattern & Consistency Process contains the 'Prompt-interpretation tension check' anchor", () => {
    expect(
      agentPromptsContent.includes(
        "Prompt-interpretation tension check (conditional)",
      ),
      "agent-prompts.md must contain the anchor literal " +
        "'Prompt-interpretation tension check (conditional)' inside the Pattern & " +
        "Consistency Agent's Process section (step 9). This is the consumer of " +
        "the {{PROMPT_INTERPRETATION_TENSION}} template variable substituted by " +
        "flow-pr-review/SKILL.md step 5 — dropping the step would leave the variable " +
        "un-consumed and the metadata-triage-side tension signal silently dead.",
    ).toBe(true);
  });
});

// Branch-only discovery procedure lives in references/discovery-*.md, read on
// demand. An unwired reference is never opened (discovery opened its named
// sibling references in only 11-76 of 149 runs), so every moved block needs a
// gate-site pointer in discovery-instructions.md, and each moved heading must
// live in exactly one file so a pin cannot silently read a stale duplicate.
const DISCOVERY_REFERENCES: { file: string; headings: string[] }[] = [
  { file: "discovery-research.md", headings: [] },
  {
    file: "discovery-ui.md",
    headings: ["### Visual Spec", "### Layout Intent"],
  },
  {
    file: "discovery-instrumentation.md",
    headings: ["### Instrumentation"],
  },
  {
    file: "discovery-runtime-design.md",
    headings: ["### Runtime design"],
  },
  { file: "discovery-revision.md", headings: ["## Revision pass mode"] },
  { file: "discovery-survey-epic.md", headings: ["### Epic context"] },
  {
    file: "discovery-prompt-interpretation.md",
    headings: ["### Prompt interpretation (conditional)"],
  },
];

describe("discovery reference reachability", () => {
  const read = (file: string) =>
    fs.readFileSync(path.join(DISCOVERY_REFERENCES_DIR, file), "utf8");
  const hasHeading = (text: string, heading: string) =>
    text.split("\n").includes(heading);

  it.each(DISCOVERY_REFERENCES.map((r) => r.file))("%s exists", (file) => {
    expect(
      fs.existsSync(path.join(DISCOVERY_REFERENCES_DIR, file)),
      `${file} must exist beside discovery-instructions.md.`,
    ).toBe(true);
  });

  it.each(DISCOVERY_REFERENCES.map((r) => r.file))(
    "discovery-instructions.md names %s",
    (file) => {
      expect(
        discoveryInstructionsContent.includes(file),
        `discovery-instructions.md must name ${file} at its gate site — a ` +
          `reference nothing points at is never opened.`,
      ).toBe(true);
    },
  );

  it.each(
    DISCOVERY_REFERENCES.flatMap((r) =>
      r.headings.map((heading) => [r.file, heading] as const),
    ),
  )(
    "%s holds the heading '%s' in exactly one discovery file",
    (file, heading) => {
      const owners = [
        "discovery-instructions.md",
        ...DISCOVERY_REFERENCES.map((r) => r.file),
      ].filter((f) => hasHeading(read(f), heading));
      expect(
        owners,
        `heading '${heading}' must appear in exactly one of discovery-instructions.md ` +
          `and the discovery-*.md references, and that file is ${file}.`,
      ).toEqual([file]);
    },
  );

  // The spawn prompt names each marker-gated reference "before step 1" so
  // discovery batches the read into its first turn instead of paying a mid-file
  // pointer's sequential round trip. Nothing else would fail if a line is lost.
  const overrideBlock = (marker: string) => {
    const lines = productPlanningTopContent.split("\n");
    const start = lines.findIndex((l) => l.startsWith(marker));
    const end = lines.indexOf("```", start);
    return start === -1 || end === -1 ? "" : lines.slice(start, end).join("\n");
  };

  it.each([
    ["RESEARCH: force-on", "discovery-research.md"],
    ["REVISION: <n>", "discovery-revision.md"],
    ["EPIC: <slug>/<id>", "discovery-survey-epic.md"],
    ["SURVEY: <absolute path>", "discovery-survey-epic.md"],
  ])("the %s spawn block names %s before step 1", (marker, file) => {
    const block = overrideBlock(marker);
    expect(
      block,
      `no fenced '${marker}' block in flow-product-planning/SKILL.md`,
    ).not.toBe("");
    expect(block).toContain(
      `Read {{SKILL_DIR}}/references/${file} before step 1.`,
    );
    expect(
      block,
      `the '${marker}' block must point at ${file}, not a section that moved out of discovery-instructions.md`,
    ).not.toMatch(
      /discovery-instructions\.md ("Revision pass mode"|step 1\.8)/,
    );
  });
});

describe("flow-metrics wiring", () => {
  const read = (...segments: string[]) =>
    fs.readFileSync(path.resolve(HERE, "..", ...segments), "utf8");
  const metricsRoot = ["skills", "universal", "flow-metrics"];

  it("coder-guidance threads the flow-metrics paths behind the non-none Instrumentation gate", () => {
    const src = fs.readFileSync(
      path.resolve(HERE, "lib", "coder-guidance.ts"),
      "utf8",
    );
    expect(src).toContain("flow-metrics");
    expect(
      src,
      "the metrics gate must read the PRD's `## Instrumentation` body",
    ).toMatch(/metrics:\s*present\(instrumentationBody\(/);
  });

  it("pr-description-authoring.md carries the omit-when-none ## Instrumentation section", () => {
    expect(
      read(
        "skills",
        "pipeline",
        "flow-new-feature",
        "references",
        "pr-description-authoring.md",
      ),
    ).toMatch(/^## Instrumentation$/m);
  });

  it("flow-pr-review step 11a carries the **Instrumentation** bullet", () => {
    expect(read("skills", "pipeline", "flow-pr-review", "SKILL.md")).toContain(
      "- **Instrumentation** — omit-when-none",
    );
  });

  it("the performance checklist carries ## Metrics instrumentation and the error.type rule", () => {
    const checklist = read(
      "skills",
      "pipeline",
      "flow-pr-review",
      "references",
      "checklists",
      "performance.md",
    );
    expect(checklist).toMatch(/^## Metrics instrumentation$/m);
    expect(checklist).toContain("error.type");
  });

  it("the pattern-consistency checklist flags a runtime diff under a none Instrumentation section", () => {
    const checklist = read(
      "skills",
      "pipeline",
      "flow-pr-review",
      "references",
      "checklists",
      "pattern-consistency.md",
    );
    expect(checklist).toMatch(/`## Instrumentation` says `none` or is absent/);
  });

  it("the pattern-consistency checklist checks new attribute keys against the ## Attributes registry", () => {
    const checklist = read(
      "skills",
      "pipeline",
      "flow-pr-review",
      "references",
      "checklists",
      "pattern-consistency.md",
    );
    expect(checklist).toContain("## Attributes");
  });

  it("the discovery instrumentation reference asks for an **Attributes:** line", () => {
    const reference = read(
      "skills",
      "pipeline",
      "flow-product-planning",
      "references",
      "discovery-instrumentation.md",
    );
    expect(reference).toMatch(/^- An `\*\*Attributes:\*\*` line/m);
  });

  it.each([
    [
      "skills",
      "pipeline",
      "flow-product-planning",
      "templates",
      "prd-template.md",
    ],
    [
      "skills",
      "pipeline",
      "flow-product-planning",
      "references",
      "example-prd.md",
    ],
    [
      "skills",
      "pipeline",
      "flow-product-planning",
      "references",
      "discovery-instrumentation.md",
    ],
    [
      "skills",
      "pipeline",
      "flow-pr-review",
      "references",
      "checklists",
      "performance.md",
    ],
    ["references", "consumer-repo-contract.md"],
  ])("%s offers no pre-OpenTelemetry label name", (...segments) => {
    expect(read(...segments)).not.toMatch(
      /error_type|`(?:outcome|stage|dependency)`/,
    );
  });

  it("the flow-metrics conventions carry the saturation, bounded-dimension and registry sections", () => {
    const conventions = read(...metricsRoot, "references", "conventions.md");
    for (const heading of [
      "## Saturation and backlog signals",
      "## Bounded-but-large dimensions",
      "## Attribute registry",
    ]) {
      expect(conventions.split("\n")).toContain(heading);
    }
    expect(conventions).toContain("error.type");
    expect(conventions).toContain("operation.outcome");
  });

  it("the flow-metrics backends reference carries the gauge and Google Cloud Monitoring sections", () => {
    const backends = read(...metricsRoot, "references", "backends.md");
    expect(backends).toContain("no native gauge");
    expect(backends).toMatch(/^## Google Cloud Monitoring$/m);
    expect(backends).toContain("samples per month");
  });

  it("the flow-metrics dashboards reference carries saturation alerts and dashboard links and no ticket action", () => {
    const dashboards = read(
      ...metricsRoot,
      "references",
      "dashboards-alerts-slos.md",
    );
    expect(dashboards).toMatch(/^## Saturation alerts$/m);
    expect(dashboards).toMatch(/^## Dashboards and links$/m);
    expect(dashboards).toContain("Routes to");
    expect(dashboards).not.toMatch(/\|\s*ticket\s*\|/);
  });

  it("flow-metrics SKILL.md step 9 names the Attributes and Dashboards sections and the GCP default", () => {
    const skill = read(...metricsRoot, "SKILL.md");
    expect(skill).toContain("`## Attributes`");
    expect(skill).toContain("`## Dashboards`");
    expect(skill).toContain("Google Cloud Monitoring on GCP");
  });

  it("consumer-repo-contract.md documents ## Metrics conventions and .flow/metrics.md", () => {
    const contract = read("references", "consumer-repo-contract.md");
    expect(contract).toMatch(/^## Metrics conventions$/m);
    expect(contract).toContain(".flow/metrics.md");
  });

  it("the flow-metrics SKILL.md links all three references and every linked reference exists", () => {
    const skill = read(...metricsRoot, "SKILL.md");
    const linked = Array.from(
      skill.matchAll(/\]\((references\/[a-z-]+\.md)\)/g),
      (m) => m[1],
    );
    expect(linked.sort()).toEqual([
      "references/backends.md",
      "references/conventions.md",
      "references/dashboards-alerts-slos.md",
    ]);
    for (const ref of linked) {
      expect(
        fs.existsSync(path.resolve(HERE, "..", ...metricsRoot, ref)),
        `${ref} is linked from flow-metrics/SKILL.md but missing on disk`,
      ).toBe(true);
    }
  });
});

describe("New planning-discipline contract anchors", () => {
  // PR #290 introduced three planning disciplines as verbatim prose, documented
  // bidirectionally across flow-new-feature/SKILL.md Step 2 (the Critical Analysis
  // self-critique closer) and product-planning discovery-instructions.md (the
  // "Draft the PRD" / "Plan risks" sub-sections). The parallel disciplines they
  // were modeled on ("Prompt interpretation" / "Coverage breadth") already have
  // anchor blocks above; without an equivalent here, a future edit could silently
  // drop the `## Plan risks` section, rename a phrase, or sever the cross-link
  // with nothing failing in CI. Issue #291 tracks closing this drift-surface gap.
  // `## Plan risks` is backtick-wrapped to pin the documented content-convention
  // code-span (present verbatim in both files) and not also match the `### Plan
  // risks` h3 instruction heading via bare substring — that would let a future
  // edit drop the prose reference while the lint stayed vacuously green.
  it.each(["externally-failable", "`## Plan risks`", "weakest assumption"])(
    "both planning skills carry the discipline phrase '%s'",
    (phrase) => {
      expect(
        newFeatureContent.includes(phrase),
        `flow-new-feature/SKILL.md Step 2 must contain the verbatim planning-discipline ` +
          `phrase '${phrase}'. PR #290 introduced it as prose cross-linked with ` +
          `product-planning discovery-instructions.md; dropping or renaming it here ` +
          `silently breaks the discipline with nothing failing in CI. Rename it in ` +
          `lock-step across both files and update this lint in the same commit ` +
          `(AGENTS.md anchored-phrase rule).`,
      ).toBe(true);
      expect(
        discoveryInstructionsContent.includes(phrase),
        `product-planning discovery-instructions.md must contain the verbatim ` +
          `planning-discipline phrase '${phrase}'. PR #290 introduced it as prose ` +
          `cross-linked with flow-new-feature/SKILL.md Step 2; dropping or renaming it ` +
          `here silently breaks the discipline with nothing failing in CI. Rename ` +
          `it in lock-step across both files and update this lint in the same ` +
          `commit (AGENTS.md anchored-phrase rule).`,
      ).toBe(true);
    },
  );

  it("both planning skills carry the redundancy anchor phrase", () => {
    // Pins the redundancy obligation added to the Critical Analysis table
    // (flow-new-feature/SKILL.md, a `| Redundancy` row) and to the
    // "Necessity & redundancy" category (discovery-instructions.md). Unlike
    // the symmetric it.each above, these anchors are file-specific: the
    // table-row form only makes sense in flow-new-feature/SKILL.md, and the
    // category-label form only makes sense in discovery-instructions.md.
    expect(
      discoveryInstructionsContent.includes("Necessity & redundancy"),
      "product-planning discovery-instructions.md must contain the verbatim " +
        "category label 'Necessity & redundancy' — the redundancy obligation " +
        "(check duplication against an existing capability, route a found " +
        "duplication into '## Recommendation') is single-sourced here. Dropping " +
        "or renaming it here silently breaks the discipline with nothing " +
        "failing in CI. Rename it in lock-step with the cross-link in " +
        "flow-new-feature/SKILL.md and update this lint in the same commit " +
        "(AGENTS.md anchored-phrase rule).",
    ).toBe(true);
    expect(
      newFeatureContent.includes("| Redundancy"),
      "flow-new-feature/SKILL.md Step 2's Critical Analysis assessment table " +
        "must contain a '| Redundancy' row — the per-feature counterpart to " +
        "discovery-instructions.md's 'Necessity & redundancy' category. " +
        "Dropping this row silently breaks the discipline with nothing " +
        "failing in CI. Restore it or update this lint in the same commit " +
        "(AGENTS.md anchored-phrase rule).",
    ).toBe(true);
  });

  it("flow-new-feature/SKILL.md Step 2 and discovery-instructions.md cross-link bidirectionally", () => {
    expect(
      newFeatureContent.includes(
        "skills/pipeline/flow-product-planning/references/discovery-instructions.md",
      ),
      "flow-new-feature/SKILL.md Step 2 must reference " +
        "skills/pipeline/flow-product-planning/references/discovery-instructions.md — the " +
        "self-critique disciplines (externally-failable / weakest assumption) defer to " +
        "the discovery-side source by path. Severing this direction of the cross-link " +
        "orphans the discipline; restore the reference or update this lint in the same " +
        "commit (AGENTS.md anchored-phrase rule).",
    ).toBe(true);
    expect(
      discoveryInstructionsContent.includes("flow-new-feature/SKILL.md"),
      "product-planning discovery-instructions.md must reference flow-new-feature/SKILL.md — " +
        "the `## Plan risks` discipline names flow-new-feature/SKILL.md Step 2 as the " +
        "counterpart self-critique site. Severing this direction of the cross-link " +
        "orphans the discipline; restore the reference or update this lint in the same " +
        "commit (AGENTS.md anchored-phrase rule).",
    ).toBe(true);
  });

  it("discovery-playbook.md names the framing-lens subsection", () => {
    // The "Framing lenses (bounded internal heuristics)" subsection encodes the
    // six named framing methodologies (Five Whys, JTBD, first-principles,
    // inversion, pre-mortem, second-order effects) as bounded internal heuristics
    // that extend PR #376's Ladder Up. discovery-instructions.md §3/§4, the
    // flow-pipeline step-1 goal-framing sub-step, and the AGENTS.md ultimate-goal
    // rule all point at it; a silent deletion would orphan those references with
    // nothing failing in CI. One content anchor on the subsection heading (not a
    // per-lens regex battery, per the plan's chosen lint granularity); restore the
    // subsection or update this lint in the same commit (AGENTS.md anchored-phrase
    // rule).
    expect(
      discoveryPlaybookContent.includes(
        "## Framing lenses (bounded internal heuristics)",
      ),
      "discovery-playbook.md must contain the '## Framing lenses (bounded internal " +
        "heuristics)' subsection — the home for the six named framing methodologies " +
        "referenced by discovery-instructions.md, flow-pipeline/SKILL.md step 1, and " +
        "the AGENTS.md ultimate-goal rule. Dropping or renaming the heading silently " +
        "orphans those pointers; restore it or update this lint in the same commit.",
    ).toBe(true);
    const framingLensNames = [
      "**Five Whys**",
      "**Jobs-to-be-Done (JTBD)**",
      "**First-principles**",
      "**Inversion**",
      "**Pre-mortem**",
      "**Second-order effects**",
    ];
    expect(
      framingLensNames.every((name) => discoveryPlaybookContent.includes(name)),
      "discovery-playbook.md must name all six bolded framing lenses — the heading " +
        "anchor alone lets a partial within-section deletion (e.g. dropping 3 of 6 " +
        "lens bullets while keeping the heading) pass CI, yet the cross-doc pointers " +
        "in discovery-instructions.md, flow-pipeline/SKILL.md, and the AGENTS.md " +
        "ultimate-goal rule reference individual lenses by name. One combined " +
        "assertion (not a per-lens regex battery, per the plan's chosen single-anchor " +
        "granularity); restore the lens or update this lint in the same commit.",
    ).toBe(true);
  });
});

describe("Surgical task-contract anchors (discovery-instructions.md ↔ prd-template.md ↔ example-prd.md)", () => {
  // The per-task Contract block (Files / Interfaces / Call-site edits +
  // runnable Acceptance criteria) is what lets a cheaper implementer execute
  // to the planner's interface decisions instead of re-deriving them.
  // discovery-instructions.md step 6 is the single source of truth; the
  // prd-template sketch and example-prd.md's worked example both mirror the
  // field names. example-prd.md is the file discovery runs imitate, so a
  // one-sided rename there is arguably a stronger silent-drift risk than in
  // the template. A rename in any one file but not the others silently
  // breaks the downstream consumers (/flow-new-feature Step 2's contract read,
  // /flow-coder's contract pre-check) that grep these labels.
  const CONTRACT_FIELDS = [
    "- **Contract:**",
    "**Files:**",
    "**Interfaces:**",
    "**Call-site edits:**",
    "- **Acceptance criteria:**",
  ];
  const CONTRACT_FIELD_SITES: Array<[string, string]> = [
    ["discovery-instructions.md", discoveryInstructionsContent],
    ["prd-template.md", prdTemplateContent],
    ["example-prd.md", examplePrdContent],
  ];

  it.each(CONTRACT_FIELDS)(
    "discovery-instructions.md, prd-template.md, and example-prd.md all carry the Contract-block field '%s'",
    (field) => {
      for (const [label, docContent] of CONTRACT_FIELD_SITES) {
        expect(
          docContent.includes(field),
          `${label} must carry the Contract-block field '${field}' verbatim — ` +
            `discovery-instructions.md step 6 is the single source of truth for the ` +
            `surgical task format; prd-template.md and example-prd.md mirror it. ` +
            `Rename in lock-step across all three plus this lint in the same commit.`,
        ).toBe(true);
      }
    },
  );

  it("discovery-instructions.md carries the strong-prior guardrail, change-type table, and dependency-table mandate", () => {
    expect(
      /strong prior/i.test(discoveryInstructionsContent),
      "discovery-instructions.md step 6 must state the 'strong prior, not a straitjacket' " +
        "guardrail — the deviation-handling contract the scout and coder both anchor on.",
    ).toBe(true);
    expect(
      discoveryInstructionsContent.includes("| Change type"),
      "discovery-instructions.md step 6 must carry the per-change-type surgical-form " +
        "table header row (`| Change type`) — not just the prose word 'change-type', " +
        "which survives the table itself being deleted — so non-code tasks get an " +
        "equally exact Contract slot.",
    ).toBe(true);
    expect(
      discoveryInstructionsContent.includes("| Task | Depends on |"),
      "discovery-instructions.md step 6 must mandate the `| Task | Depends on |` " +
        "dependency table whenever ≥2 tasks have dependencies.",
    ).toBe(true);
  });

  it("prd-template.md points at discovery-instructions.md for the change-type table instead of inlining it", () => {
    expect(
      prdTemplateContent.includes("references/discovery-instructions.md"),
      "prd-template.md must reference discovery-instructions.md as the single source " +
        "of truth for the change-type surgical-form table — inlining the table in the " +
        "template is the duplication-drift failure mode the thin-sketch discipline exists " +
        "to prevent.",
    ).toBe(true);
  });
});

describe("Plan-artifact section anchors (discovery-instructions.md ↔ prd-template.md ↔ example-prd.md)", () => {
  // The Goal line / Behavioral contrast / Lost affirmation / Alternatives
  // considered contract is the at-a-glance + delta-grounding surface this PR
  // adds to plan.md. discovery-instructions.md is the SSOT; prd-template.md
  // and example-prd.md mirror it. A one-sided drop silently reverts the
  // artifact to its pre-PR shape with nothing failing in CI.
  const MIRRORED_PHRASES = [
    "**Goal:**",
    "## Behavioral contrast",
    "**Lost:**",
    "## Alternatives considered",
    "## Cut list",
    "## Request vetting",
    "## Existing-code assessment",
    "## Instrumentation",
  ];
  const MIRROR_SITES: Array<[string, string]> = [
    ["discovery-instructions.md", discoveryInstructionsContent],
    ["prd-template.md", prdTemplateContent],
    ["example-prd.md", examplePrdContent],
  ];

  it.each(MIRRORED_PHRASES)(
    "discovery-instructions.md, prd-template.md, and example-prd.md all carry the plan-artifact anchor '%s'",
    (phrase) => {
      for (const [label, docContent] of MIRROR_SITES) {
        expect(
          docContent.includes(phrase),
          `${label} must carry the plan-artifact anchor '${phrase}' verbatim — ` +
            `discovery-instructions.md is the single source of truth; prd-template.md ` +
            `and example-prd.md mirror it. Rename in lock-step across all three plus ` +
            `this lint in the same commit.`,
        ).toBe(true);
      }
    },
  );

  it("discovery-survey-epic.md carries the '## Epic context' anchor", () => {
    expect(
      discoverySurveyEpicContent.includes("## Epic context"),
      "discovery-survey-epic.md must carry the '## Epic context' section contract — " +
        "the omit-when-empty section populated by the step 1.7 epic-membership detection.",
    ).toBe(true);
  });

  // Not mirrored into prd-template.md/example-prd.md (it's an authoring
  // instruction for the reviewer battery, not a plan-artifact section
  // anchor), so it belongs here rather than in MIRRORED_PHRASES above. Was a
  // one-shot PR-body Test Steps grep; moved here per Durable-test precedence.
  it("discovery-instructions.md's cross-model review contract requires interruptions-per-run", () => {
    expect(
      discoveryInstructionsContent.includes("interruptions-per-run"),
      "discovery-instructions.md must require every user-flow walkthrough to state " +
        "interruptions-per-run as a number — the adversarial battery's lens 3 contract " +
        "in bin/lib/plan-review-prompt.ts.",
    ).toBe(true);
  });

  it("epic-discovery-instructions.md carries the pointer-sentence authoring rule", () => {
    expect(
      epicDiscoveryInstructionsContent.includes("Part of epic"),
      "epic-discovery-instructions.md must carry the 'Part of epic' pointer-sentence " +
        "authoring rule — every feature description must end with a pointer to its " +
        "epic's design.md so discovery can detect membership without the EPIC: marker.",
    ).toBe(true);
  });

  it("prd-template.md no longer carries the superseded '## User-Facing Changes' heading", () => {
    expect(
      /^## User-Facing Changes/m.test(prdTemplateContent),
      "prd-template.md must NOT carry '## User-Facing Changes' — it is subsumed by " +
        "'### User flow' under the new '## Behavioral contrast' section. A reappearance " +
        "here is template/instructions drift reverting to the pre-PR shape.",
    ).toBe(false);
  });

  it.each(["Premise check", "source-traceable", "structured markdown"])(
    "discovery-instructions.md carries the revision-2 audit anchor '%s'",
    (phrase) => {
      expect(
        discoveryInstructionsContent
          .toLowerCase()
          .includes(phrase.toLowerCase()),
        `discovery-instructions.md must carry the audit anchor '${phrase}' — the ` +
          `premise-check discipline, the re-contracted Technical Constraints, and the ` +
          `structured-markdown authoring-style paragraph are all load-bearing contract ` +
          `additions; a drop here silently reverts the audit with nothing failing in CI.`,
      ).toBe(true);
    },
  );
});

describe("Problem Statement plain-language lead (discovery-instructions.md ↔ prd-template.md)", () => {
  it("discovery-instructions.md and prd-template.md require the plain-language lead", () => {
    for (const [label, content] of [
      ["discovery-instructions.md", discoveryInstructionsContent],
      ["prd-template.md", prdTemplateContent],
    ] as const) {
      expect(
        flat(content).includes(flat("plain-language lead")),
        `${label} must require the Problem Statement's plain-language lead — ` +
          "dropping it returns plans to an anchor-dense opening a cold reader " +
          "cannot follow.",
      ).toBe(true);
    }
  });

  it("discovery-instructions.md carves the lead out of the prefer-tables rule", () => {
    expect(
      flat(discoveryInstructionsContent).includes(
        flat("except the Problem Statement's plain-language lead"),
      ),
      "the Authoring style paragraph must carve the plain-language lead out " +
        "of 'prefer tables and lists', or the two instructions contradict.",
    ).toBe(true);
  });

  it("discovery-instructions.md no longer tells discovery to open with the premise check", () => {
    expect(
      flat(discoveryInstructionsContent).includes(
        flat("open with a `**Premise check:**` line"),
      ),
      "the Problem Statement bullet must follow the lead with the premise " +
        "check, not open with it.",
    ).toBe(false);
  });
});

describe("Machine-readable closed-path anchors (excluded-paths.json injection)", () => {
  it("discovery-instructions.md documents the excluded-paths.json sibling mirror", () => {
    expect(
      discoveryInstructionsContent.includes("excluded-paths.json"),
      "discovery-instructions.md must document the sibling .flow-tmp/excluded-paths.json " +
        "mirror of '## Alternatives considered' — the machine-readable transport the " +
        "scout/coder spawn templates inject programmatically.",
    ).toBe(true);
  });

  it.each([
    ["flow-new-feature/SKILL.md", () => newFeatureContent],
    ["flow-coder/SKILL.md", () => coderContent],
  ] as const)(
    "%s carries the EXCLUDED_PATHS spawn-template anchor",
    (label, getContent) => {
      expect(
        getContent().includes("EXCLUDED_PATHS"),
        `${label} must carry the EXCLUDED_PATHS placeholder — the omit-when-absent ` +
          `spawn-template block that injects closed paths into the scout/coder prompts.`,
      ).toBe(true);
    },
  );
});

describe("Optional edit-set field symmetry (flow-coder/SKILL.md ↔ flow-coder-instructions/SKILL.md ↔ flow-new-feature/SKILL.md)", () => {
  // The optional `contract` / `acceptance` edit-set fields extend the required
  // {file, intent, expected_outcome} triple. Three docs carry the field names:
  // flow-coder/SKILL.md (the wrapper contract), flow-coder-instructions/SKILL.md (the subagent
  // procedure), and flow-new-feature/SKILL.md Step 5 (the composing caller). A
  // one-sided rename silently severs the plan-contract channel — the caller
  // composes a field the subagent no longer honors, or vice versa. Mirrors the
  // five-key artifact symmetry lint above.
  const OPTIONAL_FIELDS = ["`contract`", "`acceptance`"];
  const SITES: Array<[string, string]> = [
    ["flow-coder/SKILL.md", coderContent],
    ["flow-coder-instructions/SKILL.md", coderInstructionsContent],
    ["flow-new-feature/SKILL.md", newFeatureContent],
  ];

  it.each(OPTIONAL_FIELDS)(
    "all three edit-set docs name the optional edit-set field %s",
    (field) => {
      for (const [label, docContent] of SITES) {
        expect(
          docContent.includes(field),
          `${label} must name the optional edit-set field ${field}. The field is ` +
            `documented in lock-step across flow-coder/SKILL.md, flow-coder-instructions/SKILL.md, and ` +
            `flow-new-feature/SKILL.md Step 5; a one-sided drop silently severs the ` +
            `plan-contract channel between the composing caller and the edit-applier.`,
        ).toBe(true);
      }
    },
  );

  it("flow-coder-instructions/SKILL.md states the strong-prior mechanical pre-check", () => {
    expect(
      /strong prior/i.test(coderInstructionsContent),
      "flow-coder-instructions/SKILL.md must state that the `contract` field is a strong prior, " +
        "not a straitjacket — the deviation-handling half of the contract channel.",
    ).toBe(true);
    expect(
      coderInstructionsContent.includes("MECHANICAL PRE-CHECK"),
      "flow-coder-instructions/SKILL.md must state the contract check as a MECHANICAL PRE-CHECK " +
        "(files/symbols/signatures vs actual code), not a judgment call — the wording " +
        "that keeps cheaper coder models from fixating on stale literal signatures.",
    ).toBe(true);
  });
});

describe("Scout plan-verification anchors (PLAN wiring + PLAN-DEVIATION channel)", () => {
  // The plan reaches the implementer through three prose hops: /flow-pipeline
  // Step 5 appends the PLAN: line, /flow-new-feature Step 1b forwards it into the
  // scout spawn as {{PLAN_PATH}}, and flow-scout-instructions/SKILL.md's
  // verify-not-rederive mode reports contradictions as PLAN-DEVIATION: bullets
  // inside the UNCHANGED six-section artifact. Any hop silently dropped means
  // plans are authored surgically but never consumed.
  it("flow-scout-instructions/SKILL.md carries the PLAN-DEVIATION: prefix", () => {
    expect(
      scoutInstructionsContent.includes("PLAN-DEVIATION:"),
      "flow-scout-instructions/SKILL.md must instruct the scout to record contract " +
        "contradictions as 'PLAN-DEVIATION:'-prefixed bullets in ## open_questions — " +
        "the drift-visibility channel /flow-new-feature Step 2 reconciles.",
    ).toBe(true);
  });

  it("flow-new-feature/SKILL.md and flow-scout-instructions/SKILL.md agree on the `absent` PLAN_PATH sentinel", () => {
    for (const [label, docContent] of [
      ["flow-new-feature/SKILL.md", newFeatureContent],
      ["flow-scout-instructions/SKILL.md", scoutInstructionsContent],
    ] as Array<[string, string]>) {
      expect(
        /the literal string\s+`absent`/.test(docContent),
        `${label} must define the PLAN_PATH no-plan sentinel as 'the literal string ` +
          "`absent`' verbatim — a one-sided rename (e.g. to `none`) leaves the scout " +
          "treating the new literal as a real path, silently breaking or misfiring " +
          "verify-not-rederive mode. Rename in lock-step across both docs and this lint.",
      ).toBe(true);
    }
  });

  it("discovery-instructions.md's plan.md persist format pins the `# Task breakdown` heading byte-exactly", () => {
    expect(
      discoveryInstructionsContent.includes("# Task breakdown"),
      "discovery-instructions.md step 8's plan.md persist skeleton must emit the " +
        "literal heading `# Task breakdown` — this is the PRODUCER side every " +
        "downstream consumer (/flow-new-feature Step 1b, flow-scout-instructions/SKILL.md, " +
        "flow-pipeline/SKILL.md, flow-coder/SKILL.md) gates on. Consumers match this " +
        "heading tolerantly (any level, case-insensitive), but the producer must " +
        "still emit this exact string so the tolerant match has something to find.",
    ).toBe(true);
    for (const [label, docContent] of [
      ["flow-new-feature/SKILL.md", newFeatureContent],
      ["flow-scout-instructions/SKILL.md", scoutInstructionsContent],
      ["flow-pipeline/SKILL.md", content],
      ["flow-coder/SKILL.md", coderContent],
    ] as Array<[string, string]>) {
      expect(
        /task\s+breakdown/i.test(docContent),
        `${label} must reference the plan's Task breakdown section — the tolerant ` +
          "(case-insensitive, any heading level) match consistent with the gating " +
          "wording in flow-new-feature/SKILL.md Step 1b and flow-scout-instructions/SKILL.md.",
      ).toBe(true);
    }
  });

  it("flow-scout-instructions/SKILL.md six-section artifact list is unchanged (no seventh section)", () => {
    const SECTIONS = [
      "## affected_modules",
      "## relevant_tests",
      "## public_api_surface",
      "## open_questions",
      "## recommended_strategy",
      "## anti_patterns",
    ];
    for (const section of SECTIONS) {
      expect(
        scoutInstructionsContent.includes(section),
        `flow-scout-instructions/SKILL.md must keep the artifact section '${section}' — the ` +
          `consumer reads the six sections positionally, and the plan-verification ` +
          `mode explicitly reuses ## open_questions rather than adding a section.`,
      ).toBe(true);
    }
    expect(
      scoutInstructionsContent.includes("## plan_deviations"),
      "flow-scout-instructions/SKILL.md must NOT add a seventh '## plan_deviations' section — " +
        "PLAN-DEVIATION: bullets live inside the existing ## open_questions so the " +
        "positionally-read six-section contract stays intact.",
    ).toBe(false);
  });

  it("flow-scout-instructions/SKILL.md carries the existing-code assessment verdicts and the EXISTING-CODE: mirror", () => {
    expect(scoutInstructionsContent).toContain(
      "assessment: keep|simplify|rewrite",
    );
    expect(scoutInstructionsContent).toContain("EXISTING-CODE:");
  });

  it("flow-new-feature/SKILL.md Step 2 carries the assessment: verdict into the Debt risk row", () => {
    const debtRow = newFeatureContent
      .split("\n")
      .find((l) => l.includes("| Debt risk"));
    expect(debtRow).toBeDefined();
    expect(debtRow).toContain("assessment:");
  });

  it("flow-new-feature/SKILL.md passes {{PLAN_PATH}} into the scout spawn and reconciles PLAN-DEVIATION findings", () => {
    expect(
      newFeatureContent.includes("{{PLAN_PATH}}"),
      "flow-new-feature/SKILL.md's scout spawn template must carry the {{PLAN_PATH}} " +
        "placeholder — without it the plan path never reaches the scout and " +
        "verify-not-rederive mode is dead prose.",
    ).toBe(true);
    expect(
      newFeatureContent.includes("PLAN-DEVIATION"),
      "flow-new-feature/SKILL.md Step 2 must reconcile the scout's PLAN-DEVIATION: " +
        "findings as contract adjustments — dropping the reconciliation leaves " +
        "deviations unread and stale contracts flowing into the Step 5 edit-set.",
    ).toBe(true);
  });

  it("flow-pipeline/SKILL.md Step 5 carries the PLAN: line on the first-entry invocation", () => {
    expect(
      content.includes("PLAN: $WORKTREE/.flow-tmp/plan.md"),
      "flow-pipeline/SKILL.md Step 5 must append 'PLAN: $WORKTREE/.flow-tmp/plan.md' " +
        "to the first-entry /flow-new-feature invocation — the wiring hop that hands the " +
        "approved plan's task contracts to the implementer.",
    ).toBe(true);
  });
});

describe("Epic planning-discipline parity anchors (epic-discovery-instructions.md ↔ feature discovery)", () => {
  // This PR ports the feature-grain critique/framing layer one altitude up into
  // the epic-grain discovery contract: an always-present `## Recommendation`
  // verdict + `## Plan risks` decomposition pre-mortem, an omit-when-empty
  // `## Decision analysis`, the `Reject — do nothing` first-class verdict, the
  // discovery-playbook.md framing-lens load, and a cross-link back to the
  // feature `discovery-instructions.md`. Without an anchor here a future edit
  // could silently drop any of them — reverting to the pre-port "six-section"
  // shape — with nothing failing in CI. Rename any pinned phrase in lock-step
  // with this lint in the same commit (AGENTS.md anchored-phrase rule).
  it.each([
    "## Recommendation",
    "## Plan risks",
    "## Decision analysis",
    "## Request vetting",
    "Reject — do nothing",
    "discovery-playbook.md",
    "**Goal:**",
    "before → after behavioral contrast",
    "**Lost:**",
    "Necessity & redundancy",
  ])(
    "epic-discovery-instructions.md carries the ported critique/framing anchor '%s'",
    (phrase) => {
      expect(
        epicDiscoveryInstructionsContent.includes(phrase),
        `skills/pipeline/flow-product-planning/references/epic-discovery-instructions.md ` +
          `must contain the verbatim critique/framing anchor '${phrase}'. This PR ports ` +
          `the feature-grain critique layer to epic grain; dropping or renaming it here ` +
          `silently breaks the epic↔feature planning-discipline parity with nothing ` +
          `failing in CI. Restore it or update this anchor in the same commit ` +
          `(AGENTS.md anchored-phrase rule).`,
      ).toBe(true);
    },
  );

  it.each([
    "shared generated artifact",
    "ledger entry",
    "runner-driven",
    "sharedArtifacts",
  ])(
    "epic-discovery-instructions.md carries the shared-artifact dependency-class anchor '%s'",
    (phrase) => {
      expect(
        epicDiscoveryInstructionsContent.includes(phrase),
        `skills/pipeline/flow-product-planning/references/epic-discovery-instructions.md ` +
          `must contain the verbatim shared-artifact anchor '${phrase}'. Dropping it ` +
          `silently drops the shared-generated-artifact dependency class or the ` +
          `followups-ledger/runner-driven rule; restore it or update this anchor in ` +
          `the same commit (AGENTS.md anchored-phrase rule).`,
      ).toBe(true);
    },
  );

  it("epic-discovery-instructions.md cross-links the feature discovery-instructions.md", () => {
    expect(
      /(?<!epic-)discovery-instructions\.md/.test(
        epicDiscoveryInstructionsContent,
      ),
      "epic-discovery-instructions.md must reference discovery-instructions.md — the " +
        "epic `## Plan risks` / `## Recommendation` critique sections byte-mirror the " +
        "feature file's counterparts and cross-link to it as the port source. Severing " +
        "the cross-link orphans the ported discipline; restore the reference or update " +
        "this lint in the same commit (AGENTS.md anchored-phrase rule).",
    ).toBe(true);
  });

  it("flow-epic-create/SKILL.md Step 4 invokes flow-plan-lint --design-md-file by bare PATH name", () => {
    const epicCreateSkillMdPath = path.resolve(
      HERE,
      "..",
      "skills",
      "pipeline",
      "flow-epic-create",
      "SKILL.md",
    );
    const c = fs.readFileSync(epicCreateSkillMdPath, "utf8");
    expect(
      c.includes("flow-plan-lint --design-md-file"),
      "skills/pipeline/flow-epic-create/SKILL.md Step 4 must invoke " +
        "'flow-plan-lint --design-md-file' by bare PATH name (never a bin/lib " +
        "import) as a third validator alongside flow-epic-manifest-schema and " +
        "flow-epic-dag, running the epic-grain '## Request vetting' check " +
        "against design.md.",
    ).toBe(true);
  });
});

describe("pr-review result-artifact contract lint", () => {
  it("pr-review SKILL.md frontmatter does not include `context: fork`", () => {
    expect(
      prReviewContent.includes("context: fork"),
      "pr-review SKILL.md frontmatter must NOT include 'context: fork'. " +
        "The directive was removed so the skill runs in the supervisor's " +
        "in-process Skill load, which is the prerequisite for both the " +
        "Multi-Agent Review and Fix-Applier Subagent Task-tool exemptions " +
        "to reach the supervisor's session.",
    ).toBe(false);
  });

  it.each([
    ".flow-tmp/pr-review-result.json",
    '"clean"',
    '"partial"',
    '"escalated"',
  ])(
    "pr-review SKILL.md documents the result-artifact literal '%s'",
    (literal) => {
      expect(
        prReviewContent.includes(literal),
        `pr-review SKILL.md must include the literal '${literal}' so the ` +
          `result-artifact contract is grep-discoverable. The /flow-pipeline ` +
          `step 8 reader branches on these exact strings; drift here means ` +
          `the supervisor's parser falls through to the escalation path.`,
      ).toBe(true);
    },
  );

  it.each(['"clean"', '"partial"', '"escalated"', "--resume-from"])(
    "flow-pipeline SKILL.md Step 8 documents the result-artifact literal '%s'",
    (literal) => {
      expect(
        content.includes(literal),
        `flow-pipeline SKILL.md Step 8 must include the literal '${literal}' ` +
          `so the supervisor's branch-on-status logic stays anchored on the ` +
          `same string the /flow-pr-review wrapper writes. A drift means the ` +
          `partial-retry path silently falls through to the escalation arm.`,
      ).toBe(true);
    },
  );

  const PR_REVIEW_REQUIRED_KEYS = [
    "status",
    "completed_steps",
    "missed_steps",
    "escalation_tag",
    "summary",
  ];

  it.each(PR_REVIEW_REQUIRED_KEYS)(
    "flow-pr-review/SKILL.md declares the '%s' top-level key for the result artifact",
    (key) => {
      expect(
        prReviewContent.includes(`\`${key}\``),
        `flow-pr-review/SKILL.md must reference '\`${key}\`' as one of the ` +
          `result-artifact's typed fields. Missing the key here means a ` +
          `field rename in bin/lib/pr-review-result-schema.ts could silently ` +
          `drift away from the prose contract — the supervisor reading the ` +
          `renamed field from a JSON that still uses the old key would ` +
          `silently fall through to the wrong branch. Mirrors the parallel ` +
          `Fix-Applier and Edit-Applier schema-drift lints above.`,
      ).toBe(true);
    },
  );
});

describe("Task-tool ToolSearch-load preamble at all top-level spawn sites (ten sites, eight exemptions — ui-driver has two callers, product-planning-critic shares the discovery exemption)", () => {
  const SITES: ReadonlyArray<{ file: string; exemption_name: string }> = [
    {
      file: "skills/pipeline/flow-pr-review/SKILL.md",
      exemption_name: "pr-review-multi-agent-review",
    },
    {
      file: "skills/pipeline/flow-pr-review/SKILL.md",
      exemption_name: "pr-review-fix-applier",
    },
    {
      file: "skills/pipeline/flow-pr-review/SKILL.md",
      exemption_name: "pr-review-consolidator-validator",
    },
    {
      file: "skills/pipeline/flow-product-planning/SKILL.md",
      exemption_name: "product-planning-discovery",
    },
    {
      file: "skills/pipeline/flow-new-feature/SKILL.md",
      exemption_name: "new-feature-scout",
    },
    {
      file: "skills/pipeline/flow-coder/SKILL.md",
      exemption_name: "coder-edit-applier",
    },
    {
      file: "skills/pipeline/flow-pipeline/SKILL.md",
      exemption_name: "flow-pipeline-merge-resolver",
    },
    {
      file: "skills/pipeline/flow-pipeline/SKILL.md",
      exemption_name: "product-planning-critic",
    },
    {
      file: "skills/pipeline/flow-verify/SKILL.md",
      exemption_name: "ui-driver",
    },
    {
      // Second caller of the same eighth (ui-driver) exemption: /flow-pr-review
      // Step 8c.iii's browser-item runnable bucket spawns the UI-Driver
      // Subagent directly (mirrors /flow-coder's own multi-caller shape —
      // one exemption, more than one spawn site — so the exemption count
      // stays eight even though the site count is now ten).
      file: "skills/pipeline/flow-pr-review/SKILL.md",
      exemption_name: "ui-driver",
    },
  ];

  it.each(SITES)(
    "$file carries the 'Load the Task tool before spawning' preamble and escalation tag for $exemption_name",
    ({ file, exemption_name }) => {
      const absPath = path.resolve(HERE, "..", ...file.split("/"));
      const fileContent = readSkillText(absPath);
      expect(
        fileContent.includes("Load the Task tool before spawning"),
        `${file} must include the literal 'Load the Task tool before spawning' anchor at ` +
          `the spawn site for '${exemption_name}'. PR #124 was the inaugural silent-fallback ` +
          `regression: in Claude Code sessions where Task is a deferred capability, an ` +
          `unguarded Task call silently falls through to in-line execution and breaks the ` +
          `context-isolation contract each Task-tool exemption is justified by. Each spawn ` +
          `site must instruct the supervisor to load Task via ToolSearch first.`,
      ).toBe(true);
      const escalationTag = `task-tool-unavailable: ${exemption_name}`;
      expect(
        fileContent.includes(escalationTag),
        `${file} must include the literal '${escalationTag}' escalation tag at the spawn ` +
          `site for '${exemption_name}'. On missing Task schema, the supervisor escalates ` +
          `'NEEDS HUMAN: ${escalationTag}' rather than falling back to in-line execution. ` +
          `PR #124 is the regression precedent; bin/skill-md-lint.test.ts pins the contract.`,
      ).toBe(true);
    },
  );

  // Sites refactored to include-by-reference: the alias-tolerance literals
  // live in skills/pipeline/flow-pr-review/references/task-tool-exemption-preamble.md
  // rather than at the spawn site. For these sites, fall back to the reference
  // file when the literals are not present in SKILL.md directly. The other
  // three sites continue to carry the literals at the spawn site as before.
  const REFACTORED_SITES = new Set([
    "pr-review-multi-agent-review",
    "pr-review-fix-applier",
    "pr-review-consolidator-validator",
    "flow-pipeline-merge-resolver",
    "flow-pipeline-verify-loop",
    "product-planning-critic",
    // The flow-verify/SKILL.md ui-driver row still carries the literal
    // paragraph in-file (hasTaskInSkill/hasAgentInSkill already true there
    // independent of this flag); the flow-pr-review/SKILL.md 8c.iii ui-driver
    // row is the one that needs the preamble fallback.
    "ui-driver",
  ]);
  const PREAMBLE_REF_PATH = path.resolve(
    HERE,
    "..",
    "skills",
    "pipeline",
    "flow-pr-review",
    "references",
    "task-tool-exemption-preamble.md",
  );

  it.each(SITES)(
    "$file names both Task and Agent aliases at the spawn site for $exemption_name",
    ({ file, exemption_name }) => {
      const absPath = path.resolve(HERE, "..", ...file.split("/"));
      const fileContent = readSkillText(absPath);
      const hasTaskInSkill = fileContent.includes('"name": "Task"');
      const hasAgentInSkill = fileContent.includes('"name": "Agent"');

      const isRefactored = REFACTORED_SITES.has(exemption_name);
      const refContent = isRefactored
        ? fs.readFileSync(PREAMBLE_REF_PATH, "utf8")
        : "";
      const hasTask =
        hasTaskInSkill ||
        (isRefactored && refContent.includes('"name": "Task"'));
      const hasAgent =
        hasAgentInSkill ||
        (isRefactored && refContent.includes('"name": "Agent"'));

      expect(
        hasTask,
        `${file} (or its include-by-reference preamble at ` +
          `skills/pipeline/flow-pr-review/references/task-tool-exemption-preamble.md ` +
          `for refactored sites) must include the literal '"name": "Task"' ` +
          `alias-tolerance literal at the spawn site for '${exemption_name}'. ` +
          `The preamble's literal-string check must succeed via at least the Task ` +
          `clause; econ-data PR #218 is the real-world repro — in sessions where ` +
          `the harness surfaces the same one-shot subagent-spawn primitive under ` +
          `the 'Agent' name with identical subagent_type/prompt/description schema, ` +
          `a preamble that only names 'Task' regresses to the false-negative ` +
          `escalation that surfaced in PR #218. Both literals must appear so the ` +
          `preamble matches whichever alias the harness exposes.`,
      ).toBe(true);
      expect(
        hasAgent,
        `${file} (or its include-by-reference preamble at ` +
          `skills/pipeline/flow-pr-review/references/task-tool-exemption-preamble.md ` +
          `for refactored sites) must include the literal '"name": "Agent"' ` +
          `alias-tolerance literal at the spawn site for '${exemption_name}'. ` +
          `The preamble's literal-string check must also succeed via the Agent ` +
          `clause; econ-data PR #218 is the real-world repro — in sessions where ` +
          `the harness surfaces the one-shot subagent-spawn primitive under the ` +
          `'Agent' alias (identical subagent_type/prompt/description schema), a ` +
          `preamble that only names 'Task' regresses to a false-negative escalation. ` +
          `Both literals must appear so the preamble matches whichever alias the ` +
          `harness exposes.`,
      ).toBe(true);
    },
  );
});

describe("Agent spawn sites resolve plugin-qualified subagent_type on the plugin-root branch", () => {
  // Measured ground truth (live Claude Code session, `--plugin-dir
  // ~/.flow/claude-home/.claude/skills/flow-module-core`): passing the
  // BARE string "flow-scout" as Task-tool subagent_type FAILS with
  // `Agent type 'flow-scout' not found. Available agents: ...,
  // flow-module-core:flow-scout, ...`. Plugin-hosted agents are therefore
  // addressable ONLY by the plugin-qualified `<pluginRootName>:<agent>`
  // name. Every agent-resolution block that guards on the plugin-root
  // definition path (`~/.flow/claude-home/.claude/skills/flow-module-core/agents/<agent>.md`)
  // must resolve the subagent type it assigns on that branch to a
  // `flow-module-core:`-qualified value — never the bare agent name. This
  // test pins that invariant so a future refactor cannot silently revert
  // it back to the pre-fix, hard-spawn-failure shape.
  const SITES: ReadonlyArray<{ file: string; agent: string }> = [
    {
      file: "skills/pipeline/flow-pipeline/SKILL.md",
      agent: "flow-merge-resolver",
    },
    { file: "skills/pipeline/flow-new-feature/SKILL.md", agent: "flow-scout" },
    {
      file: "skills/pipeline/flow-product-planning/SKILL.md",
      agent: "flow-discovery",
    },
    {
      file: "skills/pipeline/flow-pr-review/SKILL.md",
      agent: "flow-fix-applier",
    },
    {
      file: "skills/pipeline/flow-pr-review/SKILL.md",
      agent: "flow-consolidator",
    },
    { file: "skills/pipeline/flow-coder/SKILL.md", agent: "flow-edit-applier" },
    {
      file: "skills/universal/flow-backlog-triage/references/verification-fanout.md",
      agent: "flow-backlog-verifier",
    },
    {
      file: "skills/pipeline/flow-pr-review/references/intent-mismatch-resolution.md",
      agent: "flow-review-intent-guess",
    },
  ];

  it.each(SITES)(
    "$file resolves $agent to flow-module-core:$agent on the plugin-root branch, never the bare name",
    ({ file, agent }) => {
      const absPath = path.resolve(HERE, "..", ...file.split("/"));
      const fileContent = readSkillText(absPath);
      const qualified = `flow-module-core:${agent}`;
      expect(
        fileContent.includes(qualified),
        `${file} must resolve ${agent}'s subagent_type to the plugin-qualified ` +
          `'${qualified}' when ~/.flow/claude-home/.claude/skills/flow-module-core/agents/${agent}.md ` +
          `exists — a bare '${agent}' subagent_type fails Task-tool resolution outright ` +
          `(measured: "Agent type 'flow-scout' not found. Available agents: ...").`,
      ).toBe(true);
    },
  );

  it("the per-lens review agent resolution qualifies the computed $LENS_AGENT with flow-module-core:", () => {
    const absPath = path.resolve(
      HERE,
      "..",
      "skills",
      "pipeline",
      "flow-pr-review",
      "SKILL.md",
    );
    const fileContent = fs.readFileSync(absPath, "utf8");
    expect(
      fileContent.includes('LENS_AGENT="flow-module-core:flow-review-$LENS"'),
      "flow-pr-review/SKILL.md's per-lens resolution loop must qualify the computed " +
        "LENS_AGENT with flow-module-core: on the plugin-root branch, not just a " +
        "hardcoded literal per lens — a bare 'flow-review-<lens>' subagent_type fails " +
        "Task-tool resolution outright.",
    ).toBe(true);
  });
});

describe("pr-review include-by-reference structure", () => {
  const PR_REVIEW_REFS_DIR = path.resolve(
    HERE,
    "..",
    "skills",
    "pipeline",
    "flow-pr-review",
    "references",
  );
  const PREAMBLE_REF_PATH = path.resolve(
    PR_REVIEW_REFS_DIR,
    "task-tool-exemption-preamble.md",
  );
  const ESCALATION_RECIPES_PATH = path.resolve(
    PR_REVIEW_REFS_DIR,
    "escalation-recipes.md",
  );

  it("references/task-tool-exemption-preamble.md exists and is non-empty", () => {
    expect(
      fs.existsSync(PREAMBLE_REF_PATH),
      `skills/pipeline/flow-pr-review/references/task-tool-exemption-preamble.md ` +
        `must exist. The refactor extracted the ~250-word "Load the Task tool ` +
        `before spawning" preamble out of SKILL.md into this reference file; ` +
        `dropping the file regresses every spawn-site link.`,
    ).toBe(true);
    const stat = fs.statSync(PREAMBLE_REF_PATH);
    expect(
      stat.size,
      `references/task-tool-exemption-preamble.md must be non-empty.`,
    ).toBeGreaterThan(0);
  });

  it("references/task-tool-exemption-preamble.md carries the canonical preamble literals", () => {
    const content = fs.readFileSync(PREAMBLE_REF_PATH, "utf8");
    expect(
      content.includes('"name": "Task"'),
      `references/task-tool-exemption-preamble.md must contain the literal ` +
        `'"name": "Task"' alias-tolerance anchor.`,
    ).toBe(true);
    expect(
      content.includes('"name": "Agent"'),
      `references/task-tool-exemption-preamble.md must contain the literal ` +
        `'"name": "Agent"' alias-tolerance anchor.`,
    ).toBe(true);
    expect(
      content.includes("Load the Task tool before spawning"),
      `references/task-tool-exemption-preamble.md must contain the literal ` +
        `'Load the Task tool before spawning' anchor.`,
    ).toBe(true);
    expect(
      content.includes("<exemption-name>"),
      `references/task-tool-exemption-preamble.md must contain the ` +
        `'<exemption-name>' placeholder so each spawn site can substitute its ` +
        `own escalation tag verbatim.`,
    ).toBe(true);
  });

  it("references/escalation-recipes.md exists and is non-empty", () => {
    expect(
      fs.existsSync(ESCALATION_RECIPES_PATH),
      `skills/pipeline/flow-pr-review/references/escalation-recipes.md must exist.`,
    ).toBe(true);
    const stat = fs.statSync(ESCALATION_RECIPES_PATH);
    expect(
      stat.size,
      `references/escalation-recipes.md must be non-empty.`,
    ).toBeGreaterThan(0);
  });

  it("references/escalation-recipes.md carries all eight escalation-tag literals", () => {
    const content = fs.readFileSync(ESCALATION_RECIPES_PATH, "utf8");
    for (const tag of [
      "task-tool-unavailable: pr-review-multi-agent-review",
      "task-tool-unavailable: pr-review-fix-applier",
      "task-tool-unavailable: pr-review-consolidator-validator",
      "fix-applier-missing-artifact",
      "consolidator-schema-failure",
      "consolidator-missing-artifact",
      "review-setup-incomplete",
      "review-coverage-incomplete",
    ]) {
      expect(
        content.includes(tag),
        `references/escalation-recipes.md must contain the literal escalation ` +
          `tag '${tag}'. The supervisor's branch-on-status logic at /flow-pipeline ` +
          `step 8 reads these tags verbatim from the result artifact.`,
      ).toBe(true);
    }
  });

  it("skills/pipeline/flow-pr-review/SKILL.md links to both reference files", () => {
    const prReviewSkillPath = path.resolve(
      HERE,
      "..",
      "skills",
      "pipeline",
      "flow-pr-review",
      "SKILL.md",
    );
    const content = fs.readFileSync(prReviewSkillPath, "utf8");
    const preambleLinks = (
      content.match(/references\/task-tool-exemption-preamble\.md/g) ?? []
    ).length;
    expect(
      preambleLinks,
      `flow-pr-review/SKILL.md must link to references/task-tool-exemption-preamble.md ` +
        `at least three times (once per spawn site: Fix-Applier, Multi-Agent ` +
        `Review, and Consolidator-Validator).`,
    ).toBeGreaterThanOrEqual(3);
    const recipesLinks = (
      content.match(/references\/escalation-recipes\.md/g) ?? []
    ).length;
    expect(
      recipesLinks,
      `flow-pr-review/SKILL.md must link to references/escalation-recipes.md at least ` +
        `five times (once per escalation path: multi-agent-review, fix-applier, ` +
        `missing-artifact, consolidator-schema-failure, consolidator-missing-artifact). ` +
        `consolidator-validator's spawn-preamble references the recipe via the ` +
        `task-tool-exemption-preamble link, so its link count is not counted here.`,
    ).toBeGreaterThanOrEqual(5);
  });

  // Ceiling kept until flow-pr-review gets the core-plus-step-docs split (follow-up candidate).
  it("skills/pipeline/flow-pr-review/SKILL.md line count stays under the post-refactor budget", () => {
    const prReviewSkillPath = path.resolve(
      HERE,
      "..",
      "skills",
      "pipeline",
      "flow-pr-review",
      "SKILL.md",
    );
    const content = fs.readFileSync(prReviewSkillPath, "utf8");
    const lineCount = content.split("\n").length;
    // Budget bumped to 1850 to absorb the Step 3.5 Consolidator-Validator
    // refactor: new pointer section (~25 lines), new Step 3.5 step body
    // (~40 lines), expanded Step 3 fan-out (agent-output-<lens>.json
    // write instructions + lengthened table), renamed Step 4 prose, two
    // new escalated rows in the result-artifact table, and the
    // read-before-overwrite guard inlined at Steps 1.5 and 13. This
    // raise sits on top of the earlier include-by-reference pass that
    // extracted the Gatekeeper and Fix-Applier spawn-prompt templates
    // to dedicated reference files and collapsed the redundant
    // fix-applier-missing-artifact heredoc (1708 → ~1556 before this
    // step landed); the new ceiling reflects the new step's scope, not
    // a regrowth of previously-trimmed prose. The intent-annotation PR
    // adds ~10 lines for the {{EXISTING_INTENT_COMMENTS}} substitution
    // block, well under this ceiling.
    //
    // Bumped 1875 → 1880 to absorb the SUBJECTIVE-marker contract on top
    // of #327's three-tier-pyramid bump (1850 → 1875, absorbing 018bedc's
    // growth to 1862): Step 8c's Not-runnable bullet gains the
    // `SUBJECTIVE: `-prefix never-runnable signal, 8c.ii / 8c.iii each
    // gain a one-clause exclusion, and Step 11b's Testability prose folds
    // in the missing-SUBJECTIVE-step finding. The new ceiling reflects the
    // new contract's scope, not a regrowth of previously-trimmed prose.
    //
    // Bumped 1880 → 1945 to absorb two independent additions that landed
    // concurrently: (a) the F5 cross-model (Gemini) lens (issue #339) — Step 3
    // gains a "Cross-model (Gemini) lens" sub-step (the gate recipe, the
    // `flow-gemini-lens` call, and the `{ran}` branch) and Step 3.5's
    // consolidator input list gains the optional seventh tolerated-absent
    // `agent-output-gemini.json` path (the lens is a Bash fan-out, not a Task,
    // so it adds no exemption block); and (b) the Step 11b Testability nudge
    // flagging import-presence-grep-only Test Steps on wiring changes as
    // Testability: Fail (shallow). Both are new-contract prose, not regrowth.
    //
    // Bumped 1945 → 1965 to absorb the per-phase model-routing wiring
    // (feature: per-phase Claude model selection): three spawn sites gain a
    // one-paragraph `model:` resolution note (Multi-Agent Review → review,
    // Fix-Applier → fixApplier, Consolidator-Validator → consolidator) and the
    // Gatekeeper gains a "pinned to haiku, no flag, config.models.gatekeeper
    // discouraged" note. Each is a `model:` override on an EXISTING named
    // fan-out — no new exemption, no new spawn site. New-contract prose, not
    // regrowth of previously-trimmed prose.
    //
    // Bumped 1965 → 1985 to absorb the design-fidelity per-assertion walk
    // pointer (feature: design-artifact fidelity): 8c.iii gains one terse
    // paragraph naming the walk and deferring the full body to
    // references/ui-validation-evidence.md ("Design-fidelity per-assertion
    // walk"), restating it runs inside the already-exempt Fix-Applier surface
    // (no new Task-tool exemption, no new spawn site). New-contract prose,
    // not regrowth of previously-trimmed prose.
    //
    // Bumped 1985 → 2025 to absorb the p4-review-agents named-definition
    // promotion: the Gatekeeper (Step 1.5 x2), per-lens (Step 3), and
    // Consolidator (Step 3.5) spawn sites each gain a file-exists guard
    // resolving their agents/*.md definition with the loud agent-fallback
    // notice, the six-agent table gains a Definition column, and Step 12
    // gains the fired-notice echo paragraph. Every existing spawn keeps its
    // per-spawn model: param and artifact path — new-contract prose, not
    // regrowth of previously-trimmed prose.
    //
    // Lowered 2025 → 1750 (p5-context-diet): the lean-body + lazy-reference
    // pass trimmed the file 2,016 → 1,698 lines by moving procedural detail
    // (escalation recipes, the deployment follow-up checklist, UI-validation
    // execution detail) into topic-owning reference files and collapsing
    // duplicated spawn-procedure prose. The lowered ceiling locks in this
    // win with modest headroom rather than leaving the old, now-stale 2025
    // budget as ~327 lines of silent regrowth room — the exact failure mode
    // this diet fights.
    //
    // Bumped 1750 → 1755 (fix-shaped causal-explanation contract): Step 11
    // gains one new bold-prefixed paragraph naming Step 11's fix-shaped
    // completeness criteria — a fix-shaped PR missing `**Failing:**` /
    // `**Root cause:**` / `**Fix mechanism:**`, or a cross-component PR
    // missing `## System flow changes` — and 11a's Structure Check gains a
    // conditional-section mention appended to its existing User-facing-changes
    // bullet. Both were written as long single lines (matching the file's
    // existing `**Proactive verification.**`-style long-line convention) to
    // cost only 2 net lines total; 1755 leaves 4 lines of genuine headroom
    // above the resulting 1751-line file (per this test's own split-length
    // metric), not round-number headroom for future growth.
    // Note: a later PR renamed `## System flow changes` to `## System
    // changes` and broadened its trigger from cross-component moves to any
    // internal change worth a reviewer's attention, and dropped 11a's
    // conditional-section mention in favor of a mandatory-with-`none` rule —
    // the paragraph above is left as historical record of why the 1755 bump
    // happened, not re-worded to match the current contract.
    //
    // Bumped 1755 → 1790 (plugin-qualified agent-resolution fix): a bare
    // `flow-<agent>` subagent_type fails Task-tool resolution outright on a
    // plugin-root install (measured: "Agent type 'flow-scout' not found").
    // The gatekeeper, fix-applier, consolidator, and per-lens agent
    // resolvers each grew from a one-line `X=flow-x; [ -f ... ] || fallback`
    // guard to an explicit three-tier if/elif/else block (plugin-qualified
    // → legacy bare → general-purpose) — genuine load-bearing correctness
    // content, not incidental bloat. File lands at 1781 lines — 1790 leaves
    // 9 lines of genuine headroom, not round-number headroom for future
    // growth.
    // Note: a later PR collapsed these three-tier guards to two tiers
    // (plugin-qualified → general-purpose, dropping the legacy-bare
    // elif branch), shrinking the file below this ceiling — the number
    // above is left as historical record, not re-tightened.
    //
    // Bumped 1790 → 1820 (monolith checklist → per-lens checklists split):
    // Step 3's reference-files bullet, the Step 8 spawn-procedure sibling-path
    // note, the per-agent checklist-path bullet, the 6-lens table's Checklist
    // file column, and Step 5.4's "Capture the gap" two-destination rewrite
    // (repo-specific `.flow/review-checklist.md` append vs. flow-repo
    // `flow-create-issue` filing, plus the never-edit-SKILL_DIR rule and the
    // Step 12 report/backlog-triage nudge) are genuine load-bearing content —
    // the monolith they replace moved to `references/checklists/*.md`, not
    // this file. File lands at 1804 lines — 1820 leaves 16 lines of genuine
    // headroom, not round-number headroom for future growth.
    //
    // Bumped 1820 → 1860 (PM-lens supervisor wiring, Task 10): 11a's
    // Structure Check gains a `Deviations from plan` bullet, 11d gains the
    // Q5-class-deviation routing paragraph, and Step 13 gains the two
    // mechanical `flow-untracked add` seed blocks (fix-applier `deferred[]`
    // with no `tracker_entry_url`, and `anti_patterns_found[]` with
    // `introduced_by_this_pr: false`) — genuine load-bearing content for
    // this PR's own contract, not regrowth. File lands at 1851 lines — 1860
    // leaves 9 lines of genuine headroom, not round-number headroom for
    // future growth.
    //
    // Bumped 1860 → 1865 (phase-write side-effect wiring, issue #679): Step 2's
    // fetch-helper fence gains a one-line parenthetical naming the `reviewing`
    // phase it now emits as a side effect (`flow-fetch-pr-review` — plan.md
    // Task 4) — 2 net lines, genuine load-bearing content for this PR's own
    // contract, not regrowth.
    //
    // Bumped 1865 -> 1885 (merge of origin/main into f3-product-critic): two
    // independently-reviewed PRs each grew this file under the same pin --
    // #830's per-lens model/tier resolution (main, 1863 lines) and this
    // branch's seventh `product` lens (1846 lines). Neither is regrowth, and
    // the merged file is their union at 1880 lines. 1885 leaves 5 lines of
    // genuine headroom, not round-number headroom for future growth.
    //
    // Bumped 1885 -> 1930 (merge of origin/main into the ui-driver branch):
    // a third independently-reviewed PR grew this file under the same pin --
    // the eighth Task-tool exemption's Step 8c.iii UI-Driver spawn site (the
    // second caller of `flow-ui-driver`, replacing the inline browser drive).
    // The merged file is the union of all three at 1916 lines. 1930 leaves
    // 14 lines of genuine headroom, not round-number headroom for future
    // growth.
    // Bumped 1930 -> 1940 (checkpointed applier artifact + turn-budget
    // loss accounting + non-blocking wait).
    //
    // Lowered 1940 -> 1895 (review turn folding): Step 8c calls
    // `flow-run-test-steps`, replacing the 8c per-item run/inject loop and
    // 8c.i's fences with one helper call. The file lands at 1889 lines; 1895
    // locks the reduction in with 6 lines of headroom.
    //
    // Raised 1895 -> 1905 (browser-retry / preflight contract): Step 8c.iii
    // gains the `flow-ui-preflight` + no-pre-decide paragraph, the widened
    // headless-fallback paragraph (detail lives in ui-validation-evidence.md
    // "Headless fallback"), the `--resume-from 8c --browser-items` modifier,
    // and the `browser-not-attempted` --reason slug. The file lands at 1903
    // lines as this test counts them; 1905 leaves 2 lines of headroom.
    //
    // The login hand-off anchor folds inline into the headless-fallback
    // paragraph (no new lines beyond one rewrap): the file now lands at 1904
    // lines as this test counts them; 1905 leaves 1 line of headroom.
    //
    // Raised 1905 -> 1920 (per-spawn effort): the lens resolver gains
    // LENS_EFFORT and its echo line, and the fix-applier and consolidator
    // sites each gain a FIX_APPLIER_EFFORT / CONSOLIDATOR_EFFORT resolve
    // paragraph — the `flow-spawn-effort` recipe, one per effort-threaded
    // site. The file lands at 1916 lines as this test counts them.
    //
    // Raised 1920 -> 1925 (Before/After sub-bullets): the 11d Accuracy Sync
    // and 11e Drafting-conventions preserve-the-shape clauses add three
    // lines; the file lands at 1922 as this test counts them.
    //
    // Kept at 1925 (merge of origin/main into the flow-metrics branch):
    // this branch's Step 11a Structure Check `**Instrumentation**` bullet
    // (its own 1920 -> 1921 raise) lands on top of the Before/After
    // clauses. The merged file is their union at 1923 lines as this test
    // counts them; 1925 leaves 2 lines of headroom.
    //
    // Raised 1925 -> 1941 (2026-11-09, bundle check): Step 8 gains the
    // **Bundle check (one continuation).** paragraph, Step 11d one residue
    // DECISION clause, and the Step 12/13 seed paragraphs the why_not_fixed
    // wording; the file lands at 1939 as this test counts them.
    //
    // Raised 1941 -> 1970 (safeguards-stop retry): Step 3 prep item 7
    // (guidance collapse), the Safeguards-stop retry paragraph, and one
    // line each at Step 3.5, 11d and 12; the file lands at 1966 as this
    // test counts them. The procedure itself lives in
    // flow-pipeline/references/safeguards-stop-retry.md.
    expect(
      lineCount,
      `flow-pr-review/SKILL.md line count must stay under the post-diet ` +
        `budget of 1970 lines. Material regrowth past this ceiling would ` +
        `indicate unrelated bloat creeping back in.`,
    ).toBeLessThan(1970);
  });

  it("skills/pipeline/flow-pr-review/SKILL.md routes Step 8c's runnable items through flow-run-test-steps with an explicit Bash timeout", () => {
    // The helper's 540 s run budget only fits inside the Bash tool's 600 s
    // ceiling when the caller passes `timeout: 600000`; without it the call
    // dies at the 120 s default with no envelope.
    const content = fs.readFileSync(
      path.resolve(HERE, "..", "skills/pipeline/flow-pr-review/SKILL.md"),
      "utf8",
    );
    // Same line as the call: `timeout: 600000` also appears at Step 3.5.
    expect(content).toMatch(/flow-run-test-steps --pr[^\n]*timeout: 600000/);
  });

  it("skills/pipeline/flow-new-feature/SKILL.md links the delegated-scout reference, which names the ran:true branch and the Task fallback", () => {
    const root = path.resolve(HERE, "..", "skills/pipeline/flow-new-feature");
    const skill = fs.readFileSync(path.join(root, "SKILL.md"), "utf8");
    expect(skill).toContain("references/delegated-scout.md");
    const reference = fs.readFileSync(
      path.join(root, "references/delegated-scout.md"),
      "utf8",
    );
    for (const needle of ["ran: true", "timeout: 600000", "Task scout"]) {
      expect(reference, needle).toContain(needle);
    }
  });

  it("skills/pipeline/flow-pr-review/SKILL.md links the delegated-lenses reference, which names the plan-only, background and fallback mechanics", () => {
    const root = path.resolve(HERE, "..", "skills/pipeline/flow-pr-review");
    const skill = fs.readFileSync(path.join(root, "SKILL.md"), "utf8");
    expect(skill).toContain("references/delegated-lenses.md");
    const reference = fs.readFileSync(
      path.join(root, "references/delegated-lenses.md"),
      "utf8",
    );
    for (const needle of ["fallback", "--plan-only", "run_in_background"]) {
      expect(reference, needle).toContain(needle);
    }
  });

  // flow-pipeline's line ceiling (raised 22 times, last 3211) is gone: the skill
  // is a core plus per-step docs and the structural cases in "flow-pipeline
  // skill split structure" below guard it. The core budget there comes from the
  // compaction re-attach window (docs/eval/supervisor-skill-payload-baseline-2026-10.md).
  // flow-pr-review (1925) keeps its ceiling until its own split, a follow-up
  // candidate in this change's plan; flow-new-feature's full split is #946.

  // Ceiling kept until flow-new-feature gets the core-plus-step-docs split (#946).
  it("skills/pipeline/flow-new-feature/SKILL.md line count stays under the post-diet budget", () => {
    const newFeatureSkillPath = path.resolve(
      HERE,
      "..",
      "skills",
      "pipeline",
      "flow-new-feature",
      "SKILL.md",
    );
    const content = fs.readFileSync(newFeatureSkillPath, "utf8");
    const lineCount = content.split("\n").length;
    // New lint (p5-context-diet): the Step 4b PR-description authoring
    // rubric moved verbatim to references/pr-description-authoring.md,
    // trimming the file 916 → 750 lines. 780 leaves modest headroom above
    // the post-diet floor; regrowth past it should be treated as bloat
    // creeping back in.
    //
    // Bumped 780 → 795 (plugin-qualified agent-resolution fix): a bare
    // `flow-scout` subagent_type fails Task-tool resolution outright on a
    // plugin-root install (measured: "Agent type 'flow-scout' not found").
    // The scout resolver grew from a one-line guard to an explicit
    // three-tier if/elif/else block (plugin-qualified → legacy bare →
    // general-purpose), plus corrected prose at two other sites — genuine
    // load-bearing correctness content. File lands at 785 lines — 795
    // leaves 10 lines of genuine headroom, not round-number headroom for
    // future growth.
    // Note: a later PR collapsed this three-tier guard to two tiers
    // (plugin-qualified → general-purpose, dropping the legacy-bare
    // elif branch), shrinking the file below this ceiling — the number
    // above is left as historical record, not re-tightened.
    // Bumped 795 -> 810 (checkpointed applier artifact + turn-budget
    // loss accounting + non-blocking wait).
    // Bumped 810 -> 835 (2026-10-25, UI skill threading): Step 5 now hands
    // the implementer `skill_docs` paths and, for UI edit-sets, the flow-ui-ux
    // rule paths, and checks them against the artifact's `skills_read`.
    // Those lines are load-bearing contract (a UI diff that skips the design
    // rules is the failure this prevents). #981 moved the UI rule paths onto
    // per-entry `skill_docs` and swapped the log-only check for the
    // flow-coder-skills-check registration, net-neutral: still lands at 831,
    // so < 835 leaves 3 lines of headroom.
    // Raised 835 -> 842 (flow-metrics skill threading): the "Metrics rule
    // paths" paragraph hands the implementer the metrics skill paths when the
    // PRD's `## Instrumentation` is non-`none`. The file lands at 841 lines
    // as this test counts them; 842 leaves 1 line of headroom.
    // Raised 842 -> 850 (2026-11-03, flow-system-design skill threading): the
    // "System-design rule paths" paragraph hands the implementer the
    // system-design skill paths when the PRD's `### Runtime design` is
    // non-`none`. The file lands at 849 lines as this test counts them; 850
    // leaves 1 line of headroom.
    // Lowered 850 -> 794: Step 5 item 2 moved verbatim to
    // references/coder-context.md; new guidance skills register there, so
    // this ceiling no longer absorbs them. Lands at 787 after the
    // GUIDANCE_PLAN line moved UI/metrics/system-design threading into
    // /flow-coder (bin/lib/coder-guidance.ts).
    expect(
      lineCount,
      `flow-new-feature/SKILL.md line count must stay under the post-diet ` +
        `budget of 794 lines. Material regrowth past this ceiling would ` +
        `indicate unrelated bloat creeping back in.`,
    ).toBeLessThan(794);
  });

  describe("flow-new-feature step-5 coder-context reference", () => {
    const flat = (s: string) => s.replace(/\s+/g, " ");
    const step5 = () => {
      const start = newFeatureContent.indexOf("## 5. Implement the Feature");
      return newFeatureContent.slice(
        start,
        newFeatureContent.indexOf("## 5b.", start),
      );
    };

    it("the reference file exists", () => {
      expect(fs.existsSync(CODER_CONTEXT_PATH)).toBe(true);
    });

    it("Step 5 carries an unconditional MUST-Read pointer to the reference", () => {
      const slice = flat(step5());
      for (const needle of [
        "MUST Read",
        "<SKILL_DIR>/references/coder-context.md",
        "same tool batch",
        "on every wider-scope run",
      ]) {
        expect(slice, needle).toContain(needle);
      }
      expect(slice).toContain(
        "2. **Design context — MUST Read `<SKILL_DIR>/references/coder-context.md` on every wider-scope run, before step 3.**",
      );
    });

    it.each([
      "**Layout append (applies in EVERY mode above).**",
      "layout-only mode",
      "**Design context (omit-when-absent).**",
    ])("anchor %s lives in the reference and not in SKILL.md", (anchor) => {
      expect(coderContextContent).toContain(anchor);
      expect(newFeatureContent).not.toContain(anchor);
    });

    it("the reference carries one Guidance paths pointer instead of the three rule-path paragraphs", () => {
      expect(coderContextContent).toContain("**Guidance paths.**");
      expect(coderContextContent).toContain("GUIDANCE_KINDS");
      for (const gone of [
        "**UI rule paths",
        "**Metrics rule paths",
        "**System-design rule paths",
      ]) {
        expect(coderContextContent).not.toContain(gone);
        expect(newFeatureContent).not.toContain(gone);
      }
    });

    it("Step 5 runs the skills check and files its note on every coder run, not only UI runs", () => {
      const slice = flat(step5());
      expect(slice).not.toContain("when step 2 appended UI rule paths and");
      expect(slice).toContain(
        "on every `/flow-coder` run — UI edit-set or not —",
      );
      expect(slice).toContain(
        "plus `--plan auto` unless `coder-edit-set.retry.json` is present",
      );
      expect(slice).not.toContain('--plan "$GUIDANCE_PLAN"');
      expect(slice).not.toContain("--design");
      expect(slice).toContain(
        'flow-untracked add --source coder --title "<untrackedTitle>"',
      );
    });

    it("the reference stays under its line ceiling", () => {
      // Guidance-path threading moved to bin/lib/coder-guidance.ts; the
      // companion keeps only design-context prose and must not regrow it.
      expect(coderContextContent.split("\n").length).toBeLessThan(85);
    });
  });

  it("skills/pipeline/flow-pr-review/SKILL.md Result artifact section carries the exit-path table header", () => {
    const prReviewSkillPath = path.resolve(
      HERE,
      "..",
      "skills",
      "pipeline",
      "flow-pr-review",
      "SKILL.md",
    );
    const content = fs.readFileSync(prReviewSkillPath, "utf8");
    expect(
      content.includes("| Status | Escalation tag |"),
      `flow-pr-review/SKILL.md must contain the result-artifact markdown table ` +
        `header '| Status | Escalation tag |'. The table consolidates the ` +
        `five exit-path prose bullets the refactor replaced.`,
    ).toBe(true);
  });
});

describe("flow-pipeline SKILL.md ↔ flow-stop-guard NEXT_STEP_BY_PHASE cross-doc lint", () => {
  // The `epic-*` step phases (epic-designing / epic-validating / epic-pr-open)
  // are `/flow-epic-create` steps, NOT /flow-pipeline steps, so they have no
  // `## Step N` heading in flow-pipeline/SKILL.md to map to. Scope this
  // cross-doc lint to the /flow-pipeline step phases only; the epic phases are
  // exercised by the standalone `/flow-epic-create` supervisor literal lint below.
  it.each(
    STEP_PHASES.filter((phase) => !phase.startsWith("epic-")).map((phase) => [
      phase,
    ]),
  )(
    "every `step N(.M)?` reference in NEXT_STEP_BY_PHASE['%s'] maps to a `## Step N — ` heading in SKILL.md",
    (phase) => {
      const label = NEXT_STEP_BY_PHASE[phase];
      expect(
        label,
        `flow-stop-guard NEXT_STEP_BY_PHASE is missing an entry for ` +
          `STEP_PHASES value '${phase}'. Every step phase needs a "next step" ` +
          `reminder so the Stop hook can tell the supervisor where to go next.`,
      ).toBeDefined();

      const refs = [...label!.matchAll(/step (\d+(?:\.\d+)?)/gi)].map(
        (m) => m[1],
      );
      expect(
        refs.length,
        `NEXT_STEP_BY_PHASE['${phase}'] = ${JSON.stringify(label)} contains ` +
          `no \`step N\` reference; the helper's "continue to ..." reminder ` +
          `would be uninformative.`,
      ).toBeGreaterThan(0);

      const dispatch = parseDispatchTable(readPipelineSkillCore());
      for (const n of refs) {
        const needle = `## Step ${n} `;
        expect(
          content.includes(needle),
          `NEXT_STEP_BY_PHASE['${phase}'] = ${JSON.stringify(label)} ` +
            `references 'step ${n}', but SKILL.md has no '${needle}— ' heading. ` +
            `A step renumber/rename in SKILL.md has drifted the helper's ` +
            `reminder text away from the doc.`,
        ).toBe(true);
        // Skill split: the step text lives in a doc, so the label must also
        // resolve to a dispatch row whose doc exists on disk.
        const row = dispatch.find((r) => r.step.split(" ")[0] === n);
        expect(
          row,
          `NEXT_STEP_BY_PHASE['${phase}'] references 'step ${n}', but the core's ` +
            "`## Phase dispatch` table has no row for it.",
        ).toBeDefined();
        expect(
          fs.existsSync(path.join(PIPELINE_SKILL_DIR, row!.doc)),
          `the dispatch row for step ${n} names '${row!.doc}', which does not exist.`,
        ).toBe(true);
        expect(
          label.includes(path.basename(row!.doc)),
          `NEXT_STEP_BY_PHASE['${phase}'] = ${JSON.stringify(label)} must name ` +
            `the step doc '${path.basename(row!.doc)}' its dispatch row points at, ` +
            "so a stalled or compacted supervisor is told which file to open.",
        ).toBe(true);
      }
    },
  );
});

describe("flow-pipeline skill split structure (core + phase docs)", () => {
  // Replaces the flow-pipeline line ceiling. CORE_REATTACH_BUDGET_CHARS is not
  // a tuning knob: Claude Code re-attaches only the first ~20,000 chars of a
  // skill after a compaction (measured 16 of 16 re-attachments, see
  // docs/eval/supervisor-skill-payload-baseline-2026-10.md), less the "Base
  // directory" prefix line. SINGLE_READ_DOC_CHARS keeps each doc inside one
  // Read call (25,000-token cap at ~2.46 chars/token).
  const CORE_REATTACH_BUDGET_CHARS = 19_500;
  const SINGLE_READ_DOC_CHARS = 60_000;

  const core = readPipelineSkillCore();
  const dispatch = parseDispatchTable(core);
  const index = parseReferenceIndex(core);
  const phasesDir = path.join(PIPELINE_SKILL_DIR, "references", "phases");
  const phaseFiles = fs
    .readdirSync(phasesDir)
    .filter((f) => f.endsWith(".md"))
    .sort();
  const rel = (f: string) => `references/phases/${f}`;
  const read = (r: string) =>
    fs.readFileSync(path.join(PIPELINE_SKILL_DIR, r), "utf8");
  const outsideFences = (md: string): string[] => {
    let fence = 0;
    return md.split("\n").filter((l) => {
      const m = /^\s*(`{3,})(.*)$/.exec(l);
      if (m) {
        if (!fence) fence = m[1].length;
        else if (m[1].length >= fence && m[2].trim() === "") fence = 0;
        return false;
      }
      return !fence;
    });
  };
  it("the core fits the compaction re-attach window", () => {
    expect(
      core.length,
      `flow-pipeline/SKILL.md is ${core.length} chars; the budget is ` +
        `${CORE_REATTACH_BUDGET_CHARS}. Claude Code re-attaches only the first ~20,000 chars of a ` +
        "skill after a compaction (measured: docs/eval/supervisor-skill-payload-baseline-2026-10.md), so " +
        "a longer core loses its tail — hard rules and dispatch rows — on exactly the long runs that " +
        "need them. Raising this number defeats the purpose: move step prose into references/phases/ instead.",
    ).toBeLessThanOrEqual(CORE_REATTACH_BUDGET_CHARS);
  });

  it("the post-compaction rule starts inside the re-attached window", () => {
    const at = core.indexOf("## After a compaction or resume");
    expect(
      at,
      "core is missing '## After a compaction or resume'",
    ).toBeGreaterThan(-1);
    expect(at).toBeLessThan(CORE_REATTACH_BUDGET_CHARS);
  });

  it("every non-epic step phase maps through NEXT_STEP_BY_PHASE to a dispatch row whose doc exists, and the row writes it", () => {
    const stepPhases = STEP_PHASES.filter(
      (ph) => !ph.startsWith("epic-") && ph !== "starting",
    );
    for (const phase of stepPhases) {
      const refs = [
        ...NEXT_STEP_BY_PHASE[phase].matchAll(/step (\d+(?:\.\d+)?)/gi),
      ].map((m) => m[1]);
      expect(
        refs.length,
        `NEXT_STEP_BY_PHASE['${phase}'] names no step`,
      ).toBeGreaterThan(0);
      for (const n of refs) {
        const row = dispatch.find((r) => r.step.split(" ")[0] === n);
        expect(
          row,
          `no dispatch row for step ${n} (phase '${phase}')`,
        ).toBeDefined();
        expect(
          fs.existsSync(path.join(PIPELINE_SKILL_DIR, row!.doc)),
          row!.doc,
        ).toBe(true);
      }
      expect(
        dispatch.some((r) => r.phases.includes(phase)),
        `no dispatch row lists the phase '${phase}' under "Phases written".`,
      ).toBe(true);
    }
  });

  it("every non-epic pending phase maps to exactly one dispatch row", () => {
    for (const ph of PENDING_PHASES.filter((p) => !p.startsWith("epic-")))
      expect(
        dispatch.filter((r) => r.phases.includes(ph)).length,
        `pending phase '${ph}' must appear in exactly one '## Phase dispatch' row; ` +
          "the after-compaction rule looks the phase up there.",
      ).toBe(1);
  });

  it("the Hard rules the split promises to keep stay in the core, not a step doc or hard-rules-detail", () => {
    const start = core.indexOf("\n# Hard rules\n");
    expect(start, "core is missing '# Hard rules'").toBeGreaterThan(-1);
    const next = core.indexOf("\n# ", start + 1);
    const rules = core.slice(start, next === -1 ? undefined : next);
    const flat = rules.replace(/\s*\n>?\s*/g, " ");
    expect(flat).toMatch(
      /the \*\*only eight\*\* authorised Task-tool fan-out sites/,
    );
    expect(flat).toMatch(
      /the eight narrowly-named Task-tool exceptions that follow/,
    );
    expect(flat).toContain(
      "You only call `AskUserQuestion` from the one named form.",
    );
    const turnEnd = flat.slice(
      flat.indexOf("You never end the turn between sub-skills"),
    );
    expect(
      turnEnd.startsWith("You never end"),
      "never-end-the-turn rule missing",
    ).toBe(true);
    const listed = [
      "plan-pending-review",
      "triage-pending-clarification",
      "approval-pending-clarification",
      "triaged-no-change",
      "ci-wait-pending",
      "checkpoint-pending-clear",
      "triage-pending-interview",
      "plan-pending-interview",
      "browser-retry-pending",
    ];
    for (const ph of listed)
      expect(turnEnd, `never-end-the-turn list must name '${ph}'`).toContain(
        ph,
      );
  });

  it("every phases doc is named by the dispatch table or the on-demand index", () => {
    const named = new Set([
      ...dispatch.flatMap((r) =>
        [...r.doc.matchAll(/references\/phases\/[\w.-]+\.md/g)].map(
          (m) => m[0],
        ),
      ),
      ...core
        .split("\n")
        .filter((l) => l.startsWith("|") && l.includes("references/phases/"))
        .flatMap((l) =>
          [...l.matchAll(/references\/phases\/[\w.-]+\.md/g)].map((m) => m[0]),
        ),
      ...index.map((r) => r.doc),
    ]);
    for (const f of phaseFiles)
      expect(
        named.has(rel(f)),
        `${rel(f)} is in neither the dispatch table nor the on-demand index`,
      ).toBe(true);
    for (const d of named)
      expect(fs.existsSync(path.join(PIPELINE_SKILL_DIR, d)), d).toBe(true);
  });

  it("the core has no step headings and each step doc has exactly one", () => {
    const stepHeading = /^## Step /;
    expect(outsideFences(core).filter((l) => stepHeading.test(l))).toEqual([]);
    for (const f of phaseFiles) {
      const count = outsideFences(read(rel(f))).filter((l) =>
        stepHeading.test(l),
      ).length;
      expect(
        count,
        `${rel(f)} must carry ${f.startsWith("step-") ? "exactly one" : "no"} '## Step ' heading`,
      ).toBe(f.startsWith("step-") ? 1 : 0);
    }
    expect(
      outsideFences(read("references/hard-rules-detail.md")).filter((l) =>
        stepHeading.test(l),
      ),
    ).toEqual([]);
  });

  it("every doc fits one Read", () => {
    const docs = [
      "SKILL.md",
      "references/hard-rules-detail.md",
      ...phaseFiles.map(rel),
      ...index.map((r) => r.doc),
    ];
    for (const d of new Set(docs))
      expect(
        read(d).length,
        `${d} exceeds one Read (${SINGLE_READ_DOC_CHARS} chars)`,
      ).toBeLessThanOrEqual(SINGLE_READ_DOC_CHARS);
  });

  it("every skill reference a phases doc names is in the core's on-demand index", () => {
    const refsDir = path.join(PIPELINE_SKILL_DIR, "references");
    const indexed = new Set(index.map((r) => r.doc));
    for (const f of phaseFiles) {
      const named = [...read(rel(f)).matchAll(/references\/([\w.-]+\.md)/g)]
        .map((m) => m[1])
        .filter((n) => fs.existsSync(path.join(refsDir, n)));
      for (const n of named)
        expect(
          indexed.has(`references/${n}`),
          `${rel(f)} names references/${n}, which the core's on-demand index does not list`,
        ).toBe(true);
    }
  });

  it("every relative markdown link in the core and the docs resolves, anchor included", () => {
    const files = [
      "SKILL.md",
      "references/hard-rules-detail.md",
      ...phaseFiles.map(rel),
    ];
    let checked = 0;
    for (const f of files) {
      expect(validateFile(path.join(PIPELINE_SKILL_DIR, f)), f).toEqual([]);
      checked += extractLinks(read(f)).filter(
        (l) => !l.isImage && !/^[a-z]+:/i.test(l.raw),
      ).length;
    }
    expect(
      checked,
      "no relative links were checked — the extraction is vacuous",
    ).toBeGreaterThan(20);
  });
});

describe("flow-pipeline SKILL.md ↔ TERMINAL_EXIT_TRANSITIONS cross-doc lint", () => {
  // Guards against the allowlist (bin/lib/state.ts) and the SKILL.md prose
  // silently drifting apart again: a phase dropped from
  // TERMINAL_EXIT_TRANSITIONS.gated (or the symbol itself going unmentioned)
  // should fail loudly here rather than leaving the doc describing exits the
  // guard no longer permits, or vice versa.
  //
  // The per-phase check below is scoped to an ISOLATED PROSE SLICE, not
  // whole-file `content` — 21 of 26 PIPELINE_PHASES are already backticked
  // somewhere in SKILL.md as ordinary step headers, so a whole-file
  // `content.includes` check passes vacuously for almost any allowlist
  // widening.
  //
  // The slice deliberately EXCLUDES the "Gated is an explicit carve-out"
  // paragraph, even though it also discusses the mechanic: that paragraph
  // enumerates the in-flight phases (`implementing`, `ci-wait`,
  // `reviewing`, `plan-pending-review`), which are precisely the most
  // likely allowlist-widening targets — including it would re-open the
  // vacuity hole for exactly the drift this lint exists to catch. Only the
  // two regions that name actual EXITS are in scope: the `gated-feedback`
  // Resume-mode row (step 6 / step 9 writes) and the "Gate override
  // (post-verdict, opt-in)" section (the step 10 write). The carve-out
  // paragraph is still anchor-checked below, just not phase-matched.
  const gatedFeedbackRow = content
    .split("\n")
    .find((line) => line.includes("| `gated-feedback` |"));
  const gateOverrideSection = (() => {
    const start = content.indexOf("### Gate override (post-verdict, opt-in)");
    const end = content.indexOf("\n### ", start + 1);
    return content.slice(start, end === -1 ? undefined : end);
  })();
  const carveOutParagraph = (() => {
    const marker =
      "**Gated is an explicit carve-out, not a sixth in-flight phase.**";
    const start = content.indexOf(marker);
    const end = content.indexOf("\n\n", start + 1);
    return content.slice(start, end === -1 ? undefined : end);
  })();
  const gatedExitProse = [gatedFeedbackRow ?? "", gateOverrideSection].join(
    "\n\n",
  );

  it("the gated-exit prose slice was found (sanity check for the anchors above)", () => {
    expect(
      gatedFeedbackRow,
      "gated-feedback Resume-mode row not found",
    ).not.toBe(undefined);
    expect(
      gateOverrideSection.length,
      "Gate override (post-verdict, opt-in) section not found",
    ).toBeGreaterThan(0);
    expect(
      carveOutParagraph.length,
      "Gated is an explicit carve-out paragraph not found",
    ).toBeGreaterThan(0);
  });

  it.each(TERMINAL_EXIT_TRANSITIONS.gated.map((phase) => [phase]))(
    "TERMINAL_EXIT_TRANSITIONS.gated phase '%s' is named (backticked) in SKILL.md's gated-exit prose",
    (phase) => {
      expect(
        gatedExitProse.includes(`\`${phase}\``),
        `TERMINAL_EXIT_TRANSITIONS.gated includes '${phase}' ` +
          `(bin/lib/state.ts), but flow-pipeline/SKILL.md's gated-exit ` +
          "prose (gated-feedback row / Gate override section) never " +
          "mentions `" +
          phase +
          "` — fix SKILL.md's gated-exit prose to name every allowlisted " +
          "target.",
      ).toBe(true);
    },
  );

  it("SKILL.md mentions the literal symbol TERMINAL_EXIT_TRANSITIONS", () => {
    // Load-bearing check: verifying/gating/merging each also appear
    // elsewhere in SKILL.md as ordinary phase names, so the it.each above
    // alone can't catch the allowlist going unmentioned entirely — only the
    // literal symbol name proves SKILL.md's prose is actually describing
    // this guard, not just naming the phases in another context.
    expect(
      content.includes("TERMINAL_EXIT_TRANSITIONS"),
      "flow-pipeline/SKILL.md no longer mentions the literal symbol " +
        "TERMINAL_EXIT_TRANSITIONS — fix SKILL.md to name it explicitly so " +
        "the gated-exit prose stays traceable to bin/lib/state.ts.",
    ).toBe(true);
  });

  // needs-human's allowlist entry (Task 6) is checked against an ISOLATED
  // slice too — the `awaiting-human` Resume-mode row ONLY, never the "Gated
  // is an explicit carve-out" paragraph. That paragraph already backticks
  // `plan-pending-review` / `implementing` / `verifying` / `ci-wait` /
  // `reviewing` (four of the eight needs-human exits) as ordinary in-flight
  // phase names, so matching against it would pass vacuously — the same
  // vacuity hole the carveOutParagraph exclusion above exists to close.
  const awaitingHumanRow = content
    .split("\n")
    .find((line) => line.includes("| `awaiting-human` |"));

  it("the awaiting-human row offers `push` at a ci-fix-exhausted pause", () => {
    expect(awaitingHumanRow).toContain(
      "or `push` at a `ci-fix-exhausted` pause",
    );
  });

  it("the awaiting-human Resume-mode row was found (sanity check for the anchor above)", () => {
    expect(
      awaitingHumanRow,
      "awaiting-human Resume-mode row not found",
    ).not.toBe(undefined);
  });

  // The four epic-design continue phases in the allowlist belong to
  // `/flow-epic-create`'s awaiting-human row (checked below), not this
  // feature supervisor's — same epic scoping as the NEXT_STEP_BY_PHASE lint.
  it.each(
    (TERMINAL_EXIT_TRANSITIONS["needs-human"] ?? [])
      .filter((phase) => !phase.startsWith("epic-"))
      .map((phase) => [phase]),
  )(
    "TERMINAL_EXIT_TRANSITIONS['needs-human'] phase '%s' is named (backticked) in SKILL.md's awaiting-human row",
    (phase) => {
      expect(
        (awaitingHumanRow ?? "").includes(`\`${phase}\``),
        `TERMINAL_EXIT_TRANSITIONS['needs-human'] includes '${phase}' ` +
          "(bin/lib/state.ts), but flow-pipeline/SKILL.md's `awaiting-human` " +
          "Resume-mode row never mentions `" +
          phase +
          "` — fix SKILL.md's awaiting-human row to name every allowlisted " +
          "target.",
      ).toBe(true);
    },
  );
});

describe("pr-review Step 11e inversion contract", () => {
  // Isolate just the **Fail (automatable)**: body. The slice is bounded on a
  // blank line followed by a non-indented bold marker (e.g. `**If 0 criteria
  // fail...**`, `**IMPORTANT**`, `**After any 11e edit...**`) so unrelated
  // sibling prose downstream of the last `**Fail (...)**` marker doesn't bleed
  // into the body. Without this bound, the lint silently inspects prose that
  // follows the Fail-subtype list and would false-fail on legitimate edits to
  // adjacent IMPORTANT/After blocks.
  function isolateFailAutomatableBody(): string {
    const stepSlice =
      prReviewContent.split("### 11e. Resolution")[1]?.split(/^## /m)[0] ?? "";
    const failAutoMarker = "**Fail (automatable)**:";
    const failAutoStart = stepSlice.indexOf(failAutoMarker);
    expect(
      failAutoStart,
      "Step 11e slice must contain the '**Fail (automatable)**:' marker. " +
        "If this assertion fails, the marker has been renamed and the lint " +
        "can no longer isolate the body.",
    ).toBeGreaterThanOrEqual(0);
    const afterMarker = stepSlice.slice(failAutoStart + failAutoMarker.length);
    const nextSiblingIdx = afterMarker.search(/\*\*Fail \(/);
    const beforeNextSibling =
      nextSiblingIdx >= 0 ? afterMarker.slice(0, nextSiblingIdx) : afterMarker;
    // Bound on a blank line followed by a non-indented bold marker — this
    // catches the `**If 0 criteria fail...**` / `**IMPORTANT**` /
    // `**After any 11e edit...**` blocks that sit after the last Fail subtype.
    const endIdx = beforeNextSibling.search(/\n\n\*\*[A-Z]/);
    return endIdx >= 0 ? beforeNextSibling.slice(0, endIdx) : beforeNextSibling;
  }

  it("Step 11e Fail (automatable) body forbids confirmation-gate phrases", () => {
    const body = isolateFailAutomatableBody();
    const normalised = body.replace(/\s+/g, " ");
    expect(
      normalised,
      "Step 11e Fail (automatable) body must NOT contain 'Show the user the list'. " +
        "The inverted resolution is default-on — the user redirects via reply after " +
        "the fact, not via upfront confirmation.",
    ).not.toContain("Show the user the list");
    expect(
      normalised,
      "Step 11e Fail (automatable) body must NOT contain 'On confirmation, write the tests'. " +
        "The inverted resolution writes tests by default; the confirmation-gate phrasing " +
        "is the regression this lint guards against.",
    ).not.toContain("On confirmation, write the tests");
  });

  it("Step 11e Fail (automatable) body retains the substantive inverted contract", () => {
    const body = isolateFailAutomatableBody();
    const normalised = body.replace(/\s+/g, " ");
    // Paired positive assertion: an absence-only lint passes vacuously if the
    // entire Fail (automatable) body is wiped or rewritten without the banned
    // phrases (e.g. `**Fail (automatable)**: TODO.`). Require the body to
    // contain at least two of the three substantive contract markers verbatim;
    // any wholesale rewrite that drops them must explicitly opt in by updating
    // this lint.
    const markers = [
      "default-on",
      "Auto-push exemption",
      "redirects via reply",
    ];
    const present = markers.filter((m) => normalised.includes(m));
    expect(
      present.length,
      "Step 11e Fail (automatable) body must contain at least two of the " +
        "substantive inverted-contract markers: 'default-on', 'Auto-push exemption', " +
        "'redirects via reply'. A wholesale rewrite that drops these markers " +
        "silently re-introduces confirmation-gate semantics without ever using the " +
        "banned phrases the absence-only assertions above guard against. " +
        `Found markers: ${JSON.stringify(present)}.`,
    ).toBeGreaterThanOrEqual(2);
  });

  it("report-template Status: enum lists Manual items auto-converted", () => {
    expect(
      reportTemplateContent.includes("Manual items auto-converted"),
      "report-template.md PR Description Quality Status: enum must include " +
        "'Manual items auto-converted' as one of the pipe-separated values. " +
        "Step 11e's inverted Fail (automatable) resolution records its disposition " +
        "via this status value; drift here means the report omits the auto-conversion " +
        "audit trail.",
    ).toBe(true);
  });

  it("manual-test-rubric.md cross-reference names the conversion as default-on", () => {
    // PR #135's manual-test-rubric.md cross-reference (lines 28-32) describes
    // the Step 11e Fail (automatable) conversion as default-on with "redirects
    // via reply" semantics. Without a lint anchor, a future edit could revert
    // the rubric to its pre-PR wording without anything in the suite catching
    // it — the only verification before this lint was a one-time grep in the
    // PR's Test Steps section, which doesn't recur post-merge.
    expect(
      manualTestRubricContent.includes("default-on"),
      "manual-test-rubric.md must contain 'default-on' to anchor the " +
        "cross-reference to Step 11e's inverted Fail (automatable) resolution. " +
        "Drift here means the rubric describes the conversion as confirmation-gated " +
        "while SKILL.md describes it as default-on.",
    ).toBe(true);
    expect(
      manualTestRubricContent.includes("redirects via reply") ||
        manualTestRubricContent.includes("redirect by replying"),
      "manual-test-rubric.md must contain 'redirects via reply' (or the " +
        "report-template variant 'redirect by replying') to anchor the cross-" +
        "reference to Step 11e's default-on disposition. Drift here means the " +
        "rubric omits the after-the-fact redirect semantics.",
    ).toBe(true);
  });

  it("SKILL.md Step 12 names the Auto-converted line and the Status enum value verbatim", () => {
    // PR #135 documents the Step 12 auto-converted line authoritatively in
    // SKILL.md (the line spec + the cross-reference to the Status enum value).
    // Without a paired assertion against prReviewContent, SKILL.md can drift
    // while report-template.md stays correct and the lint above keeps passing.
    expect(
      prReviewContent.includes("Auto-converted N items per rubric:"),
      "SKILL.md Step 12 must contain the literal line spec " +
        "'Auto-converted N items per rubric:'. This is the report-side line " +
        "that fires when Step 11e's Fail (automatable) branch converts at least " +
        "one item; drift here means the report's per-item detail line is " +
        "undocumented on the SKILL.md side even if report-template.md is intact.",
    ).toBe(true);
    expect(
      prReviewContent.includes(
        "Manual items auto-converted (N items, redirect by replying)",
      ),
      "SKILL.md Step 12 must contain the verbatim cross-reference " +
        "'Manual items auto-converted (N items, redirect by replying)' so the " +
        "Step 12 prose and the report-template.md Status enum stay in lock-step. " +
        "Drift here means SKILL.md and report-template.md describe different " +
        "Status enum values for the same auto-conversion disposition.",
    ).toBe(true);
  });
});

describe("pipeline skills invoke PATH binaries, not cwd-relative bun bin/ paths", () => {
  // Pipeline skills run from a per-pipeline worktree whose cwd is unknown at
  // authoring time. An executable invocation written as `bun bin/lib/<x>.ts`
  // or `bun bin/flow-<x>.ts` only resolves when cwd is the flow repo root —
  // it breaks in every consumer worktree. `flow install` symlinks the helpers
  // (and, via discoverValidators, the schema validators) onto PATH, so the
  // skills must invoke them by bare name. This lint walks every SKILL.md and
  // references/*.md under skills/pipeline/ and fails on any `bun bin/lib/` or
  // `bun bin/flow-` executable-invocation token. The regex anchors on those
  // two prefixes so it does NOT false-positive on bare `bin/lib/...` prose
  // path mentions, the `bun bin/<helper>.test.ts` placeholder snippet,
  // `bun bin/foo --help`, or `bun bin/flow install`.
  const PIPELINE_DIR = path.resolve(HERE, "..", "skills", "pipeline");
  const EXEC_INVOCATION_RE = /bun bin\/(lib\/|flow-)/;

  function walkMarkdown(dir: string): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...walkMarkdown(full));
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        out.push(full);
      }
    }
    return out;
  }

  const mdFiles = walkMarkdown(PIPELINE_DIR);

  it.each(mdFiles.map((f) => [path.relative(PIPELINE_DIR, f), f]))(
    "skills/pipeline/%s carries no `bun bin/lib/` or `bun bin/flow-` executable invocation",
    (_rel, absPath) => {
      const lines = fs.readFileSync(absPath, "utf8").split("\n");
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        expect(
          EXEC_INVOCATION_RE.test(line),
          `${absPath}:${i + 1} invokes a cwd-relative path: ${JSON.stringify(line)}. ` +
            `Pipeline skills run from an unknown worktree cwd — invoke the bare ` +
            `PATH-binary name instead (e.g. 'flow-pr-review-result-schema', ` +
            `'flow-agent-finding-schema', 'flow-fetch-intent-comments'), which ` +
            `'flow install' symlinks onto PATH.`,
        ).toBe(false);
      }
    },
  );
});

describe("gate-hardening structural anchors (gated verdict is terminal)", () => {
  // These anchors guard the process-hardening change that made a `gated`
  // auto-merge verdict terminal — the supervisor may no longer override it on
  // its own judgment. Each assertion pins a phrase the hardening depends on;
  // a rename that drops a phrase must update this lint in the same commit
  // (the AGENTS.md ## Output style structural-lint rule). The incident: a
  // supervisor reclassified unchecked functional Test Steps as "subjective
  // UX", cited a stale "merge" instruction, and shipped a broken feature.

  // .claude/rules/flow-supervisor-contracts.md bullets are wrapped prose — collapse whitespace so a phrase
  // that spans a line break still matches.
  const rulesNorm = supervisorRulesContent.replace(/\s+/g, " ");

  it("flow-pipeline SKILL.md step 9 states a gated verdict is terminal, not advisory", () => {
    expect(
      content.includes("terminal, not advisory"),
      "flow-pipeline SKILL.md step 9 must contain the phrase 'terminal, not " +
        "advisory' — the anchor for the rule that the supervisor must not " +
        "merge a gated PR on its own judgment.",
    ).toBe(true);
  });

  it("flow-pipeline SKILL.md documents the post-verdict gate-override sub-step", () => {
    expect(
      content.includes("Gate override (post-verdict"),
      "flow-pipeline SKILL.md step 9 must contain a 'Gate override " +
        "(post-verdict, opt-in)' sub-step — the named AskUserQuestion site " +
        "where a fresh override confirmation is obtained.",
    ).toBe(true);
  });

  it("flow-pipeline SKILL.md step 9 documents a live re-query before the override decision", () => {
    expect(
      content.includes("Re-query the live gate"),
      "flow-pipeline SKILL.md step 9 must contain the phrase 'Re-query the " +
        "live gate' — the anchor for the live-gate-decide re-query that runs " +
        "before the AskUserQuestion override form fires (closes the " +
        "stale-verdict footgun).",
    ).toBe(true);
  });

  it("flow-pipeline SKILL.md step 10 wires in the flow-merge-guard backstop", () => {
    expect(
      content.includes("flow-merge-guard"),
      "flow-pipeline SKILL.md step 10 must invoke 'flow-merge-guard' — the " +
        "mechanical backstop that blocks a merge on a gated verdict without a " +
        "fresh-confirmation token.",
    ).toBe(true);
    expect(
      content.includes("gate-override-without-confirmation"),
      "flow-pipeline SKILL.md step 10 must escalate " +
        "'gate-override-without-confirmation' when flow-merge-guard blocks.",
    ).toBe(true);
  });

  it("auto-merge-rubric.md states a gated verdict is terminal, not advisory", () => {
    expect(
      autoMergeRubricContent.includes("terminal, not advisory"),
      "auto-merge-rubric.md must contain a 'terminal, not advisory' section " +
        "so the rubric and SKILL.md step 9 stay in lock-step on the gate's " +
        "non-advisory status.",
    ).toBe(true);
  });

  it("flow-pipeline SKILL.md Resume mode has a gated-feedback row stating the never-merge / flow-merge-guard guarantee", () => {
    expect(
      content.includes("| `gated-feedback` |"),
      "flow-pipeline SKILL.md Resume-mode branch table must have a " +
        "`gated-feedback` row — the resume routing for a gated PR carrying a " +
        "checkpoint marker (flow-resume-decide's new ResumeAt value).",
    ).toBe(true);
    expect(
      content.includes(
        "This loop introduces no new merge path and never merges on its own authority:",
      ),
      "the gated-feedback Resume-mode row must state the never-merge / " +
        "no-new-merge-path guarantee verbatim — the structural guard for the " +
        "gated-is-terminal invariant (PRD Plan risks).",
    ).toBe(true);
    expect(
      content.includes(
        "its re-gate re-enters the normal step 9 gate, which routes every merge through the existing `flow-merge-guard` backstop",
      ),
      "the gated-feedback Resume-mode row must state that the re-gate routes " +
        "every merge through flow-merge-guard — so a future edit adding a " +
        "bypass path breaks the lint, not production.",
    ).toBe(true);
  });

  it("flow-pipeline SKILL.md Resume mode has an awaiting-human row stating the never-continues-early / consume-on-reply guarantees (fix #872)", () => {
    expect(
      content.includes("| `awaiting-human` |"),
      "flow-pipeline SKILL.md Resume-mode branch table must have an " +
        "`awaiting-human` row — the resume routing for a needs-human pipeline " +
        "with a live worktree (flow-resume-decide's awaiting-human ResumeAt " +
        "value).",
    ).toBe(true);
    expect(
      content.includes(
        "This row never continues the pipeline before the user confirms the human step is done.",
      ),
      "the awaiting-human Resume-mode row must carry the never-continues " +
        "sentence verbatim.",
    ).toBe(true);
    expect(
      content.includes("consume only on the confirming reply"),
      "the awaiting-human Resume-mode row must state the checkpoint is " +
        "consumed only on the confirming reply, not at the pause — so a " +
        "second /clear before `done` re-resumes into the same pause.",
    ).toBe(true);
    expect(
      content.includes(".context.continueAt"),
      "the awaiting-human Resume-mode row must reference " +
        "`.context.continueAt` — the mechanical continue target " +
        "flow-resume-decide computes from phaseLog.",
    ).toBe(true);
  });

  it("flow-pipeline SKILL.md step 9 has a Gate auto-checkpoint sub-step arming flow-checkpoint non-clobberingly", () => {
    expect(
      content.includes("### Gate auto-checkpoint sub-step"),
      "flow-pipeline SKILL.md step 9 must contain a 'Gate auto-checkpoint " +
        "sub-step' heading — the near-zero-residue checkpoint arm at the GATED " +
        "render that lets the user /clear during validation.",
    ).toBe(true);
    const gateSub = content.slice(
      content.indexOf("### Gate auto-checkpoint sub-step"),
    );
    expect(
      gateSub.slice(0, gateSub.indexOf("**Feedback-mode turn-ending")),
      "the step 9 gate auto-checkpoint sub-step must not tell the model to " +
        "copy the arm line: the Stop hook prints the safe-to-clear line.",
    ).not.toContain("checkpointed: ");
    expect(
      /### Gate auto-checkpoint sub-step[\s\S]*?\*\*Non-clobbering:\*\*[\s\S]*?flow-checkpoint/.test(
        content,
      ),
      "the step 9 gate auto-checkpoint sub-step must state the non-clobber " +
        "rule AND arm the marker with a `flow-checkpoint` call.",
    ).toBe(true);
  });

  it("flow-pipeline SKILL.md documents gated as an explicit /flow-coder redirect carve-out (not a sixth in-flight phase)", () => {
    expect(
      content.includes(
        "**Gated is an explicit carve-out, not a sixth in-flight phase.**",
      ),
      "flow-pipeline SKILL.md 'Mid-flight code-change redirects' must carry " +
        "gated as an EXPLICIT carve-out (bug callout → /flow-coder → step 6 → " +
        "step 9), NOT a blind append to the five in-flight phases.",
    ).toBe(true);
    expect(
      redirectHandlingContent.includes(
        "**Bug callout at `gated` (terminal) — explicit carve-out.**",
      ),
      "redirect-handling.md must document the gated /flow-coder carve-out " +
        "distinctly from the in-flight phases and from the gate-override " +
        "merge path.",
    ).toBe(true);
  });

  it("the needs-human carve-out in redirect-handling.md / failure-recovery.md is pinned (fix #872: half of why the pause dead-ended)", () => {
    expect(
      redirectHandlingContent.includes("**Except at `needs-human`**"),
      "redirect-handling.md's `merged / gated / needs-human / cancelled` " +
        "row must carry the needs-human carve-out verbatim — without it a " +
        "`done` reply after the escalation is classified as a brand-new " +
        "request instead of the confirming reply.",
    ).toBe(true);
    expect(
      failureRecoveryContent.includes(
        "So is replying `done` in the pipeline window",
      ),
      "failure-recovery.md must carry the 'so is replying done in the " +
        "pipeline window' sentence verbatim — a future prose edit or " +
        "line-budget trim must not silently drop the other half of the " +
        "needs-human confirming-reply contract.",
    ).toBe(true);
  });

  it("flow-pipeline SKILL.md step 4 has the auto-checkpoint sub-step body arming flow-checkpoint at checkpoint-pending-clear", () => {
    expect(
      content.includes("### Auto-checkpoint sub-step"),
      "flow-pipeline SKILL.md step 4 must contain the 'Auto-checkpoint " +
        "sub-step' body PR #407 referenced but never authored — the three " +
        "forward-references resolve to this heading.",
    ).toBe(true);
    expect(
      content.includes(
        "Flush approval state to `checkpoint.md` (non-clobbering).",
      ),
      "the step 4 auto-checkpoint sub-step must flush approval state to " +
        "checkpoint.md non-clobberingly (the fuller /checkpoint-style flush).",
    ).toBe(true);
    expect(
      // Matches the ARM specifically (`flow-checkpoint --site plan-approval`),
      // not a bare `flow-checkpoint` substring — a `--probe` call inserted
      // before the arm would otherwise satisfy a looser regex and silently
      // stop proving the arm-before-phase-write ordering this test exists
      // for.
      /### Auto-checkpoint sub-step[\s\S]*?flow-checkpoint --site plan-approval[\s\S]*?flow-state-update --phase checkpoint-pending-clear/.test(
        content,
      ),
      "the step 4 auto-checkpoint sub-step must arm `flow-checkpoint --site " +
        "plan-approval` BEFORE writing `flow-state-update --phase " +
        "checkpoint-pending-clear`.",
    ).toBe(true);
  });

  it("flow-pipeline SKILL.md step 4 continues into step 5 on a plain approval and keeps the opt-in clear path", () => {
    const start = content.indexOf("### Continue sub-step");
    const end = content.indexOf("### Auto-checkpoint sub-step");
    expect(
      start !== -1 && end > start,
      "step 4 must carry a `### Continue sub-step` BEFORE `### Auto-checkpoint " +
        "sub-step` (and before the executive section, whose own lint slices to EOF).",
    ).toBe(true);
    // Scoped to the continue sub-step: the same phrases already live in the
    // executive-review section, so a whole-file match would pass vacuously.
    const section = content.slice(start, end);
    expect(section).toMatch(/do NOT arm the pending marker/i);
    expect(section).toMatch(/NOT write `checkpoint-pending-clear`/);
    expect(section).toContain("step 5 in this same turn");
    const affirmative = content.slice(
      content.indexOf("- **Affirmative** ("),
      content.indexOf("- **Affirmative, asking for a fresh context**"),
    );
    expect(
      affirmative,
      "the plain Affirmative bullet must point at the continue sub-step.",
    ).toContain("continue sub-step below");
    const fresh = content.slice(
      content.indexOf("- **Affirmative, asking for a fresh context**"),
      content.indexOf("- **`accept`**"),
    );
    expect(fresh).toContain("auto-checkpoint sub-step below");
    expect(fresh).toContain("`continue`");
    expect(fresh).toContain("`/clear`");
  });

  it("flow-pipeline SKILL.md step 3 arms the plan-review clear point (auto-checkpoint at plan-pending-review)", () => {
    expect(
      content.includes("**Plan-review clear point (auto-checkpoint arm).**"),
      "flow-pipeline SKILL.md step 3's feature-intent End condition must arm " +
        "a plan-review clear point (non-clobbering checkpoint.md pointer + " +
        "flow-checkpoint) so /clear at plan-pending-review auto-resumes.",
    ).toBe(true);
    const planReview = content.slice(
      content.indexOf("**Plan-review clear point (auto-checkpoint arm).**"),
    );
    expect(
      planReview.slice(0, planReview.indexOf("Format the rest of the pause")),
      "the step 3 plan-review clear point must not tell the model to copy " +
        "the arm line: the Stop hook prints the safe-to-clear line.",
    ).not.toContain("checkpointed: ");
  });

  it.each(CHECKPOINT_SITES.filter((site) => site !== "manual"))(
    "flow-pipeline SKILL.md probes and arms --site %s at its auto-checkpoint sub-step",
    (site) => {
      expect(
        content.includes(`--probe --site ${site}`),
        `flow-pipeline SKILL.md must probe freshness with ` +
          `\`--probe --site ${site}\` before its ${site} auto-checkpoint arm.`,
      ).toBe(true);
      expect(
        content.includes(`flow-checkpoint --site ${site}`),
        `flow-pipeline SKILL.md must arm the ${site} auto-checkpoint site ` +
          `with an explicit \`flow-checkpoint --site ${site}\` call.`,
      ).toBe(true);
    },
  );

  it("flow-pipeline SKILL.md documents the Checkpoint arm signal subsection: the hook prints the line, the model never writes it", () => {
    expect(
      content.includes("### Checkpoint arm signal\n"),
      "flow-pipeline SKILL.md must contain a '### Checkpoint arm signal' " +
        "subsection documenting that the Stop hook prints the safe-to-clear " +
        "line and the model never writes it.",
    ).toBe(true);
    expect(content).toContain("never write that line");
    expect(content).not.toContain("### Checkpoint arm signal (echo-verbatim)");
  });

  it("flow-pipeline SKILL.md arms flow-checkpoint --site at every covered terminal row (>= 9 sites)", () => {
    // Literal substring, NOT a loose regex: `flow-checkpoint --probe --site`
    // does not contain `flow-checkpoint --site`, so probes are correctly not
    // double-counted here.
    const armCount = content.split("flow-checkpoint --site").length - 1;
    expect(
      armCount >= 9,
      `flow-pipeline SKILL.md must contain at least 9 \`flow-checkpoint ` +
        `--site\` occurrences (6 pre-existing arm sites + 3 new terminal ` +
        `coverage-gap arms); found ${armCount}.`,
    ).toBe(true);
  });

  // Per-site anchors for the 3 new terminal coverage-gap arms, following the
  // Task-tool-exemption check's own per-site (not just aggregate-count)
  // precedent above: a raw `armCount >= 9` can pass with a 10th silent site
  // and a missing 1 of the 3 new ones, since the count doesn't say WHICH
  // sites. Anchored on unique surrounding prose so a rename of the literal
  // `--site terminal` token elsewhere can't produce a false pass.
  it.each([
    [
      "step-11 MERGED block",
      "flow-checkpoint --probe --site terminal | jq -r '.verdict')\" = write ] && echo \"Pipeline reached MERGED at",
    ],
    [
      "merged-externally (step 9 early-exit row)",
      'Pipeline reached MERGED (externally) at $(date -u +%Y-%m-%dT%H:%M:%SZ)." > "$(flow-checkpoint --path)"; flow-checkpoint --site terminal',
    ],
    [
      "step-9 resume MERGED branch",
      "run step 11's MERGED branch — which re-runs `flow-pipeline-summary",
    ],
    ["NEEDS HUMAN escalation block", "then arms the terminal checkpoint"],
  ])(
    "flow-pipeline SKILL.md arms the %s terminal coverage-gap site",
    (_label, anchor) => {
      expect(content.includes(anchor)).toBe(true);
    },
  );

  // An "arm" invocation is either the explicit `flow-checkpoint --site
  // <site>` form (pipeline auto-checkpoint sites) OR a bare `flow-checkpoint`
  // call with none of --probe/--consume/--path (the manual skill's own arm
  // form, which defaults --site to "manual" — see flow-checkpoint.ts's
  // parseArgs). Excludes filename mentions (`flow-checkpoint.ts`) and the
  // sibling freshness module (`flow-checkpoint-freshness`).
  const isArmInvocationLine = (line: string): boolean => {
    if (!/(^|[^\w.-])flow-checkpoint(\s|$)/.test(line)) return false;
    if (line.includes("flow-checkpoint.ts")) return false;
    if (line.includes("flow-checkpoint-freshness")) return false;
    if (
      line.includes("--probe") ||
      line.includes("--consume") ||
      line.includes("--path")
    )
      return false;
    return true;
  };

  it("no flow-checkpoint arm line mutes stderr, in either the pipeline or the manual checkpoint SKILL.md", () => {
    for (const [label, text] of [
      ["flow-pipeline SKILL.md", content],
      ["flow-checkpoint SKILL.md", checkpointSkillContent],
    ] as const) {
      const offendingLines = text
        .split("\n")
        .filter(
          (line) =>
            isArmInvocationLine(line) &&
            (line.includes("2>/dev/null") ||
              line.includes("2>&1") ||
              line.includes("&>")),
        );
      expect(
        offendingLines,
        `${label} must never mute stderr on a \`flow-checkpoint\` arm ` +
          `call — doing so silently swallows the \`checkpointed: \` arm ` +
          `banner. Offending line(s): ${JSON.stringify(offendingLines)}`,
      ).toEqual([]);
    }
  });

  it("positive control: the arm-line stderr-mute predicate actually fires on a muted bare call", () => {
    // Guards against the predicate being vacuously green (the bug this test
    // itself once had: filtering on `flow-checkpoint --site` found nothing in
    // the manual skill, whose only arm is a bare `flow-checkpoint` call, so
    // the assertion below passed against ANY content).
    const fixture = "flow-checkpoint 2>/dev/null";
    expect(isArmInvocationLine(fixture)).toBe(true);
    const offending = [fixture].filter(
      (line) =>
        isArmInvocationLine(line) &&
        (line.includes("2>/dev/null") ||
          line.includes("2>&1") ||
          line.includes("&>")),
    );
    expect(offending).toEqual([fixture]);
  });

  it("the /flow-checkpoint skill documents the checkpoint.consumed.md archive", () => {
    expect(
      checkpointSkillContent.includes("checkpoint.consumed.md"),
      "skills/universal/flow-checkpoint/SKILL.md must document that " +
        "--consume now archives the body to checkpoint.consumed.md, not " +
        "just deletes the one-shot marker.",
    ).toBe(true);
  });

  it("manual-test-rubric.md distinguishes functional from subjective manual checks", () => {
    expect(
      manualTestRubricContent.includes("Functional checks"),
      "manual-test-rubric.md must contain a 'Functional checks' sub-heading " +
        "splitting the 'Genuinely manual' category.",
    ).toBe(true);
    expect(
      manualTestRubricContent.includes("Subjective checks"),
      "manual-test-rubric.md must contain a 'Subjective checks' sub-heading " +
        "splitting the 'Genuinely manual' category.",
    ).toBe(true);
  });

  it("manual-test-rubric.md states an unverified functional step blocks merge", () => {
    expect(
      manualTestRubricContent.includes(
        "unverified functional step blocks merge",
      ),
      "manual-test-rubric.md must contain the phrase 'unverified functional " +
        "step blocks merge' — the rule that a functional manual check may not " +
        "be reclassified as subjective to wave it through.",
    ).toBe(true);
  });

  it("manual-test-rubric.md requires one functional check per distinct user-facing change", () => {
    expect(
      manualTestRubricContent.includes(
        "one functional check per distinct user-facing change",
      ),
      "manual-test-rubric.md must contain the phrase 'one functional check " +
        "per distinct user-facing change' — the coverage-breadth rule that a " +
        "multi-facet feature needs one check per facet, not a single conflated " +
        "step. The two authoring sites (flow-new-feature/SKILL.md Step 4b, " +
        "product-planning discovery-instructions.md Step 7) defer to this " +
        "phrase by reference; renaming it must update this lint in the same " +
        "commit (AGENTS.md anchored-phrase rule).",
    ).toBe(true);
  });

  it("both authoring sites defer to the rubric's 'Coverage breadth' section", () => {
    expect(
      newFeatureContent.includes("Coverage breadth"),
      "flow-new-feature/SKILL.md Step 4b must reference the rubric's 'Coverage " +
        "breadth' section — the cross-file-deference contract: the breadth " +
        "requirement is anchored once in manual-test-rubric.md (the single " +
        "source of truth), and each authoring site defers to it by name. " +
        "Dropping the reference here silently orphans the requirement. " +
        "Renaming the section name must update both sites and this lint in the " +
        "same commit (AGENTS.md anchored-phrase rule).",
    ).toBe(true);
    expect(
      discoveryInstructionsContent.includes("Coverage breadth"),
      "product-planning discovery-instructions.md Step 7 must reference the " +
        "rubric's 'Coverage breadth' section — same cross-file-deference " +
        "contract as flow-new-feature/SKILL.md: the breadth requirement is anchored " +
        "once in manual-test-rubric.md and deferred to by name here. Dropping " +
        "the reference silently orphans the requirement. Renaming the section " +
        "name must update both sites and this lint in the same commit " +
        "(AGENTS.md anchored-phrase rule).",
    ).toBe(true);
  });

  it("manual-test-rubric.md requires the concrete how for every manual precondition", () => {
    expect(
      manualTestRubricContent.includes("Spell out the concrete how"),
      "manual-test-rubric.md must contain the phrase 'Spell out the concrete " +
        "how' — the precondition-concreteness rule that every manual / " +
        "human-verification step must name the exact command, click path, or " +
        "setting behind each precondition and never use a bare 'turn X on' / " +
        "'with X enabled' phrasing without the concrete how. The three " +
        "authoring sites (flow-new-feature/SKILL.md Step 4b, flow-pr-review/SKILL.md " +
        "Step 11e, product-planning discovery-instructions.md Step 7) defer to " +
        "this phrase by reference; renaming it must update this lint in the " +
        "same commit (AGENTS.md anchored-phrase rule).",
    ).toBe(true);
  });

  it("all three authoring sites defer to the rubric's 'Precondition concreteness' section", () => {
    expect(
      newFeatureContent.includes("Precondition concreteness"),
      "flow-new-feature/SKILL.md Step 4b must reference the rubric's 'Precondition " +
        "concreteness' section — the cross-file-deference contract: the " +
        "spell-out-the-how requirement is anchored once in manual-test-rubric.md " +
        "(the single source of truth), and each authoring site defers to it by " +
        "name. Dropping the reference here silently orphans the requirement. " +
        "Renaming the section name must update all three sites and this lint in " +
        "the same commit (AGENTS.md anchored-phrase rule).",
    ).toBe(true);
    expect(
      prReviewContent.includes("Precondition concreteness"),
      "flow-pr-review/SKILL.md Step 11e must reference the rubric's 'Precondition " +
        "concreteness' section — same cross-file-deference contract: the " +
        "spell-out-the-how requirement is anchored once in manual-test-rubric.md " +
        "and deferred to by name here, governing every manual item Step 11e " +
        "drafts or extends. Dropping the reference silently orphans the " +
        "requirement. Renaming the section name must update all three sites and " +
        "this lint in the same commit (AGENTS.md anchored-phrase rule).",
    ).toBe(true);
    expect(
      discoveryInstructionsContent.includes("Precondition concreteness"),
      "product-planning discovery-instructions.md Step 7 must reference the " +
        "rubric's 'Precondition concreteness' section — same cross-file-deference " +
        "contract: the spell-out-the-how requirement is anchored once in " +
        "manual-test-rubric.md and deferred to by name here. Dropping the " +
        "reference silently orphans the requirement. Renaming the section name " +
        "must update all three sites and this lint in the same commit (AGENTS.md " +
        "anchored-phrase rule).",
    ).toBe(true);
  });

  it("both authoring sites carry the fix-shaped Failing/Root-cause pair", () => {
    expect(
      prDescriptionAuthoringContent.includes("**Failing:**") &&
        prDescriptionAuthoringContent.includes("**Root cause:**"),
      "flow-new-feature/references/pr-description-authoring.md's `## Why` " +
        "guidance must carry both `**Failing:**` and `**Root cause:**` — the " +
        "fix-shaped causal-explanation contract. Dropping either token silently " +
        "regresses fix PRs back to intent-only `## Why` prose. Renaming the " +
        "tokens must update both authoring sites, flow-pr-review/SKILL.md Step " +
        "11, and this lint in the same commit.",
    ).toBe(true);
    expect(
      discoveryInstructionsContent.includes("**Failing:**") &&
        discoveryInstructionsContent.includes("**Root cause:**"),
      "product-planning discovery-instructions.md Step 7's `## Why` guidance " +
        "must carry both `**Failing:**` and `**Root cause:**` — the same " +
        "fix-shaped causal-explanation contract mirrored from " +
        "pr-description-authoring.md. Dropping either token silently regresses " +
        "fix PRs seeded from a PRD back to intent-only `## Why` prose. Renaming " +
        "the tokens must update both authoring sites, flow-pr-review/SKILL.md " +
        "Step 11, and this lint in the same commit.",
    ).toBe(true);
    expect(
      pullRequestTemplateContent.includes("**Failing:**") &&
        pullRequestTemplateContent.includes("**Root cause:**"),
      ".github/PULL_REQUEST_TEMPLATE.md must carry both `**Failing:**` and " +
        "`**Root cause:**` guidance — so a human authoring a fix PR by hand " +
        "sees the same causal contract as the two skill-authored paths. " +
        "Dropping either token silently drops the contract from hand-authored " +
        "fix PRs.",
    ).toBe(true);
    expect(
      agentsContent.includes("**Failing:**") &&
        agentsContent.includes("**Root cause:**"),
      "AGENTS.md's `- **PRs:**` bullet must name both `**Failing:**` and " +
        "`**Root cause:**` — the repo-wide pointer to the causal-explanation " +
        "contract. Dropping either token silently orphans the pointer from " +
        "the canonical agent guide.",
    ).toBe(true);
  });

  it("both authoring sites carry the fix-shaped Fix-mechanism lead bullet", () => {
    expect(
      prDescriptionAuthoringContent.includes("**Fix mechanism:**"),
      "flow-new-feature/references/pr-description-authoring.md's `## Key " +
        "decisions` guidance must carry `**Fix mechanism:**` — the rule that a " +
        "fix-shaped PR's first Key-decisions bullet names why the change " +
        "eliminates the root cause. Dropping it silently regresses fix PRs back " +
        "to undifferentiated decision bullets. Renaming the token must update " +
        "both authoring sites, flow-pr-review/SKILL.md Step 11, and this lint " +
        "in the same commit.",
    ).toBe(true);
    expect(
      discoveryInstructionsContent.includes("**Fix mechanism:**"),
      "product-planning discovery-instructions.md Step 7's `## Key decisions` " +
        "guidance must carry `**Fix mechanism:**` — the same fix-shaped lead- " +
        "bullet rule mirrored from pr-description-authoring.md. Dropping it " +
        "silently regresses fix PRs seeded from a PRD back to undifferentiated " +
        "decision bullets. Renaming the token must update both authoring " +
        "sites, flow-pr-review/SKILL.md Step 11, and this lint in the same " +
        "commit.",
    ).toBe(true);
    expect(
      pullRequestTemplateContent.includes("**Fix mechanism:**"),
      ".github/PULL_REQUEST_TEMPLATE.md must carry `**Fix mechanism:**` " +
        "guidance — so a human authoring a fix PR by hand sees the same " +
        "lead-bullet rule as the two skill-authored paths. Dropping it " +
        "silently drops the rule from hand-authored fix PRs.",
    ).toBe(true);
    expect(
      agentsContent.includes("**Fix mechanism:**"),
      "AGENTS.md's `- **PRs:**` bullet must name `**Fix mechanism:**` — the " +
        "repo-wide pointer to the causal-explanation contract. Dropping it " +
        "silently orphans the pointer from the canonical agent guide.",
    ).toBe(true);
  });

  it("all four prose sites name the mandatory 'System changes' section", () => {
    expect(
      prDescriptionAuthoringContent.includes("## System changes"),
      "flow-new-feature/references/pr-description-authoring.md must carry a " +
        "`## System changes` guidance block between `## User-facing " +
        "changes` and `## Why` — the mandatory, `none`-when-empty section for " +
        "any internal change worth a reviewer's attention. Dropping it silently " +
        "drops the section from every new-feature-authored PR description.",
    ).toBe(true);
    expect(
      discoveryInstructionsContent.includes("## System changes"),
      "product-planning discovery-instructions.md Step 7 must carry the same " +
        "`## System changes` guidance block, mirrored from " +
        "pr-description-authoring.md. Dropping it silently drops the section " +
        "from every discovery-seeded PR description.",
    ).toBe(true);
    expect(
      pullRequestTemplateContent.includes("## System changes"),
      ".github/PULL_REQUEST_TEMPLATE.md must carry a live `## System changes` " +
        "heading after `## User-facing changes` — so a " +
        "human authoring a PR by hand (no seeding skill involved) sees the same " +
        "mandatory section as the two skill-authored paths. Dropping it " +
        "silently drops the section from hand-authored PRs.",
    ).toBe(true);
    expect(
      agentsContent.includes("`## System changes`"),
      "AGENTS.md's `- **PRs:**` bullet must name `## System changes` as " +
        "mandatory — the repo-wide pointer to the four-prose-site contract. " +
        "Dropping it silently orphans the pointer from the canonical agent " +
        "guide. Renaming the section name must update all four sites and this " +
        "lint in the same commit.",
    ).toBe(true);
  });

  it("all three PR-body authoring sites render a changed behavior as a Before/After sub-bullet pair", () => {
    const discoveryLines = discoveryInstructionsContent.split("\n");
    const step7Index = discoveryLines.findIndex((line) =>
      line.startsWith("## 7. Draft PR Description"),
    );
    const step8Index = discoveryLines.findIndex((line) =>
      line.startsWith("## 8. Persist"),
    );
    const discoveryStep7 = discoveryLines
      .slice(step7Index + 1, step8Index)
      .join("\n");
    for (const [label, content] of [
      ["pr-description-authoring.md", prDescriptionAuthoringContent],
      ["discovery-instructions.md Step 7", discoveryStep7],
      [".github/PULL_REQUEST_TEMPLATE.md", pullRequestTemplateContent],
    ] as const) {
      expect(
        content.includes("**Before:**") && content.includes("**After:**"),
        `${label} must teach a changed behavior as an outcome parent bullet ` +
          "with nested `- **Before:**` / `- **After:**` sub-bullets. The rule " +
          "is mirrored across pr-description-authoring.md, discovery " +
          "Step 7, and the PR template — update all three together.",
      ).toBe(true);
      expect(
        /^\s*- Before → After:/m.test(content),
        `${label} still shows the one-line \`- Before → After:\` bullet ` +
          "that renders as a wrapped paragraph on GitHub. Replace it with the " +
          "nested Before/After pair and keep the three sites in sync.",
      ).toBe(false);
    }
  });

  it("the chat-summary sites render a changed decision as **Before:** / **After:**, never before→after", () => {
    for (const rel of [
      "skills/pipeline/flow-pipeline/references/pause-output-contract.md",
      "skills/pipeline/flow-pipeline/references/phases/step-03-plan.md",
      "references/output-style.md",
    ]) {
      const content = fs.readFileSync(path.resolve(HERE, "..", rel), "utf8");
      expect(
        /before→after|\(before: /.test(content),
        `${rel} brought back the 'before→after' / '(before: ' chat-summary ` +
          "form. Write a replaced behavior as the one-line bold pair " +
          "`**Before:** <old>; **After:** <new>`.",
      ).toBe(false);
    }
  });

  it("all four prose sites name the '## TLDR' lead section", () => {
    for (const [label, content] of [
      [
        "flow-new-feature/references/pr-description-authoring.md",
        prDescriptionAuthoringContent,
      ],
      [
        "flow-product-planning/references/discovery-instructions.md",
        discoveryInstructionsContent,
      ],
      [".github/PULL_REQUEST_TEMPLATE.md", pullRequestTemplateContent],
    ] as const) {
      expect(
        content.includes("## TLDR"),
        `${label} must carry a \`## TLDR\` section — the one-sentence, ` +
          "35-word-max user-visible outcome a reader meets before `## Why`. " +
          "Dropping it silently returns the body to a mechanism-first shape. " +
          "(Its FIRST-heading position is asserted separately, by the " +
          "outcome-first heading-order test below.)",
      ).toBe(true);
    }
    expect(
      agentsContent.includes("TLDR / User-facing changes / System changes"),
      "AGENTS.md's `- **PRs:**` bullet must name the section order starting " +
        "`TLDR / User-facing changes / System changes` — the repo-wide pointer " +
        "to the outcome-first PR-body contract.",
    ).toBe(true);
  });

  it("all three PR-body prose sites open with the four outcome-first headings", () => {
    const EXPECTED_ORDER = [
      "## TLDR",
      "## User-facing changes",
      "## System changes",
      "## Why",
    ];

    // The template's `^## ` lines are the file's only PR-body headings.
    const templateHeadings = pullRequestTemplateContent
      .split("\n")
      .filter((line) => line.startsWith("## "))
      .map((line) => line.trim());
    expect(
      templateHeadings.slice(0, 4),
      "The hand-author PR template's first four `## ` headings must be " +
        "exactly `## TLDR`, `## User-facing changes`, `## System changes`, " +
        "`## Why` — the outcome-first order a reader meets before any " +
        "mechanism. Reordering them must update all four prose sites and this " +
        "lint in the same commit.",
    ).toEqual(EXPECTED_ORDER);
    expect(
      templateHeadings.at(-1),
      "`## Test Steps` must stay the LAST heading in the template — it is the " +
        "auto-merge gate signal parsed by bin/flow-gate-decide.ts.",
    ).toBe("## Test Steps");

    // pr-description-authoring.md's fenced PR-body template is the file's
    // only source of `^## ` lines, so no slicing is needed.
    const authoringHeadings = prDescriptionAuthoringContent
      .split("\n")
      .filter((line) => line.startsWith("## "))
      .map((line) => line.trim());
    expect(
      authoringHeadings.slice(0, 4),
      "flow-new-feature/references/pr-description-authoring.md's fenced " +
        "PR-body template's first four `## ` headings must match the " +
        "outcome-first order above. Reordering them must update all four " +
        "prose sites and this lint in the same commit.",
    ).toEqual(EXPECTED_ORDER);

    // discovery-instructions.md's PR-body headings sit between its Step 7
    // and Step 8 headings; slice to just that range before checking order.
    const discoveryLines = discoveryInstructionsContent.split("\n");
    const step7Index = discoveryLines.findIndex((line) =>
      line.startsWith("## 7. Draft PR Description"),
    );
    const step8Index = discoveryLines.findIndex((line) =>
      line.startsWith("## 8. Persist"),
    );
    const discoveryHeadings = discoveryLines
      .slice(step7Index + 1, step8Index)
      .filter((line) => line.startsWith("## "))
      .map((line) => line.trim());
    expect(
      discoveryHeadings.slice(0, 4),
      "flow-product-planning/references/discovery-instructions.md Step 7's " +
        "PR-body template's first four `## ` headings must match the " +
        "outcome-first order above. Reordering them must update all four " +
        "prose sites and this lint in the same commit.",
    ).toEqual(EXPECTED_ORDER);
  });

  it("both authoring sites carry the System-changes mandatory-`none` rule", () => {
    for (const [label, content] of [
      [
        "flow-new-feature/references/pr-description-authoring.md",
        prDescriptionAuthoringContent,
      ],
      [
        "flow-product-planning/references/discovery-instructions.md",
        discoveryInstructionsContent,
      ],
    ] as const) {
      expect(
        flat(content).includes(
          flat(
            "Never delete the heading. Exactly like `## User-facing changes` above, `none` is an explicit",
          ),
        ),
        `${label} must state that \`## System changes\` is mandatory with the ` +
          "same explicit `none` affirmation `## User-facing changes` carries — " +
          "neither heading may ever be deleted. Dropping this rule reopens the " +
          "old ambiguity between 'no change' and 'author forgot'.",
      ).toBe(true);
      expect(
        flat(content).includes(
          flat(
            "Do not list file edits, helper refactors, or mechanical cleanups.",
          ),
        ),
        `${label} must carry the \`## System changes\` NEGATIVE criterion — ` +
          "no file edits, helper refactors, or mechanical cleanups, and " +
          "`none` when the change moves no subsystem boundary, public " +
          "contract, performance characteristic, or ongoing spend. Without it " +
          "the broadened section degrades into a changelog of file edits.",
      ).toBe(true);
    }

    // .github/PULL_REQUEST_TEMPLATE.md is a fifth contract site — it has no
    // seeding skill, so a mandatory-`none` regression there would revert
    // silently for every hand-authored PR.
    expect(
      flat(pullRequestTemplateContent).includes(
        flat(
          "Do not list file edits, helper refactors, or mechanical cleanups.",
        ),
      ),
      ".github/PULL_REQUEST_TEMPLATE.md must carry the `## System changes` " +
        "NEGATIVE criterion — no file edits, helper refactors, or mechanical " +
        "cleanups. Without it a hand-authored PR's System changes section " +
        "degrades into a changelog of file edits.",
    ).toBe(true);
    expect(
      flat(pullRequestTemplateContent).includes(
        flat(
          "this heading is mandatory — `none` is an explicit author affirmation; never delete the heading.",
        ),
      ),
      ".github/PULL_REQUEST_TEMPLATE.md must state that `## System changes` " +
        "is mandatory with an explicit `none` affirmation, and that the " +
        "heading is never deleted. Dropping this rule reopens the old " +
        "ambiguity between 'no change' and 'author forgot' for hand-authored " +
        "PRs.",
    ).toBe(true);
  });

  it("the '## TLDR' rule body is guarded at all three prose sites", () => {
    for (const [label, content] of [
      [
        "flow-new-feature/references/pr-description-authoring.md",
        prDescriptionAuthoringContent,
      ],
      [
        "flow-product-planning/references/discovery-instructions.md",
        discoveryInstructionsContent,
      ],
      [".github/PULL_REQUEST_TEMPLATE.md", pullRequestTemplateContent],
    ] as const) {
      expect(
        flat(content).includes(flat("35 words")),
        `${label} must state the \`## TLDR\` 35-word cap. Dropping it lets ` +
          "the one-sentence outcome sprawl into a paragraph.",
      ).toBe(true);
      expect(
        flat(content).includes(flat("25 words")),
        `${label} still states the superseded \`## TLDR\` 25-word cap.`,
      ).toBe(false);
      expect(
        flat(content).includes(flat("what was wrong or missing before")),
        `${label} must state the \`## TLDR\` was -> now rule — the outcome, ` +
          "then what was wrong or missing before. Dropping it returns every " +
          "PR TLDR to an after-only shape a cold reader cannot use.",
      ).toBe(true);
      expect(
        flat(content).includes(flat("no file, function, or line number")),
        `${label} must state the \`## TLDR\` no-internal-identifiers rule — ` +
          "no file, function, or line number. Dropping it lets the sentence " +
          "regress into mechanism-first prose.",
      ).toBe(true);
      expect(
        flat(content).includes(
          flat("the failure and the causal resolution together"),
        ),
        `${label} must state the fix-shaped \`## TLDR\` rule — on a fix PR, ` +
          "the TLDR sentence names the failure and the causal resolution " +
          "together. Dropping it silently loses the fix-framing safety net " +
          "for a demoted `## Why`.",
      ).toBe(true);
    }
  });

  // Was a one-shot PR-body Test Steps grep; moved here per Durable-test
  // precedence (bin/skill-md-lint.test.ts's own established pattern).
  it("'## System flow changes' is dropped from every contract site", () => {
    for (const [label, content] of [
      ["AGENTS.md", agentsContent],
      [".github/PULL_REQUEST_TEMPLATE.md", pullRequestTemplateContent],
      [
        "flow-new-feature/references/pr-description-authoring.md",
        prDescriptionAuthoringContent,
      ],
      [
        "flow-product-planning/references/discovery-*.md",
        discoveryCoreAndReferencesContent,
      ],
      ["flow-pr-review/SKILL.md", prReviewContent],
    ] as const) {
      expect(
        content.includes("System flow changes"),
        `${label} must not carry the old 'System flow changes' section name — ` +
          "it was renamed and broadened to `## System changes`. A surviving " +
          "reference is stale prose pointing at a heading that no longer exists.",
      ).toBe(false);
    }
  });

  it("'## What' and the omit-the-heading rule are dropped from the PR template and skills", () => {
    expect(
      /^## What$/m.test(pullRequestTemplateContent),
      ".github/PULL_REQUEST_TEMPLATE.md must not carry a `## What` heading — " +
        "it was dropped; its content now splits between `## User-facing " +
        "changes` and `## System changes`.",
    ).toBe(false);
    for (const [label, content] of [
      [
        "flow-new-feature/references/pr-description-authoring.md",
        prDescriptionAuthoringContent,
      ],
      [
        "flow-product-planning/references/discovery-*.md",
        discoveryCoreAndReferencesContent,
      ],
      [".github/PULL_REQUEST_TEMPLATE.md", pullRequestTemplateContent],
    ] as const) {
      expect(
        content.includes("OMIT THIS HEADING ENTIRELY"),
        `${label} must not carry the old 'OMIT THIS HEADING ENTIRELY' ` +
          "instruction — both outcome sections are now mandatory-with-`none`, " +
          "replacing the omit-when-empty rule. A surviving reference " +
          "reopens the old ambiguity between 'no change' and 'author forgot'.",
      ).toBe(false);
    }
  });

  it(".github/PULL_REQUEST_TEMPLATE.md meets the fix-shaped framing before the demoted '## Why'", () => {
    const lines = pullRequestTemplateContent.split("\n");
    const failingLineIndex = lines.findIndex((line) =>
      line.includes("Failing"),
    );
    const whyHeadingIndex = lines.findIndex((line) =>
      line.startsWith("## Why"),
    );
    expect(
      failingLineIndex,
      ".github/PULL_REQUEST_TEMPLATE.md must mention 'Failing' — the " +
        "fix-shaped framing folded into the `## TLDR` guidance comment.",
    ).toBeGreaterThanOrEqual(0);
    expect(
      failingLineIndex,
      "the `## TLDR` guidance's 'Failing' mention must appear BEFORE the " +
        "demoted `## Why` heading — a hand-author meets the fix-shaped " +
        "requirement before reaching `## Why`. Reordering the template must " +
        "keep this precondition true.",
    ).toBeLessThan(whyHeadingIndex);
  });

  it("flow-pr-review/SKILL.md Step 11a Structure Check names TLDR and System changes", () => {
    expect(
      prReviewContent.includes("**TLDR**"),
      "flow-pr-review/SKILL.md Step 11a's Structure Check list must carry a " +
        "`**TLDR**` bullet — the fifth contract site this PR edits. Dropping " +
        "it silently drops TLDR coverage from the review-time structure " +
        "check.",
    ).toBe(true);
    expect(
      prReviewContent.includes("**System changes**"),
      "flow-pr-review/SKILL.md Step 11a's Structure Check list must carry a " +
        "`**System changes**` bullet. Dropping it silently drops System " +
        "changes coverage from the review-time structure check.",
    ).toBe(true);
  });

  it("flow-pr-review/SKILL.md Step 11 carries the 'Fix mechanism' review-time safety net", () => {
    expect(
      prReviewContent.includes("Fix mechanism"),
      "flow-pr-review/SKILL.md Step 11 must reference 'Fix mechanism' — the " +
        "review-time safety net that flags a fix-shaped PR missing the " +
        "`**Failing:**` / `**Root cause:**` / `**Fix mechanism:**` causal " +
        "contract, or a PR missing `## System changes`, " +
        "as a `suggestion`-severity description finding. Dropping this " +
        "paragraph silently removes the review-time backstop and lets a " +
        "non-compliant fix PR through unflagged.",
    ).toBe(true);
  });

  it("manual-test-rubric.md names the three-tier pyramid's 'lowest faithful layer' principle", () => {
    expect(
      manualTestRubricContent.includes("lowest faithful layer"),
      "manual-test-rubric.md must contain the phrase 'lowest faithful layer' — " +
        "the load-bearing principle of the unit -> HTTP/integration -> browser " +
        "test pyramid: push every assertion to the cheapest tier that can still " +
        "fail honestly. It anchors the 'Automate first' pyramid framing and the " +
        "'Decompose a manual step by layer' section. Renaming the phrase must " +
        "update this lint in the same commit (AGENTS.md anchored-phrase rule).",
    ).toBe(true);
  });

  it("manual-test-rubric.md contains the 'Decompose a manual step by layer' section", () => {
    expect(
      manualTestRubricContent.includes("Decompose a manual step by layer"),
      "manual-test-rubric.md must contain the section heading 'Decompose a " +
        "manual step by layer' — the single source of truth for the layered " +
        "decomposition rule (route a backend/API contract to an integration " +
        "test, reserve the browser tier for assertions only a browser can make, " +
        "split a step that bundles the two). Four sites defer to this phrase by " +
        "reference (flow-new-feature/SKILL.md Step 4b, product-planning " +
        "discovery-instructions.md Step 7, flow-pr-review/SKILL.md Step 8c, " +
        "pr-review references/agent-prompts.md); renaming it must update all " +
        "four sites and this lint in the same commit (AGENTS.md " +
        "anchored-phrase rule).",
    ).toBe(true);
  });

  it("all four consumer sites defer to the rubric's 'Decompose a manual step by layer' section", () => {
    expect(
      newFeatureContent.includes("Decompose a manual step by layer"),
      "flow-new-feature/SKILL.md Step 4b must reference the rubric's 'Decompose a " +
        "manual step by layer' section — the cross-file-deference contract: the " +
        "layered-decomposition rule is anchored once in manual-test-rubric.md " +
        "(the single source of truth), and each authoring site defers to it by " +
        "name rather than inlining the rule body. Dropping the reference here " +
        "silently orphans the requirement. Renaming the section name must update " +
        "all four consumer sites and this lint in the same commit (AGENTS.md " +
        "anchored-phrase rule).",
    ).toBe(true);
    expect(
      discoveryUiContent.includes("Decompose a manual step by layer"),
      "product-planning discovery-ui.md (step 7 UI paragraphs) must reference the " +
        "rubric's 'Decompose a manual step by layer' section — same " +
        "cross-file-deference contract as flow-new-feature/SKILL.md: the rule is " +
        "anchored once in manual-test-rubric.md and deferred to by name here. " +
        "Dropping the reference silently orphans the requirement. Renaming the " +
        "section name must update all four consumer sites and this lint in the " +
        "same commit (AGENTS.md anchored-phrase rule).",
    ).toBe(true);
    expect(
      prReviewContent.includes("Decompose a manual step by layer"),
      "flow-pr-review/SKILL.md Step 8c must reference the rubric's 'Decompose a " +
        "manual step by layer' section — the layered-decomposition " +
        "classification cue routes a backend-contract assertion embedded in a " +
        "browser-flavored step to a Step 11e `Fail (automatable)` conversion " +
        "(integration tier) rather than auto-classifying it browser-only. " +
        "Dropping the reference silently reverts Step 8c to the conflated " +
        "behavior. Renaming the section name must update all four consumer sites " +
        "and this lint in the same commit (AGENTS.md anchored-phrase rule).",
    ).toBe(true);
    expect(
      agentPromptsContent.includes("Decompose a manual step by layer"),
      "pr-review references/agent-prompts.md must reference the rubric's " +
        "'Decompose a manual step by layer' section — the multi-agent test lens " +
        "applies layered decomposition so a conflated backend-contract-plus-" +
        "visual manual step is flagged for an integration test. Dropping the " +
        "reference silently orphans the cue. Renaming the section name must " +
        "update all four consumer sites and this lint in the same commit " +
        "(AGENTS.md anchored-phrase rule).",
    ).toBe(true);
  });

  it("manual-test-rubric.md contains the Guard-strength check section and its load-bearing axis-d question", () => {
    expect(
      manualTestRubricContent.includes("Guard-strength check"),
      "manual-test-rubric.md must contain the 'Guard-strength check' section — " +
        "the (d) axis that complements the (a)–(c) automatability test: a check " +
        "that only fails by reverting the exact diff is a change-detector, not a " +
        "guard. Renaming or removing the section must update this lint in the same " +
        "commit (AGENTS.md anchored-phrase rule).",
    ).toBe(true);
    expect(
      manualTestRubricContent.includes(
        "could this check fail under a plausible regression",
      ),
      "manual-test-rubric.md must contain the phrase 'could this check fail " +
        "under a plausible regression' — the load-bearing question of the (d) " +
        "guard-strength axis that distinguishes a real guard from a change-detector. " +
        "A rename here breaks the conceptual link between the Guard-strength check " +
        "section and the Shallow smells change-detector bullet.",
    ).toBe(true);
  });

  it("manual-test-rubric.md contains the UI wiring behavioral assertion section and change-detector term", () => {
    expect(
      manualTestRubricContent.includes("UI wiring behavioral assertion"),
      "manual-test-rubric.md must contain the 'UI wiring behavioral assertion' " +
        "section heading — the cross-reference target from flow-pr-review/SKILL.md " +
        "Step 11b. Renaming it must update the Step 11b nudge paragraph and this " +
        "lint in the same commit (AGENTS.md anchored-phrase rule).",
    ).toBe(true);
    expect(
      manualTestRubricContent.includes("change-detector"),
      "manual-test-rubric.md must contain the term 'change-detector' — the " +
        "load-bearing concept name for a check that can only fail by reverting the " +
        "exact diff rather than catching a real regression. It appears in both the " +
        "Guard-strength check section and the Shallow smells list.",
    ).toBe(true);
  });

  it("flow-pr-review/SKILL.md Step 11b references the rubric's 'UI wiring behavioral assertion' section", () => {
    expect(
      prReviewContent.includes("UI wiring behavioral assertion"),
      "flow-pr-review/SKILL.md Step 11b must reference the rubric's 'UI wiring " +
        "behavioral assertion' section — the cross-file-deference contract: the " +
        "rule that import-presence-grep-only Test Steps on wiring changes are " +
        "under-tested is anchored once in manual-test-rubric.md and deferred to " +
        "by name in Step 11b. Dropping the reference silently orphans the nudge. " +
        "Renaming the section name must update this lint in the same commit " +
        "(AGENTS.md anchored-phrase rule).",
    ).toBe(true);
  });

  it("manual-test-rubric.md contains the SUBJECTIVE marker contract", () => {
    expect(
      manualTestRubricContent.includes("SUBJECTIVE: "),
      "manual-test-rubric.md must contain the literal `SUBJECTIVE: ` marker " +
        "string (uppercase, colon, single space) — the single source of truth " +
        "for the subjective-approval contract: a non-trivial artifact-less UI " +
        "appearance change must author one `SUBJECTIVE: `-prefixed Test Step per " +
        "facet (an artifact-referencing PR with a `## Visual Spec` authors " +
        "exactly one overall sign-off instead) that the agent can never tick. " +
        "Six sites defer to this marker " +
        "(flow-new-feature/SKILL.md Step 4b, product-planning discovery-instructions.md " +
        "Step 7, flow-pr-review/SKILL.md Step 8c + Step 11, pr-review " +
        "references/agent-prompts.md, AGENTS.md, templates/references/verification.md); " +
        "the byte-exact `SUBJECTIVE: ` string is the cross-file contract — " +
        "renaming it must update all sites and this lint in the same commit " +
        "(AGENTS.md anchored-phrase rule).",
    ).toBe(true);
  });

  it("all consumer sites carry the SUBJECTIVE marker contract", () => {
    expect(
      discoveryInstructionsContent.includes("SUBJECTIVE: "),
      "product-planning discovery-instructions.md Step 7 must reference the " +
        "literal `SUBJECTIVE: ` marker — the authoring site emits one " +
        "`SUBJECTIVE: `-prefixed step per UI facet for artifact-less changes " +
        "(exactly one overall sign-off for artifact-referencing PRs whose plan " +
        "carries `## Visual Spec`), deferring to " +
        "manual-test-rubric.md ('Subjective checks') by name. Dropping it " +
        "silently orphans the requirement.",
    ).toBe(true);
    expect(
      newFeatureContent.includes("SUBJECTIVE: "),
      "flow-new-feature/SKILL.md Step 4b must reference the literal `SUBJECTIVE: ` " +
        "marker — same cross-file-deference contract as discovery-instructions.md.",
    ).toBe(true);
    expect(
      prReviewContent.includes("SUBJECTIVE: "),
      "flow-pr-review/SKILL.md must reference the literal `SUBJECTIVE: ` marker — " +
        "Step 8c classifies a `SUBJECTIVE: ` item as never-runnable (never " +
        "ticked, prose-promoted, or browser-validated) and Step 11 flags a " +
        "non-trivial UI PR with none. Dropping it reverts both behaviors.",
    ).toBe(true);
    expect(
      agentPromptsContent.includes("SUBJECTIVE: "),
      "pr-review references/agent-prompts.md must reference the literal " +
        "`SUBJECTIVE: ` marker — the test lens must not flag a never-automatable " +
        "`SUBJECTIVE: ` item for conversion to an automated check.",
    ).toBe(true);
    expect(
      agentsContent.includes("SUBJECTIVE: "),
      "AGENTS.md `## Output style` must reference the literal `SUBJECTIVE: ` " +
        "marker — the lean bullet names the rule and defers to the rubric.",
    ).toBe(true);
    expect(
      agentsTemplateRefVerificationContent.includes("SUBJECTIVE: "),
      "templates/references/verification.md must reference the literal `SUBJECTIVE: ` " +
        "marker — the full bar carries the per-facet rule, the marker contract, " +
        "and the never-tick / flag-if-absent consequence, deferring to the " +
        "rubric by name.",
    ).toBe(true);
  });

  it("manual-test-rubric.md contains the DECISION and Browser label contracts", () => {
    for (const label of ["DECISION: ", "Browser: ", "After merge: "]) {
      expect(
        manualTestRubricContent.includes(label),
        `manual-test-rubric.md must contain the literal \`${label}\` label — ` +
          "bin/lib/test-steps-parse.ts classifies checklist items by this " +
          "byte-exact prefix and bin/flow-inject-evidence.ts refuses to tick " +
          "`DECISION: `; renaming it must update the rubric, the parser, and " +
          "this lint in the same commit.",
      ).toBe(true);
    }
    for (const heading of [
      "#### Decision checks",
      "##### Behaviour checks: the Browser: shape",
      "##### Split rule: a taste item holds only taste",
      "##### Every SUBJECTIVE item carries a screenshot",
    ]) {
      expect(
        manualTestRubricContent.includes(`\n${heading}\n`),
        `manual-test-rubric.md must keep the '${heading}' heading — the ` +
          "authoring sites point at it by name.",
      ).toBe(true);
    }
    expect(
      manualTestRubricContent.includes("for each `- [ ]` item below"),
      "the authoring-rubric marker must not contain a literal unchecked box — " +
        "a plain text search over PR bodies counts it as an open item.",
    ).toBe(false);
  });

  it("every authoring site carries the two labels, the Browser: shape and the lint", () => {
    const sites: [string, string][] = [
      ["flow-new-feature/SKILL.md", newFeatureContent],
      ["pr-description-authoring.md", prDescriptionAuthoringContent],
      ["discovery-instructions.md", discoveryInstructionsContent],
    ];
    for (const [name, content] of sites) {
      for (const literal of ["SUBJECTIVE: ", "DECISION: ", "Browser: "]) {
        expect(
          content.includes(literal),
          `${name} must name the literal \`${literal}\` label — the authoring ` +
            "sites mirror manual-test-rubric.md's two human-only labels and the " +
            "browser-behaviour shape.",
        ).toBe(true);
      }
    }
    for (const [name, content] of sites.slice(1)) {
      expect(
        content.includes(
          "flow-test-steps-lint --body-file .flow-tmp/pr-description-draft.md --phase authoring",
        ),
        `${name} must run the authoring lint on the saved draft.`,
      ).toBe(true);
      expect(
        content.includes("command -v flow-test-steps-lint"),
        `${name} must degrade to a named skip when the helper is absent.`,
      ).toBe(true);
    }
    for (const [name, content] of [
      ...sites,
      ["PULL_REQUEST_TEMPLATE.md", pullRequestTemplateContent] as [
        string,
        string,
      ],
    ]) {
      expect(
        content.includes("for each `- [ ]` item below"),
        `${name}: the authoring-rubric marker must not contain a literal unchecked box.`,
      ).toBe(false);
    }
  });

  it("the `SUBJECTIVE: confirm` literal and the per-item checkbox marker never reappear repo-wide", () => {
    const roots = ["skills", ".github"];
    const files: string[] = [];
    for (const root of roots) {
      const rootPath = path.resolve(HERE, "..", root);
      if (!fs.existsSync(rootPath)) continue;
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.name.endsWith(".md")) files.push(full);
        }
      };
      walk(rootPath);
    }
    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      expect(
        text.includes("SUBJECTIVE: confirm"),
        `${file}: 'SUBJECTIVE: confirm' migrated to 'DECISION: ' — this literal must not reappear.`,
      ).toBe(false);
      expect(
        text.includes("for each `- [ ]` item below"),
        `${file}: must not contain a literal unchecked-box marker.`,
      ).toBe(false);
    }
  });

  it("review Step 8c.iii runs flow-ui-preflight, takes --browser-items, and never pre-decides a browser outcome", () => {
    const start = prReviewContent.indexOf("### 8c.iii.");
    const end = prReviewContent.indexOf("### 8c.i. ");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const section = prReviewContent.slice(start, end);
    expect(section).toContain("flow-ui-preflight");
    expect(section).toContain(
      "no browser item's outcome may be decided before 8c.iii runs",
    );
    expect(section).toContain("ONLY readiness verdict");
    expect(prReviewContent).toContain("--browser-items");
    expect(prReviewContent).toContain("browser-not-attempted");
    expect(prReviewContent).not.toContain(
      "inside the already-exempt Fix-Applier surface",
    );
    expect(uiValidationEvidenceContent).toContain("\n## Headless fallback\n");
  });

  it("pipeline Step 9 carries a non-terminal browser-retry row: auto-redrive marker, pending phase, no browser reap", () => {
    const pipelineContent = readPipelineSkillCorpus();
    const row = pipelineContent
      .split("\n")
      .find((l) => l.startsWith("| `browser-retry` | **Non-terminal**"));
    expect(row, "Step 9 table must carry the browser-retry row").toBeDefined();
    expect(row).toContain("browser-auto-redrive");
    expect(row).toContain("--browser-items");
    expect(row).toContain("browser-retry-pending");
    expect(row).not.toContain("flow-browser-teardown --reap");
    // Skill split (Task 5): the quick-reference phase list this used to pin
    // was deleted — the pending-phase set is owned by PENDING_PHASES in
    // bin/lib/state.ts (bin/lib/state.test.ts), and the dispatch row for
    // step 9 now names the pause phase.
    const step9 = parseDispatchTable(readPipelineSkillCore()).find((r) =>
      r.step.startsWith("9 "),
    );
    expect(step9?.phases).toContain("browser-retry-pending");
    expect(pipelineContent).toContain(
      "Never decide a Step 8c outcome before Step 8c",
    );
  });

  it("review routes the three browser item kinds and never relabels an undriven check", () => {
    for (const heading of [
      "## Three item kinds, one spawn",
      "## Capture-only evidence for SUBJECTIVE items",
    ]) {
      expect(uiValidationEvidenceContent.includes(`\n${heading}\n`)).toBe(true);
    }
    expect(uiValidationEvidenceContent).toContain("browser-unavailable");
    expect(uiValidationEvidenceContent).toContain("--no-tick --image");
    for (const literal of ["DECISION: ", "Browser: ", "MODE: items"]) {
      expect(
        prReviewContent.includes(literal),
        `flow-pr-review/SKILL.md must name \`${literal}\` in Step 8c / 8c.iii.`,
      ).toBe(true);
    }
    expect(agentPromptsContent).toContain("MODE: items");
    expect(agentPromptsContent).toContain("DECISION: ");
  });

  it("the lint is wired into review and the supervisor surfaces per-item screenshots", () => {
    expect(manualTestRubricContent.includes("\n## Mechanical lint\n")).toBe(
      true,
    );
    for (const code of [
      "generic-suite",
      "presence-only",
      "subjective-mixed",
      "subjective-no-image",
      "subjective-missing-view",
      "ticked-no-evidence",
      "post-merge-step",
      "install-dependent-step",
      "human-only-ticked",
    ]) {
      expect(
        manualTestRubricContent.includes(`\`${code}\``),
        `manual-test-rubric.md '## Mechanical lint' must map the '${code}' ` +
          "lint code (bin/lib/test-steps-parse.ts LintCode) to a review action.",
      ).toBe(true);
    }
    expect(prReviewContent).toContain(
      "flow-test-steps-lint --body-file .flow-tmp/body.md --phase review",
    );
    expect(prReviewContent).toContain("## Mechanical lint");
    expect(
      content.split(".item_results[]?").length - 1,
      "both 'Surface UI screenshots' recipes must read item_results[] first.",
    ).toBeGreaterThanOrEqual(2);
    expect(content).toContain(".ui_screenshots[]?");
    expect(
      content.includes('startswith("screenshots_")'),
      "the gated branch must print a line when a screenshots_* skip fired.",
    ).toBe(true);
  });

  it("redirect-handling.md requires a gate override to be fresh, unambiguous, and in-context", () => {
    expect(
      redirectHandlingContent.includes("## Gate override"),
      "redirect-handling.md must contain a '## Gate override' section.",
    ).toBe(true);
    expect(
      // Collapse whitespace — the phrase can wrap across a line break.
      redirectHandlingContent
        .replace(/\s+/g, " ")
        .includes("fresh, unambiguous, and in-context"),
      "redirect-handling.md must contain the phrase 'fresh, unambiguous, and " +
        "in-context' — the three-part bar a gate override must clear.",
    ).toBe(true);
  });

  it("redirect-handling.md documents a live re-query before the override decision", () => {
    expect(
      redirectHandlingContent.includes("Re-query the live gate"),
      "redirect-handling.md must contain the phrase 'Re-query the live " +
        "gate' in its Gate override section — the anchor for the live-" +
        "gate-decide re-query step 0 that runs before the override decision.",
    ).toBe(true);
  });

  it("flow-pipeline SKILL.md + redirect-handling.md pin the genuinely-ambiguous list ('cool', 'thanks', 'next')", () => {
    // The softened "unambiguous" test refuses ONLY inputs that aren't about
    // merging at all — anchored on the three-word list "cool", "thanks",
    // "next". Without this lint a future edit could silently drop the list
    // from either file (re-tightening the carve-out into a refuse-bare-
    // "merge" stance, or losing the carve-out's failure case), drifting the
    // two surfaces out of lock-step. PR #221.
    expect(
      content.includes('"cool", "thanks", "next"'),
      "flow-pipeline SKILL.md step 9 must contain the genuinely-ambiguous " +
        'list \'"cool", "thanks", "next"\' verbatim — the anchor for the ' +
        "softened 'unambiguous' test's failure case (inputs that aren't " +
        "about merging at all).",
    ).toBe(true);
    expect(
      redirectHandlingContent.includes('"cool", "thanks", "next"'),
      "redirect-handling.md 'Gate override' section must contain the " +
        'genuinely-ambiguous list \'"cool", "thanks", "next"\' verbatim — ' +
        "the sibling anchor on the references-doc side; both files must " +
        "carry the list or they drift out of lock-step.",
    ).toBe(true);
  });

  it("flow-pipeline SKILL.md + redirect-handling.md pin the merge-vocabulary qualifiers ('ship it', 'lgtm')", () => {
    // The softened "unambiguous" test ACCEPTS bare merge-vocabulary — "merge",
    // "ship it", "lgtm" — as sufficient to fire the AskUserQuestion form.
    // Anchoring on "ship it" + "lgtm" (both present verbatim in both files)
    // pins the carve-out's accepted-inputs side. A future edit that drops
    // these qualifiers from either file would silently re-tighten the test
    // back to a refuse-bare-"merge" stance. PR #221.
    expect(
      content.includes('"ship it"') && content.includes('"lgtm"'),
      "flow-pipeline SKILL.md step 9 must contain the merge-vocabulary " +
        "qualifiers '\"ship it\"' and '\"lgtm\"' verbatim — the anchors for " +
        "the softened 'unambiguous' test's accepted-inputs side.",
    ).toBe(true);
    expect(
      redirectHandlingContent.includes('"ship it"') &&
        redirectHandlingContent.includes('"lgtm"'),
      "redirect-handling.md 'Gate override' section must contain the " +
        "merge-vocabulary qualifiers '\"ship it\"' and '\"lgtm\"' verbatim — " +
        "the sibling anchors on the references-doc side; both files must " +
        "carry the qualifiers or they drift out of lock-step.",
    ).toBe(true);
  });

  it(".claude/rules/flow-supervisor-contracts.md auto-merge exemption excludes a gated verdict", () => {
    expect(
      rulesNorm.includes("does **not** extend to a `gated` verdict"),
      ".claude/rules/flow-supervisor-contracts.md's auto-merge exemption bullet must state the exemption " +
        "'does **not** extend to a `gated` verdict' so the squash-merge " +
        "authority is scoped to the auto-merge verdict only.",
    ).toBe(true);
  });

  it(".claude/rules/flow-supervisor-contracts.md names the step 9 gate-override AskUserQuestion exemption", () => {
    expect(
      rulesNorm.includes(
        "AskUserQuestion exemption: `/flow-pipeline` step 9 gate-override",
      ),
      ".claude/rules/flow-supervisor-contracts.md '## Don'ts' must carry a named 'AskUserQuestion exemption: " +
        "`/flow-pipeline` step 9 gate-override' bullet — the second authorised " +
        "AskUserQuestion site, documented bidirectionally with SKILL.md.",
    ).toBe(true);
  });
});

describe("/flow-coder interactive-redirect caller anchor", () => {
  // The supervisor routing a user's free-form code-change redirect through
  // /flow-coder is the fourth /flow-coder caller, distinct from the three step-N
  // callers the extractCallers symmetry lint counts. That caller has no
  // `<skill> step N` token (the routing happens in the /flow-pipeline
  // supervisor, filtered by extractCallers), so the lockstep count lint
  // can't see it. This block anchors on the shared literal phrase
  // 'interactive code-change redirect' so a one-sided edit — adding the
  // routing to one doc but not the rest — fails fast naming the divergent
  // file. The five docs that must all carry the phrase (co-located with a
  // /flow-coder mention) are: flow-pipeline/SKILL.md (Mid-flight section +
  // exemption #6), its redirect-handling.md reference, AGENTS.md's /flow-coder
  // exemption bullet, flow-coder/SKILL.md, and the repo-root
  // references/exemption-contracts.md /flow-coder section.
  const ANCHOR = "interactive code-change redirect";

  it.each([
    ["flow-pipeline/SKILL.md", content],
    ["flow-pipeline/references/redirect-handling.md", redirectHandlingContent],
    [".claude/rules/flow-supervisor-contracts.md", supervisorRulesContent],
    ["flow-coder/SKILL.md", coderContent],
    ["references/exemption-contracts.md", exemptionContractsContent],
  ])(
    "%s carries the 'interactive code-change redirect' anchor phrase",
    (label, docContent) => {
      const anchorIdx = docContent.indexOf(ANCHOR);
      // Co-location check: a /flow-coder mention must appear within a bounded
      // window around the anchor, so the "next to a /flow-coder mention"
      // invariant the failure message promises is actually enforced — a
      // relocated phrase severed from its /flow-coder context fails here.
      const WINDOW = 400;
      const near =
        anchorIdx !== -1 &&
        docContent
          .slice(
            Math.max(0, anchorIdx - WINDOW),
            anchorIdx + ANCHOR.length + WINDOW,
          )
          .includes("/flow-coder");
      expect(
        near,
        `${label} must contain the literal '${ANCHOR}' phrase next to a /flow-coder ` +
          `mention (within ${WINDOW} chars). This is the fourth /flow-coder caller ` +
          `(the /flow-pipeline supervisor routing a user's free-form ` +
          `code-change redirect through /flow-coder) and is documented across all ` +
          `five docs in lockstep — a missing or relocated phrase here means a ` +
          `one-sided edit drifted ${label} out of sync with the others.`,
      ).toBe(true);
    },
  );
});

describe("browser-driven UI-validation structural anchors", () => {
  // Anchors the UI-validation feature's prose wiring so a doc rename can't
  // silently drift away from what the helper (bin/flow-ui-validate.ts) and
  // the skill prose contract on. Each phrase below is the EXACT string the
  // corresponding doc carries; renaming the phrase requires updating this
  // assertion in the same commit.

  it("flow-pipeline SKILL.md Step 6 documents the Automated UI-smoke pass", () => {
    // Step 6 (verifying) now invokes /flow-verify inline, which itself wires
    // the LLM-free flow-ui-validate helper + the MCP probe → --mcp-absent
    // fallback → loud-skip relay → ok:false fix-loop routing (verify
    // SKILL.md is the one canonical site now that the pass runs in-process
    // rather than crossing an isolation boundary). NOT a new ## Step
    // heading (the 12-step count is asserted above).
    expect(
      content.includes("Automated UI-smoke pass."),
      "flow-pipeline SKILL.md Step 6 must document the 'Automated UI-smoke " +
        "pass'. It is the supervisor-side contract for the browser-validation " +
        "capability; /flow-verify SKILL.md and the rubric reference it.",
    ).toBe(true);
  });

  it("verify SKILL.md documents the adaptive noise filter", () => {
    // When an ok:false flags benign noise unrelated to the diff, the agent
    // adds the substring to the manifest's ignore*Patterns and COMMITS that
    // change (lands in the PR diff) instead of burning a fix-loop attempt.
    // Now the one canonical site (flow-pipeline SKILL.md defers to
    // /flow-verify's own in-process report instead of mirroring this prose).
    expect(
      verifyContent.includes("Adaptive noise filter:") &&
        verifyContent.includes(
          "add the substring to the manifest's `ignoreRequestPatterns`",
        ),
      "verify SKILL.md must document the 'Adaptive noise " +
        "filter' (add benign-noise substring to ignoreRequestPatterns + " +
        "commit the manifest change, don't fix-loop on it).",
    ).toBe(true);
  });

  it("flow-pipeline SKILL.md Step 8 points to /flow-pr-review Step 8c visual pass", () => {
    expect(
      content.includes(
        "subjective visual-appearance pass against the browser-validation capability",
      ),
      "flow-pipeline SKILL.md Step 8 must point to the Step 8c visual " +
        "pass so the reviewing-phase wiring is discoverable.",
    ).toBe(true);
  });

  it("verify SKILL.md documents the Optional UI-smoke pass", () => {
    // /flow-verify runs flow-ui-validate alongside flow-pre-commit; the MCP probe,
    // --mcp-absent fallback, loud-nudge relay, and ok:false fix-loop routing
    // live here. Mirrors flow-pipeline Step 6.
    expect(
      verifyContent.includes("Optional UI-smoke pass"),
      "verify SKILL.md must document the 'Optional UI-smoke pass'.",
    ).toBe(true);
    expect(
      verifyContent.includes("flow-ui-validate"),
      "verify SKILL.md must name the 'flow-ui-validate' helper.",
    ).toBe(true);
  });

  it("manual-test-rubric.md adds the enumerated visual-appearance category", () => {
    // The new visual-appearance category + the automatable reclassification
    // are what flip browser-observable checks from genuinely-manual to
    // runnable; /flow-pr-review SKILL.md Step 8c and report-template.md reference
    // the 'visual-appearance' rubric category by name.
    expect(
      manualTestRubricContent.includes(
        "Enumerated visual-appearance assertions",
      ),
      "manual-test-rubric.md must contain the 'Enumerated visual-appearance " +
        "assertions' category heading.",
    ).toBe(true);
    expect(
      manualTestRubricContent.includes(
        "Automatable via the browser-validation capability",
      ),
      "manual-test-rubric.md must reclassify browser-observable checks as " +
        "'Automatable via the browser-validation capability'.",
    ).toBe(true);
  });

  it("manual-test-rubric.md adds the browser-flakiness caveat", () => {
    expect(
      manualTestRubricContent.includes("Caveat: browser-validation flakiness"),
      "manual-test-rubric.md must contain the 'Caveat: browser-validation " +
        "flakiness' caveat (gate on a11y snapshot + wait_for; screenshots " +
        "are evidence-not-gate).",
    ).toBe(true);
  });

  it("manual-test-rubric.md adds the durable-test-precedence note", () => {
    expect(
      manualTestRubricContent.includes("Durable-test precedence"),
      "manual-test-rubric.md must contain the 'Durable-test precedence' note " +
        "(prefer Playwright/vitest for permanent guards; MCP for live + visual).",
    ).toBe(true);
  });

  it("manual-test-rubric.md pins the local-and-reversible boundary phrase", () => {
    expect(
      manualTestRubricContent.includes("local and reversible"),
      "manual-test-rubric.md must contain the canonical boundary phrase 'local " +
        "and reversible' — a Test Step whose only unmet preconditions are local " +
        "and reversible is RUNNABLE, not manual. This is the single source of " +
        "truth the SKILL surfaces; dropping the phrase unmoors the whole " +
        "self-satisfy-preconditions contract from its anchor.",
    ).toBe(true);
  });

  it("manual-test-rubric.md pins the probe-then-attempt fallback language", () => {
    expect(
      manualTestRubricContent.includes("Probe-then-attempt"),
      "manual-test-rubric.md must contain 'Probe-then-attempt' — when unsure a " +
        "local dependency is running, probe, attempt to start it, and only fall " +
        "back to manual after a genuine attempt fails. Dropping it lets agents " +
        "pre-label local-stack steps manual without trying.",
    ).toBe(true);
    expect(
      manualTestRubricContent.includes("outside the agent's control"),
      "manual-test-rubric.md must state the fallback trigger as a failure 'outside " +
        "the agent's control' — the bar for leaving an item manual after a genuine " +
        "start attempt. Without this phrase the fallback has no anchored trigger.",
    ).toBe(true);
  });

  it("manual-test-rubric.md pins the guardrail-preservation clause", () => {
    expect(
      manualTestRubricContent.includes(
        "This boundary does NOT loosen any guardrail",
      ),
      "manual-test-rubric.md must keep the guardrail-preservation clause " +
        "('This boundary does NOT loosen any guardrail on external, destructive, " +
        "or irreversible actions') so the local-and-reversible boundary can never " +
        "be read as license over prod writes, destructive ops, the " +
        ".github/workflows/* approval gate, or real secrets.",
    ).toBe(true);
  });

  it("references/ui-validation-evidence.md documents the browser-item runnable bucket", () => {
    // Step 8c's full runnable-bucket procedure moved out of flow-pr-review/SKILL.md
    // (line-budget extraction) into references/ui-validation-evidence.md; the
    // canonical 'Browser-item runnable bucket' detail now lives there, and
    // Step 8c carries only a concise pointer to it.
    expect(
      uiValidationEvidenceContent.includes("Browser-item runnable bucket"),
      "references/ui-validation-evidence.md must document the 'Browser-item " +
        "runnable bucket' path for visual-appearance items.",
    ).toBe(true);
    expect(
      prReviewContent.includes("references/ui-validation-evidence.md"),
      "pr-review SKILL.md Step 8c must point to " +
        "references/ui-validation-evidence.md for the extracted detail.",
    ).toBe(true);
  });

  it("report-template.md documents the visual-appearance evidence rows", () => {
    expect(
      reportTemplateContent.includes("For a ticked **visual-appearance** item"),
      "report-template.md must document the visual-appearance evidence rows " +
        "(a11y-snapshot primary, screenshot embedded and named in the evidence block).",
    ).toBe(true);
  });

  it("ui-ux SKILL.md adds the snapshot/screenshot evaluation entry point", () => {
    expect(
      uiUxContent.includes("Evaluate from a captured snapshot/screenshot"),
      "ui-ux SKILL.md must contain the 'Evaluate from a captured " +
        "snapshot/screenshot' step — the entry point /flow-pr-review Step 8c invokes.",
    ).toBe(true);
  });

  it("templates/rules/ui-validation.md documents the ui-validation.json onboarding", () => {
    expect(
      agentsTemplateUiRulesContent.includes(
        "three-ingredient new-repo onboarding",
      ),
      "templates/rules/ui-validation.md must document the 'three-ingredient " +
        "new-repo onboarding' for UI validation.",
    ).toBe(true);
    expect(
      agentsTemplateUiRulesContent.includes("ui-validation.json"),
      "templates/rules/ui-validation.md must reference 'ui-validation.json'.",
    ).toBe(true);
  });

  it("templates/rules/ui-validation.md's paths: frontmatter has a glob for every flow-ui-validate UI_EXTENSIONS entry", () => {
    // Parity guard: flow-ui-validate.ts's UI_EXTENSIONS is the source of
    // truth for what counts as a UI file; this rule's `paths:` frontmatter
    // must mirror it, or the consumer rule silently stops loading on a
    // surface flow-ui-validate already treats as UI.
    const frontmatterMatch = agentsTemplateUiRulesContent.match(
      /^---\npaths:\s*\n\s*\[([\s\S]*?)\]\n---/,
    );
    expect(
      frontmatterMatch !== null,
      "templates/rules/ui-validation.md must have a parseable `paths:` " +
        "frontmatter array.",
    ).toBe(true);
    const pathsBlock = frontmatterMatch ? frontmatterMatch[1] : "";
    const globs = Array.from(pathsBlock.matchAll(/"([^"]+)"/g)).map(
      (m) => m[1],
    );
    for (const ext of UI_EXTENSIONS) {
      const expectedGlob = `**/*${ext}`;
      expect(
        globs.includes(expectedGlob),
        `templates/rules/ui-validation.md's 'paths:' frontmatter is missing ` +
          `'${expectedGlob}' for UI_EXTENSIONS entry '${ext}' (bin/flow-ui-validate.ts). ` +
          `Add the missing glob to templates/rules/ui-validation.md's 'paths:' ` +
          `frontmatter so the consumer rule loads on every surface ` +
          `flow-ui-validate already treats as UI.`,
      ).toBe(true);
    }
  });

  it("every templates/rules/*.md paths: glob matches at least one representative path (picomatch)", () => {
    const rulesDir = path.resolve(HERE, "..", "templates/rules");
    const ruleFiles = fs.readdirSync(rulesDir).filter((f) => f.endsWith(".md"));
    const fixtures = [
      ...UI_EXTENSIONS.map((ext) => `src/App${ext}`),
      "src/routes/+page.svelte",
      "src/lib/components/Button.svelte",
      "src/store.svelte.ts",
      "src/store.svelte.js",
      ".flow/ui-validation.json",
      ".flow/design/foundation.md",
      // Generic, non-UI fixtures so a future non-UI rule file's paths:
      // glob has something to match against — this list is deliberately
      // UI-heavy today because every existing templates/rules/*.md rule is
      // UI-scoped; extend it (never remove) when a new rule targets a
      // different surface.
      "src/index.ts",
      "README.md",
      "package.json",
    ];
    for (const file of ruleFiles) {
      const content = fs.readFileSync(path.join(rulesDir, file), "utf8");
      const frontmatterMatch = content.match(
        /^---\npaths:\s*\n\s*\[([\s\S]*?)\]\n---/,
      );
      expect(
        frontmatterMatch !== null,
        `templates/rules/${file} must have a parseable \`paths:\` frontmatter array.`,
      ).toBe(true);
      const pathsBlock = frontmatterMatch ? frontmatterMatch[1] : "";
      const globs = Array.from(pathsBlock.matchAll(/"([^"]+)"/g)).map(
        (m) => m[1],
      );
      for (const glob of globs) {
        const isMatch = picomatch(glob);
        expect(
          fixtures.some((p) => isMatch(p)),
          `'${glob}' in templates/rules/${file} matches none of the ` +
            "representative fixture paths — typo'd glob? A rule whose " +
            "paths: never matches silently never loads. If this rule " +
            "targets a surface not yet represented above, extend the " +
            "`fixtures` array in this test with a representative path " +
            "rather than assuming the glob is wrong.",
        ).toBe(true);
      }
    }
  });

  it("templates/rules/ui-validation.md documents the ignoreRequestPatterns noise field", () => {
    // The optional ignore*Patterns substring lists suppress benign browser
    // noise (canonically the favicon 404) before a route's ok is computed;
    // the manifest field reference must name them.
    expect(
      agentsTemplateUiRulesContent.includes("ignoreRequestPatterns"),
      "templates/rules/ui-validation.md must reference 'ignoreRequestPatterns' in " +
        "the ui-validation manifest field reference.",
    ).toBe(true);
  });

  it("guards the secret-value guardrail phrase across the bootstrap doc sites", () => {
    // The bootstrap can auto-write a manifest, so the "names/config only,
    // never a secret VALUE" boundary must be stated at every site that
    // documents the manifest's provenance. Anchor on a stable single-line
    // substring present in the helper doc comment, the schema doc comment,
    // and the onboarding template.
    const guardrailAnchor = "never a secret value";
    expect(
      flowUiValidateContent.includes(guardrailAnchor),
      "bin/flow-ui-validate.ts doc comment must state the secret-value " +
        "guardrail (anchor: '" +
        guardrailAnchor +
        "').",
    ).toBe(true);
    expect(
      uiValidationSchemaContent.includes(guardrailAnchor),
      "bin/lib/ui-validation-schema.ts doc comment must state the " +
        "secret-value guardrail (anchor: '" +
        guardrailAnchor +
        "').",
    ).toBe(true);
    expect(
      agentsTemplateUiRulesContent.includes(guardrailAnchor),
      "templates/rules/ui-validation.md must state the secret-value guardrail " +
        "(anchor: '" +
        guardrailAnchor +
        "').",
    ).toBe(true);
  });

  it("guards the self-improving-manifest persist-back instruction across doc sites", () => {
    // The CRITICAL persist-back instruction (the agent commits on-the-fly
    // launch adaptations back into .flow/ui-validation.json) must survive at
    // the prose sites that document it so it can't be silently dropped from
    // any one of them. Anchor on a stable single-line substring written into
    // every site. flow-pipeline/SKILL.md no longer duplicates this prose —
    // /flow-verify now runs the UI-smoke pass in-process (not an isolated
    // subagent), so its own SKILL.md is the one canonical site instead of a
    // cross-isolation-boundary mirror.
    const anchor = "persists the launch adaptation back into";
    expect(
      agentsTemplateUiRulesContent.includes(anchor),
      "templates/rules/ui-validation.md must document the self-improving-manifest " +
        "persist-back instruction (anchor: '" +
        anchor +
        "').",
    ).toBe(true);
    expect(
      verifyContent.includes(anchor),
      "flow-verify/SKILL.md must document the self-improving-manifest " +
        "persist-back instruction (anchor: '" +
        anchor +
        "').",
    ).toBe(true);
    expect(
      uiValidationEvidenceContent.includes(anchor),
      "references/ui-validation-evidence.md must document the " +
        "self-improving-manifest persist-back instruction (anchor: '" +
        anchor +
        "').",
    ).toBe(true);
    expect(
      uiSmokePassContent.includes(anchor),
      "flow-pipeline/references/ui-smoke-pass.md must document the " +
        "self-improving-manifest persist-back instruction (anchor: '" +
        anchor +
        "').",
    ).toBe(true);
  });

  it("flow-pipeline/references/ui-smoke-pass.md holds the shared gate-time procedure", () => {
    // The gate-time UI-smoke procedure was de-duplicated out of
    // flow-pipeline SKILL.md Step 6 AND flow-verify/SKILL.md into one shared
    // references/ file both consumers cite (issue #318). The canonical
    // long-form drive-MCP sentence now lives ONLY here; both SKILLs keep a
    // concise pointer. Guard the body's presence in the shared file and the
    // pointer link from each consumer.
    const driveMcpSentence =
      "`navigate_page` → `wait_for` → `take_snapshot` → " +
      "`list_console_messages`";
    expect(
      uiSmokePassContent.includes(driveMcpSentence),
      "ui-smoke-pass.md must carry the canonical drive-MCP-per-route " +
        "sentence (the de-duplicated procedure body).",
    ).toBe(true);
    expect(
      content.includes("references/ui-smoke-pass.md"),
      "flow-pipeline SKILL.md Step 6 must point to " +
        "references/ui-smoke-pass.md for the shared procedure.",
    ).toBe(true);
    expect(
      verifyContent.includes("flow-pipeline/references/ui-smoke-pass.md"),
      "verify SKILL.md must point to the shared " +
        "flow-pipeline/references/ui-smoke-pass.md procedure.",
    ).toBe(true);
    // Anti-drift: the long-form drive-MCP sentence must survive in exactly
    // one file under skills/ — the shared reference, not a re-introduced
    // copy in either citing SKILL.
    const copiesUnderSkills = [
      content,
      verifyContent,
      uiValidationEvidenceContent,
      uiDriverInstructionsContent,
    ].filter((c) => c.includes(driveMcpSentence)).length;
    expect(
      copiesUnderSkills,
      "the long-form drive-MCP sentence must not be duplicated back into a " +
        "citing SKILL (it lives only in ui-smoke-pass.md).",
    ).toBe(0);
  });

  it("references/ui-validation-evidence.md documents the screenshot save-path cascade", () => {
    // The worktree may not be an MCP workspace root, so take_screenshot into
    // it can be sandbox-denied; the worktree -> session-cwd -> skip cascade
    // (a11y snapshot is the gate, screenshots evidence) moved with the rest of
    // the Step 8c detail into references/ui-validation-evidence.md.
    expect(
      uiValidationEvidenceContent.includes("Screenshot save-path cascade"),
      "references/ui-validation-evidence.md must document the 'Screenshot " +
        "save-path cascade' for screenshot evidence.",
    ).toBe(true);
  });

  it("browser-teardown contract is anchored across both teardown sections and the supervisor cleanup checkpoint", () => {
    // The browser-teardown contract (close the per-pipeline isolated MCP
    // page, symmetric with the existing dev-server teardown) lives in a
    // "## Teardown (servers and browser, symmetric)" section in BOTH
    // browser-pass reference files, and the flow-pipeline supervisor's
    // "# Resource cleanup" checkpoint plus the pr-review Step 8c.iii pointer
    // cite that teardown by the bare literal "Teardown". flow-md-validate
    // can't catch a prose heading rename, so pin the heading text + the
    // citing checkpoint here so the cross-reference can't rot silently.
    const teardownHeading = "## Teardown (servers and browser, symmetric)";
    expect(
      uiSmokePassContent.includes(teardownHeading),
      "ui-smoke-pass.md must carry the '" +
        teardownHeading +
        "' section (browser teardown symmetric with the server teardown).",
    ).toBe(true);
    expect(
      uiValidationEvidenceContent.includes(teardownHeading),
      "ui-validation-evidence.md must carry the '" +
        teardownHeading +
        "' section so the supervisor cleanup checkpoint's prose cite resolves.",
    ).toBe(true);
    expect(
      content.includes("# Resource cleanup (before any terminal state)"),
      "flow-pipeline SKILL.md must carry the '# Resource cleanup (before any " +
        "terminal state)' checkpoint tying the per-pass teardown sections to " +
        "the terminal-state contract.",
    ).toBe(true);

    // The process-level teardown (SIGTERMing the session's own
    // chrome-devtools-mcp server so its shutdown() reaps the Chrome
    // subprocess) is a distinct mechanism from the page/context cleanup
    // above — pin the literal helper name at all three wired prose
    // surfaces so a future prose edit can't silently drop it.
    expect(
      content.includes("flow-browser-teardown"),
      "flow-pipeline SKILL.md must name 'flow-browser-teardown' in the " +
        "supervisor cleanup checkpoint.",
    ).toBe(true);

    // Section-scoped: a bare mention in the "# Resource cleanup" prose is
    // not sufficient — the helper must actually be WIRED into each
    // terminal-state runbook block, not just described. Slice from the
    // heading to the next top-level heading and require the literal call
    // to appear at least once per named terminal-state site (MERGED,
    // gated, both merged-externally renders, and the canonical NEEDS
    // HUMAN Failure-paths block) so a future prose-only edit can't
    // silently regress back to narrative-only.
    const resourceCleanupStart = content.indexOf(
      "# Resource cleanup (before any terminal state)",
    );
    const nextHeadingIdx = content.indexOf("\n# ", resourceCleanupStart + 1);
    const resourceCleanupSection = content.slice(
      resourceCleanupStart,
      nextHeadingIdx === -1 ? undefined : nextHeadingIdx,
    );
    expect(
      resourceCleanupSection.includes("flow-browser-teardown --reap --record"),
      "the '# Resource cleanup' section must name the exact wired call " +
        "'flow-browser-teardown --reap --record', not just the bare helper name.",
    ).toBe(true);

    const wiredCallCount = (
      content.match(/flow-browser-teardown --reap --record/g) ?? []
    ).length;
    expect(
      wiredCallCount,
      "flow-browser-teardown --reap --record must be wired into every " +
        "named terminal-state runbook block (MERGED, gated, both " +
        "merged-externally renders, closed-no-merge, the canonical " +
        "NEEDS HUMAN Failure-paths block, and both cancelled renders — " +
        "step 4's approval-handling Cancel branch and the mid-flight-redirect " +
        "Cancel branch) — a count below 8 means a site silently lost its call.",
    ).toBeGreaterThanOrEqual(8);
    expect(
      uiSmokePassContent.includes("flow-browser-teardown"),
      "ui-smoke-pass.md must name 'flow-browser-teardown' in its Teardown section.",
    ).toBe(true);
    expect(
      uiValidationEvidenceContent.includes("flow-browser-teardown"),
      "ui-validation-evidence.md must name 'flow-browser-teardown' in its Teardown section.",
    ).toBe(true);
  });

  it("flow-spawn adoption: step-7 CI-poller launch and ui-smoke dev-server launch both go through the wrapper", () => {
    // Semantic-token anchors (tolerant of whitespace/reformatting), not a
    // fixed byte sequence — a later line-wrap or quote-style change must not
    // red this suite for a non-functional edit, while a genuinely-dropped
    // wrapper must still fail.
    expect(
      /flow-spawn\s+--class\s+default\s+--\s+flow-ci-wait/.test(content),
      "flow-pipeline SKILL.md step 7 must launch flow-ci-wait through " +
        "`flow-spawn --class default --`.",
    ).toBe(true);
    expect(
      /^flow-ci-wait "\$PR"/m.test(content),
      "flow-pipeline SKILL.md must not carry a bare (unwrapped) " +
        '`flow-ci-wait "$PR"` launch line.',
    ).toBe(false);
    expect(
      /^flow-ci-check "\$PR"/m.test(content),
      "flow-pipeline SKILL.md step 7 must run the foreground " +
        '`flow-ci-check "$PR"` decider call.',
    ).toBe(true);

    const uiSmokeLaunchLine = uiSmokePassContent
      .split("\n")
      .find(
        (line) =>
          line.includes("flow-spawn") &&
          line.includes("--detach") &&
          /--class\s+default/.test(line) &&
          line.includes("--from-envelope"),
      );
    expect(
      uiSmokeLaunchLine,
      "ui-smoke-pass.md's launch line must carry `flow-spawn`, " +
        "`--detach`, `--class default`, and `--from-envelope` together on " +
        "one line.",
    ).toBeDefined();

    expect(
      /never written to/i.test(uiSmokePassContent),
      "ui-smoke-pass.md must still carry the never-write-a-config-file " +
        "sentence.",
    ).toBe(true);

    expect(
      /dedicated ports\s+through\s+`flow-spawn`/.test(verifyContent),
      "flow-verify SKILL.md's UI-smoke launch pointer must name `flow-spawn`.",
    ).toBe(true);
  });

  it("svelte + tailwind-shadcn SKILLs direct authoring enumerated visual assertions", () => {
    const phrase =
      "UI-change Test Steps: author enumerated visual-appearance assertions";
    expect(
      svelteContent.includes(phrase),
      "svelte SKILL.md must direct authoring enumerated visual-appearance " +
        "assertions as Test Steps (cross-linking the rubric category).",
    ).toBe(true);
    expect(
      tailwindShadcnContent.includes(phrase),
      "tailwind-shadcn SKILL.md must direct authoring enumerated " +
        "visual-appearance assertions as Test Steps.",
    ).toBe(true);
  });

  it("flow-verify names the post-pass repair allowance next to its one-spawn rules", () => {
    // The UI critique loop and the smell-repair round add ONE extra
    // flow-ui-driver re-drive and ONE /flow-coder round after a clean pass.
    // The "exactly one Task call" and "at most one /flow-coder" rules would
    // otherwise read as forbidding them, so the allowance must stay stated.
    const verify = fs.readFileSync(
      path.resolve(HERE, "..", "skills", "pipeline", "flow-verify", "SKILL.md"),
      "utf8",
    );
    expect(verify).toContain("Post-pass repair allowance");
    expect(verify).toContain(
      "ONE extra `flow-ui-driver` re-drive and ONE `/flow-coder` round",
    );
    expect((verify.match(/Post-pass repair allowance/g) ?? []).length).toBe(3);
  });

  it("the multi-viewport 'UI traits to verify' rubric stays wired and not skippable", () => {
    // The per-viewport responsive rubric is the single source of truth both
    // browser passes apply per captured viewport; this anchor fails if the
    // rubric is dropped, un-wired from one pass, or the 1.4.10 Reflow citation
    // is removed from the ui-ux judgment dimension.
    const rubricHeading = "## UI traits to verify";
    expect(
      uiValidationEvidenceContent.includes(rubricHeading),
      "references/ui-validation-evidence.md must author the canonical " +
        "'## UI traits to verify' rubric block (the single source of truth " +
        "both browser passes apply per captured viewport).",
    ).toBe(true);
    expect(
      uiSmokePassContent.includes("UI traits to verify"),
      "flow-pipeline/references/ui-smoke-pass.md must reference the " +
        "'UI traits to verify' rubric so both passes point at the same block.",
    ).toBe(true);
    expect(
      uiUxContent.includes("1.4.10"),
      "ui-ux SKILL.md must cite WCAG 1.4.10 Reflow in the responsive-layout " +
        "judgment dimension (the no-horizontal-scroll-at-320px floor).",
    ).toBe(true);
  });
});

describe("terminal-state reap wiring lint", () => {
  const REAP_RECORD = "flow-browser-teardown --reap --record";
  const TERMINAL_STATUS_RE =
    /flow-gate-summary --status (merged|gated|needs-human|cancelled)/g;

  it("D4: no flow-browser-teardown invocation is || true-swallowed", () => {
    const matches =
      content.match(/flow-browser-teardown[^\n]*\|\|\s*true/g) ?? [];
    expect(
      matches,
      "flow-browser-teardown must never be `|| true`-swallowed (D4) — a " +
        "non-zero exit on the failure path must surface, never be " +
        `silently absorbed. Found: ${JSON.stringify(matches)}`,
    ).toHaveLength(0);
  });

  /**
   * STRUCTURAL, not a bare count: every WIRED terminal `flow-gate-summary`
   * occurrence (identified by carrying `--cleanup` before the NEXT terminal
   * occurrence) must have its own preceding `flow-browser-teardown --reap
   * --record` call, newer than the reap call the previous wired site used.
   * A bare >=8 count would pass unchanged if a 9th terminal site were added
   * with `--cleanup` but no preceding reap, or if two sites shared one
   * reap call — exactly the weakness a count can't catch.
   *
   * A handful of PRE-EXISTING terminal `flow-gate-summary` occurrences
   * are genuinely out of scope for this feature: the deep interior NEEDS
   * HUMAN escalation branches inside the step-10 merge-conflict-resolution
   * flow that explicitly delegate to "the standard `# Failure paths`
   * chain" (merge-resolver-spawn-denied, merge-failed x3) — that chain is
   * itself wired, so wiring them separately would double-render — and the
   * elliptical step-9/step-10 resume-path back-references that cite the
   * SAME render used elsewhere via `...` rather than a full argument list.
   *
   * Those are PINNED BY COUNT, never skipped silently. An earlier draft of
   * this check did a bare `if (!isWired) continue`, which was
   * self-defeating: the one regression it most needed to catch — a NEW
   * terminal site added with neither a reap nor `--cleanup` — is exactly
   * the shape that skip waved through. Pinning the count makes any new
   * unwired site trip this spec and forces a deliberate choice: wire it,
   * or bump the expectation with a written justification.
   */
  function checkTerminalSitesWired(
    text: string,
    label: string,
    expectedUnwired: number,
  ): void {
    const matches = [...text.matchAll(TERMINAL_STATUS_RE)];
    const unwiredLines: number[] = [];
    let prevReapIdx = -1;
    for (let i = 0; i < matches.length; i++) {
      const idx = matches[i].index ?? 0;
      const nextIdx = matches[i + 1]?.index ?? text.length;
      // Bounded lookahead: a wired call's --cleanup flag always sits within
      // a few hundred chars of its own --status flag. Capping the window
      // (rather than scanning all the way to the next terminal occurrence,
      // which can be thousands of chars away or even EOF) stops an
      // unrelated LATER --cleanup mention from falsely marking an
      // elliptical resume-path back-reference as wired.
      const segment = text.slice(idx, Math.min(nextIdx, idx + 400));
      const isWired = /--cleanup\b/.test(segment);
      if (!isWired) {
        unwiredLines.push(text.slice(0, idx).split("\n").length);
        continue;
      }
      const reapIdx = text.lastIndexOf(REAP_RECORD, idx);
      expect(
        reapIdx,
        `${label}: the wired terminal call '${matches[i][0]}' at offset ` +
          `${idx} must have a preceding '${REAP_RECORD}' call.`,
      ).toBeGreaterThanOrEqual(0);
      expect(
        reapIdx,
        `${label}: the reap call preceding '${matches[i][0]}' at offset ` +
          `${idx} must be its OWN reap call, not one already claimed by ` +
          `an earlier wired terminal site.`,
      ).toBeGreaterThan(prevReapIdx);
      prevReapIdx = reapIdx;
    }
    expect(
      unwiredLines.length,
      `${label}: expected exactly ${expectedUnwired} terminal ` +
        `flow-gate-summary occurrence(s) to be deliberately unwired (see ` +
        `the comment above this helper), but found ${unwiredLines.length} ` +
        `at line(s) ${unwiredLines.join(", ") || "(none)"}. A NEW unwired ` +
        `terminal site is the exact regression this spec exists to catch: ` +
        `either give it its own preceding '${REAP_RECORD}' call plus ` +
        `--cleanup, or raise this expectation deliberately and say why.`,
    ).toBe(expectedUnwired);
  }

  it("every wired terminal flow-gate-summary occurrence in SKILL.md has its own preceding reap call", () => {
    // 6 deliberately unwired (pr-review #926 re-pinned 7 -> 6: after a
    // resolver push step 10 now re-enters step 7 and re-calls the merge
    // helper, so the separate "retry failed" resolver-section escalation
    // collapsed into step 10's single "still merge-failed" site). The
    // earlier breakdown follows. 7 deliberately unwired: 4 step-10 merge-resolution escalations that
    // delegate to the (already-wired) `# Failure paths` chain, and 3
    // elliptical resume-path back-references. Re-pinned 8 -> 7 when step 10
    // was rewritten around the standalone `flow-merge-guard merge` call: its
    // conflict-class and non-conflict `merge-failed` escalations collapsed
    // into one "still merge-failed after the retry" site (the 3 resolver-
    // section sites are unchanged); the one NEW terminal site, the
    // `merge-permission-denied` pause, is wired (its own preceding reap call
    // plus `--cleanup`), so it does not count here. Was pinned at 7 before the
    // PM-lens TLDR/--lens sweep (Task 9): the step-10 conflict-class
    // "On retry failure" escalation's `flow-gate-summary --status
    // needs-human` text originally wrapped `--status` and `needs-human`
    // onto separate lines, which made TERMINAL_STATUS_RE silently miss it
    // — a pre-existing formatting fluke, not a deliberate gap. Adding the
    // `--tldr`/`--lens` flags there reflowed the paragraph so the two
    // words landed on one line, making the site newly visible to this
    // lint (still correctly unwired — it delegates to the same `#
    // Failure paths` chain as its siblings). Bumped 7 → 8 to reflect the
    // true count, not to loosen the check.
    checkTerminalSitesWired(content, "flow-pipeline/SKILL.md", 6);
  });

  it("every wired terminal flow-gate-summary occurrence in the reference docs has its own preceding reap call", () => {
    // All three reference docs are fully wired — no deliberate gap.
    checkTerminalSitesWired(
      redirectHandlingContent,
      "references/redirect-handling.md",
      0,
    );
    checkTerminalSitesWired(
      failureRecoveryContent,
      "references/failure-recovery.md",
      0,
    );
    checkTerminalSitesWired(
      pollingProtocolContent,
      "references/polling-protocol.md",
      0,
    );
    // Two deliberately unwired: the auto-merge and already-merged rows'
    // elliptical `flow-gate-summary --status merged ...` back-references —
    // same shape as SKILL.md's elliptical resume-path back-references.
    checkTerminalSitesWired(
      autoMergeRubricContent,
      "references/auto-merge-rubric.md",
      2,
    );
  });

  it("the step-11 MERGED block and the Failure-paths NEEDS HUMAN block run the reap as a standalone, unchained, separate-line step before the render", () => {
    const namedBlocks: Array<{ label: string; startAnchor: string }> = [
      {
        label: "step-11 MERGED block",
        startAnchor:
          'flow-followups run > "$WORKTREE/.flow-tmp/followups-block.txt"  # executes auto-allowlisted entries',
      },
      {
        label: "Failure-paths NEEDS HUMAN block",
        startAnchor:
          'flow-followups run --note-only > "$WORKTREE/.flow-tmp/followups-block.txt"  # captures the deferred LOCAL FOLLOW-UPS block',
      },
    ];
    for (const { label, startAnchor } of namedBlocks) {
      const startIdx = content.indexOf(startAnchor);
      expect(
        startIdx,
        `${label}: anchor text not found in SKILL.md.`,
      ).toBeGreaterThanOrEqual(0);
      const fenceEnd = content.indexOf("\n```", startIdx);
      expect(fenceEnd, `${label}: closing fence not found.`).toBeGreaterThan(
        startIdx,
      );
      const block = content.slice(startIdx, fenceEnd);

      const reapIdx = block.indexOf(REAP_RECORD);
      const gateSummaryIdx = block.indexOf("flow-gate-summary --status");
      expect(
        reapIdx,
        `${label}: must contain '${REAP_RECORD}'.`,
      ).toBeGreaterThanOrEqual(0);
      expect(
        gateSummaryIdx,
        `${label}: must contain a flow-gate-summary call.`,
      ).toBeGreaterThanOrEqual(0);
      expect(
        reapIdx,
        `${label}: the reap call must precede the flow-gate-summary render.`,
      ).toBeLessThan(gateSummaryIdx);

      const reapLine =
        block.slice(0, block.indexOf("\n", reapIdx)).split("\n").pop() ?? "";
      // Strip the trailing shell comment before checking for chaining —
      // the explanatory comment legitimately uses ';' as prose punctuation
      // (e.g. "records the outcome in state.json; always exits 0"), which
      // must not be mistaken for an actual command separator.
      const reapCode = reapLine.split(/\s#/)[0] ?? reapLine;
      expect(
        reapCode.includes("&&") || reapCode.includes(";"),
        `${label}: the reap call must be on its OWN line, never ` +
          `&&-chained or ;-joined to the render that follows: '${reapLine}'`,
      ).toBe(false);
      expect(
        reapLine.includes("flow-gate-summary"),
        `${label}: the reap call and the flow-gate-summary render must be ` +
          `on separate lines, found both on: '${reapLine}'`,
      ).toBe(false);
    }
  });

  it("AGENTS.md and SKILL.md's Resource cleanup section both name all three layers (point-of-use, backstop, crash-path)", () => {
    for (const kw of ["point-of-use", "backstop", "crash-path"]) {
      expect(
        agentsContent.includes(kw),
        `AGENTS.md's spawned-resources Don'ts bullet must name '${kw}'.`,
      ).toBe(true);
    }
    const resourceCleanupStart = content.indexOf(
      "# Resource cleanup (before any terminal state)",
    );
    const nextHeadingIdx = content.indexOf("\n# ", resourceCleanupStart + 1);
    const resourceCleanupSection = content.slice(
      resourceCleanupStart,
      nextHeadingIdx === -1 ? undefined : nextHeadingIdx,
    );
    for (const kw of ["point-of-use", "backstop", "crash-path"]) {
      expect(
        resourceCleanupSection.includes(kw),
        `SKILL.md's '# Resource cleanup' section must name '${kw}'.`,
      ).toBe(true);
    }
  });
});

describe("product-planning MODE: epic routing anchor", () => {
  // The `MODE: epic` → epic-discovery-instructions.md branch in
  // flow-product-planning/SKILL.md is the one piece of executable wiring the
  // epic-designer F4 PR added, otherwise covered only by one-shot PR-body
  // greps that never run again. This durable anchor goes red on `npm run
  // verify` if the mode branch or its sibling file reference is dropped from
  // the spawn template — the same regression class the discovery-instructions
  // anchors above guard. Standalone block so it doesn't disturb the
  // "exactly 9 Task-tool exemptions" assertion.
  const PRODUCT_PLANNING_SKILL_MD_PATH = path.resolve(
    HERE,
    "..",
    "skills",
    "pipeline",
    "flow-product-planning",
    "SKILL.md",
  );
  const productPlanningContent = fs.readFileSync(
    PRODUCT_PLANNING_SKILL_MD_PATH,
    "utf8",
  );

  it("SKILL.md carries the MODE: epic branch and names epic-discovery-instructions.md", () => {
    expect(
      productPlanningContent.includes("MODE: epic"),
      "flow-product-planning/SKILL.md must reference 'MODE: epic' — the spawn " +
        "template's epic-grain routing branch. Dropping it un-wires the " +
        "epic designer from /flow-product-planning's single discovery spawn site.",
    ).toBe(true);
    expect(
      productPlanningContent.includes("epic-discovery-instructions.md"),
      "flow-product-planning/SKILL.md must reference 'epic-discovery-instructions.md' " +
        "— the epic-grain sibling INSTRUCTIONS_PATH the MODE: epic branch resolves to.",
    ).toBe(true);
  });

  // PR #353 follow-up (i): keep the epic-mode artifact names coherent across
  // the spawn template's epic {{OUTPUT_PATHS}} Write-block AND the post-spawn
  // epic existence-check, so a future edit can't fix one branch and miss the
  // other. `design.md` and `manifest.json` must each appear in BOTH regions.
  it("design.md and manifest.json each appear in BOTH the epic Write-block AND the epic existence-check", () => {
    const writeBlock =
      productPlanningContent
        .split("### `{{OUTPUT_PATHS}}` — epic mode")[1]
        ?.split(/^# /m)[0] ?? "";
    expect(
      writeBlock.length,
      "flow-product-planning/SKILL.md must contain the `### {{OUTPUT_PATHS}} — epic " +
        "mode` Write-block section.",
    ).toBeGreaterThan(0);

    const existenceCheck =
      productPlanningContent
        .split("**Epic mode (`MODE: epic`):**")[1]
        ?.split(/\n- /)[0] ?? "";
    expect(
      existenceCheck.length,
      "flow-product-planning/SKILL.md must contain the `**Epic mode (MODE: epic):**` " +
        "Verification existence-check bullet.",
    ).toBeGreaterThan(0);

    for (const [region, label] of [
      [writeBlock, "epic {{OUTPUT_PATHS}} Write-block"],
      [existenceCheck, "epic existence-check"],
    ] as const) {
      for (const artifact of ["design.md", "manifest.json"]) {
        expect(
          region.includes(artifact),
          `The ${label} in flow-product-planning/SKILL.md must name '${artifact}'. ` +
            `Both epic artifacts must appear in BOTH the Write-block and the ` +
            `existence-check (PR #353 follow-up i) so the two stay coherent.`,
        ).toBe(true);
      }
    }
  });
});

describe("/flow-epic-create supervisor SKILL.md literal anchors", () => {
  // Durable structural guards for the /flow-epic-create supervisor (Task 3). These
  // go red on `npm run verify` if any load-bearing literal — the checkpoint
  // phase, both bare-name validators, the MODE: epic Task spawn, the named
  // AskUserQuestion form, the ToolSearch select:Task escalate-on-miss
  // paragraph, flow-open-pr, approve/redirect/cancel, the no-merge HALT, the R1
  // no-bin/lib constraint, OR the resume-mode literals — is dropped from the
  // skill. STANDALONE block so it does NOT disturb the "exactly 9 Task-tool
  // exemptions" / one-AskUserQuestion-form assertions (which are
  // /flow-pipeline-anchored and must stay green).
  const EPIC_CREATE_SKILL_MD_PATH = path.resolve(
    HERE,
    "..",
    "skills",
    "pipeline",
    "flow-epic-create",
    "SKILL.md",
  );
  const epicCreateContent = fs.readFileSync(EPIC_CREATE_SKILL_MD_PATH, "utf8");

  const REQUIRED_LITERALS: Array<[string, string]> = [
    ["epic-design-pending-review", "the review checkpoint phase"],
    ["flow-epic-manifest-schema --validate", "the bare-name schema validator"],
    ["flow-epic-dag --validate", "the bare-name DAG validator"],
    ["MODE: epic", "the designer fan-out mode flag"],
    ["AskUserQuestion", "the materiality-gated clarification form"],
    [
      "Invoke `/flow-product-planning` in-process",
      "the in-process designer invocation (one discovery spawn inside the wrapper)",
    ],
    [
      "task-tool-unavailable: product-planning-discovery",
      "the wrapper-owned escalate-on-Task-miss NEEDS HUMAN tag",
    ],
    [
      "REQUEST_FILE",
      "the request-file pointer the single-line seed now carries instead of the verbatim prompt",
    ],
    ["flow-open-pr", "the idempotent design-PR open"],
    ["flow-new-worktree", "the per-pipeline worktree creation"],
    ["flow-remove-worktree", "the cancel-path worktree cleanup"],
    ["never import", "the R1 no-bin/lib-import constraint"],
    // Step 4.5 cross-model design-review gate literals
    ["flow-plan-review", "the cross-model design-review Bash fan-out"],
    ["review.gemini", "the shared cross-model opt-in key"],
    ["Bash fan-out, not an eighth exemption", "the not-a-Task sibling note"],
    ["^## Decision analysis", "the consumer-side Decision-analysis gate grep"],
    // Resume-mode literals
    [
      "Use the /flow-epic-create skill in --resume mode for:",
      "the resume seed-prompt prefix",
    ],
    ["flow-epic-resume-decide", "the bare-name epic resume decider"],
    ["RESUMING AT", "the resume re-entry print"],
    // NEEDS HUMAN pause-then-continue literals
    ["awaiting-human", "the paused-escalation Resume-mode row"],
    [
      ".context.checkpointPath",
      "the archived-note path the decision publishes",
    ],
    ["--site plan-review", "the design-review auto-checkpoint arm"],
    [
      "flow-epic-escalate --reason",
      "the one-call escalation that records the pause and arms its checkpoint",
    ],
  ];

  it("flow-epic-create/SKILL.md never hardcodes a general-purpose designer spawn", () => {
    expect(epicCreateContent.includes("subagent_type: general-purpose")).toBe(
      false,
    );
  });

  it.each(REQUIRED_LITERALS)(
    "flow-epic-create/SKILL.md contains the load-bearing literal %j (%s)",
    (literal) => {
      expect(
        epicCreateContent.includes(literal),
        `skills/pipeline/flow-epic-create/SKILL.md must contain '${literal}'. ` +
          `Dropping it breaks the /flow-epic-create supervisor's contract (the F5 ` +
          `acceptance lints this literal); restore it or update this anchor in ` +
          `lockstep.`,
      ).toBe(true);
    },
  );

  // The Resume-mode `awaiting-human` row ONLY (never the surrounding prose):
  // it must name every phase a confirming `done` can write, mirroring the
  // /flow-pipeline row lint (which scopes to the feature continue phases).
  const epicAwaitingHumanRow = epicCreateContent
    .split("\n")
    .find((line) => line.startsWith("- **`awaiting-human`**"));

  it("the epic awaiting-human Resume-mode row was found (sanity check for the anchor above)", () => {
    expect(epicAwaitingHumanRow, "awaiting-human row not found").not.toBe(
      undefined,
    );
  });

  it.each(
    [...new Set(Object.values(CONTINUE_PHASE_BY_EPIC_STEP))].map((p) => [p]),
  )(
    "CONTINUE_PHASE_BY_EPIC_STEP phase '%s' is named (backticked) in flow-epic-create/SKILL.md's awaiting-human row",
    (phase) => {
      expect(
        (epicAwaitingHumanRow ?? "").includes(`\`${phase}\``),
        `CONTINUE_PHASE_BY_EPIC_STEP (bin/flow-epic-resume-decide.ts) includes '${phase}', ` +
          "but flow-epic-create/SKILL.md's `awaiting-human` Resume-mode row never " +
          "mentions it — fix the row to name every epic continue phase.",
      ).toBe(true);
    },
  );

  it("every literal `NEEDS HUMAN: <tag>` names a known escalation tag (a new escalation must route through flow-epic-escalate and be added here)", () => {
    // `request-file-missing` / `state-missing-on-resume` are the only plain
    // lines (nothing to resume from); every other escalation must route
    // through flow-epic-escalate.
    const plain = [
      ...epicCreateContent.matchAll(/NEEDS HUMAN: ([a-z-]+)/g),
    ].map((m) => m[1]);
    for (const tag of new Set(plain)) {
      expect(
        ["request-file-missing", "state-missing-on-resume"],
        `unexpected plain 'NEEDS HUMAN: ${tag}' in flow-epic-create/SKILL.md — escalations go through flow-epic-escalate`,
      ).toContain(tag);
    }
  });

  it("the cancel branch writes cancelled BEFORE flow-remove-worktree (so forgetRemovedWorktree clears the record)", () => {
    const start = epicCreateContent.indexOf("- **cancel** (");
    expect(start).toBeGreaterThan(-1);
    const end = epicCreateContent.indexOf("\n- **", start + 1);
    const bullet = epicCreateContent.slice(start, end);
    const write = bullet.indexOf("flow-state-update --phase cancelled");
    const remove = bullet.indexOf("flow-remove-worktree");
    expect(write).toBeGreaterThan(-1);
    expect(remove).toBeGreaterThan(write);
  });

  it("names the approve / redirect / cancel checkpoint classifications", () => {
    for (const verb of ["approve", "redirect", "cancel"]) {
      expect(
        epicCreateContent.toLowerCase().includes(verb),
        `flow-epic-create/SKILL.md must classify '${verb}' at the ` +
          `epic-design-pending-review checkpoint.`,
      ).toBe(true);
    }
  });

  it("carries the no-merge / no-launch HALT contract (F5 opens but never merges)", () => {
    // F5 opens the design PR but never merges it; the supervisor must never
    // compute a frontier, flow-new a feature, or gh pr merge. Anchor on the
    // HALT-section heading plus the never-merge prohibition so removing the
    // guard fails the lint.
    expect(
      /never\s+merge/i.test(epicCreateContent),
      "flow-epic-create/SKILL.md must state the supervisor NEVER merges the design " +
        "PR (F5 opens but never merges; approve leaves the PR open).",
    ).toBe(true);
    expect(
      epicCreateContent.includes("HALT"),
      "flow-epic-create/SKILL.md must carry the HALT contract section.",
    ).toBe(true);
  });

  it("carries the don't-replay-approval and don't-re-open-PR resume safeguards", () => {
    expect(
      /replay an approval/i.test(epicCreateContent),
      "flow-epic-create/SKILL.md resume mode must state it does NOT replay an " +
        "approval given to a now-dead session.",
    ).toBe(true);
    expect(
      /re-open/i.test(epicCreateContent),
      "flow-epic-create/SKILL.md resume mode must state it does NOT re-open an " +
        "already-open design PR (lean on flow-open-pr's up-front probe).",
    ).toBe(true);
  });
});

describe("/flow-epic-run playbook SKILL.md literal anchors", () => {
  // Durable structural guards for the /flow-epic-run PLAYBOOK (the rebuild). These go
  // red on `npm run verify` if any load-bearing literal — the four recipe
  // headings, the hard invariants, the seed-prefix, the EPIC_DIR/R1 no-bin/lib
  // constraint, the hypothesis framing, the safe-write actuators, or the
  // duplicate-check commands — is dropped; and if any loop-era literal (the tick
  // primitive, AUTO_REDIRECT, --relaunch-slug, the judgment Task opener)
  // reappears. STANDALONE block so it does NOT disturb the "exactly 9 Task-tool
  // exemptions" / one-AskUserQuestion-form assertions: /flow-epic-run is a SEPARATE
  // sanctioned session that spawns NO Task fan-out and fires NO AskUserQuestion.
  const EPIC_RUN_SKILL_MD_PATH = path.resolve(
    HERE,
    "..",
    "skills",
    "pipeline",
    "flow-epic-run",
    "SKILL.md",
  );
  const epicRunContent = fs.readFileSync(EPIC_RUN_SKILL_MD_PATH, "utf8");

  const REQUIRED_LITERALS: Array<[string, string]> = [
    // The four recipe headings the playbook teaches.
    ["reconcile-drift", "the reconcile-cache-against-truth recipe heading"],
    [
      "launch-next",
      "the frontier-then-duplicate-check-then-launch recipe heading",
    ],
    ["amend-manifest", "the edit-and-validate-the-manifest recipe heading"],
    ["delete-when-done", "the flow-epic-done cleanup recipe heading"],
    // The byte-exact hard invariants.
    [
      "gated ⇒ escalate-only, never override",
      "the gated-escalate-only hard invariant (a gated verdict is terminal)",
    ],
    ["escalate-on-exhaustion", "the human-in-the-loop bounded-retry contract"],
    // The hypothesis framing + the deterministic hands.
    ["flow epic status <slug> --json", "the machine-readable hypothesis board"],
    ["hypothesis", "the framing that the board is a hypothesis to verify"],
    ["flow-epic-dag --frontier", "the exact ready-frontier math hand"],
    ["flow-epic-judge-context", "the bare-name feature-evidence helper"],
    ["flow epic bind", "the #1 drift-repair safe-write primitive"],
    ["flow epic launch", "the atomic create+bind primitive"],
    [
      "flow feature resume <feature-slug> --force",
      "the sanctioned clean-respawn retry actuator (never send-keys)",
    ],
    // The duplicate-check recipe commands.
    ["gh pr list", "a duplicate-check truth probe"],
    ["git worktree list", "a duplicate-check truth probe"],
    // The seed-prefix it parses + the R1 no-bin/lib constraint.
    ["Use the /flow-epic-run skill for:", "the seed-prompt prefix it parses"],
    ["EPIC_DIR", "the literal epic path embedded by the CLI (R1)"],
    ["never import", "the R1 no-bin/lib-import constraint"],
    ["never hand-edit run.json", "the safe-write-only invariant"],
    ["ledger entry", "the manifest followups-array-is-a-ledger framing"],
    [
      "runner-driven",
      "the confirm-the-epic-is-runner-driven-before-filing rule",
    ],
    [
      "flow-checkpoint --consume | jq -r '.archived",
      "the retire-then-read checkpoint step (the playbook never calls the resume decision)",
    ],
  ];

  it.each(REQUIRED_LITERALS)(
    "flow-epic-run/SKILL.md contains the load-bearing literal %j (%s)",
    (literal) => {
      expect(
        epicRunContent.includes(literal),
        `skills/pipeline/flow-epic-run/SKILL.md must contain '${literal}'. ` +
          `Dropping it breaks the /flow-epic-run playbook's contract; restore it or ` +
          `update this anchor in lockstep.`,
      ).toBe(true);
    },
  );

  const ABSENT_LITERALS: Array<[string, string]> = [
    ["--once --json", "the removed deterministic tick primitive"],
    ["AUTO_REDIRECT", "the removed autonomous-redirect seed line"],
    ["--relaunch-slug", "the removed redirect-actuator flag"],
    [
      "Task-tool fan-out: /flow-epic-run → judgment sub-agent",
      "the removed judgment sub-agent Task surface opener",
    ],
  ];

  it.each(ABSENT_LITERALS)(
    "flow-epic-run/SKILL.md no longer contains the loop-era literal %j (%s)",
    (literal) => {
      expect(
        epicRunContent.includes(literal),
        `skills/pipeline/flow-epic-run/SKILL.md must NOT contain '${literal}' — the ` +
          `tick loop + judgment machinery were removed in the playbook rebuild.`,
      ).toBe(false);
    },
  );

  it("names the four hard invariants (no merge / no gated override / no send-keys / no hand-edit)", () => {
    expect(
      /never\s+merge\s+a\s+feature\s+PR/i.test(epicRunContent),
      "flow-epic-run/SKILL.md must state the playbook NEVER merges a feature PR.",
    ).toBe(true);
    expect(
      /never\s+override\s+a\s+gated\s+verdict/i.test(epicRunContent),
      "flow-epic-run/SKILL.md must state the playbook NEVER overrides a gated verdict.",
    ).toBe(true);
    expect(
      /send-keys/i.test(epicRunContent),
      "flow-epic-run/SKILL.md must forbid send-keys into a feature window (retry is a " +
        "clean respawn).",
    ).toBe(true);
    expect(
      /never\s+hand-edit\s+run\.json/i.test(epicRunContent),
      "flow-epic-run/SKILL.md must forbid hand-editing run.json (use flow epic bind).",
    ).toBe(true);
  });

  it("agrees bidirectionally with AGENTS.md that the session spawns NO Task fan-out and fires NO AskUserQuestion", () => {
    // The rebuilt /flow-epic-run session has ZERO named fan-out surfaces. Both docs
    // must state it spawns no Task/Agent and fires no AskUserQuestion form, so
    // neither can drift into re-introducing one.
    expect(
      /spawns?\s+(NO|no)\s+Task/i.test(epicRunContent) ||
        /NO\s+Task\/Agent/i.test(epicRunContent),
      "flow-epic-run/SKILL.md must state it spawns NO Task/Agent sub-agent.",
    ).toBe(true);
    expect(
      /AskUserQuestion/i.test(epicRunContent),
      "flow-epic-run/SKILL.md must state it fires NO AskUserQuestion form.",
    ).toBe(true);
    expect(
      supervisorRulesContent.includes("/flow-epic-run") &&
        /flow-epic-run[\s\S]{0,600}?(no|zero)[\s\S]{0,80}?Task/i.test(
          supervisorRulesContent,
        ),
      "AGENTS.md's /flow-epic-run bullet must state the playbook session spawns no " +
        "Task fan-out (bidirectional with flow-epic-run/SKILL.md).",
    ).toBe(true);
    expect(
      /flow-epic-run[\s\S]{0,600}?AskUserQuestion/i.test(
        supervisorRulesContent,
      ),
      "AGENTS.md's /flow-epic-run bullet must state it fires no AskUserQuestion form.",
    ).toBe(true);
  });
});

describe("flow epic manage governance anchors", () => {
  // `flow epic manage <slug>` is a Bun process, not a Claude session: this
  // block pins the one sanctioned-surface statement in each governance doc so
  // none can drift into granting it a Task fan-out, a form, or a merge. It is
  // NOT a ninth Task-tool exemption — it carries no `Task-tool exemption:`
  // opener, so the exactly-eight count above is undisturbed.
  const read = (...p: string[]): string =>
    fs.readFileSync(path.resolve(HERE, "..", ...p), "utf8");
  const bulletStart = supervisorRulesContent.indexOf(
    "**`flow epic manage` is a separate sanctioned sequencer process.**",
  );
  const bullet =
    bulletStart < 0
      ? ""
      : supervisorRulesContent
          .slice(bulletStart)
          .split(/\n {2}- \*\*/)[0]!
          .replace(/\s+/g, " ");

  it("the supervisor-contracts rules file carries the full governance bullet right after the /flow-epic-run bullet", () => {
    expect(
      bulletStart,
      ".claude/rules/flow-supervisor-contracts.md must carry the `flow epic manage` bullet.",
    ).toBeGreaterThan(0);
    expect(
      supervisorRulesContent.indexOf(
        "**`/flow-epic-run` is a separate sanctioned playbook session.**",
      ),
    ).toBeLessThan(bulletStart);
    expect(bullet).toContain(
      "`flow epic manage <slug>` is a separate sanctioned deterministic sequencer process, not a Claude session",
    );
    expect(bullet).toMatch(/zero Task\/Agent sub-agents/);
    expect(bullet).toMatch(/zero `AskUserQuestion` forms/);
    expect(bullet).toMatch(/zero model calls/);
    expect(bullet).toMatch(/never merges a feature PR/);
    expect(bullet).toContain(
      "never repairs drift (it names `/flow-epic-run reconcile-drift`)",
    );
  });

  it("the bullet is not an exemption opener (the exactly-eight count and the numeral derivation stay intact)", () => {
    expect(bullet).not.toContain("Task-tool exemption:");
    expect(extractRulesExemptionsForManage()).toBe(8);
  });

  function extractRulesExemptionsForManage(): number {
    return (
      supervisorRulesContent.match(/Task-tool exemption: `\/flow-pipeline`/g) ??
      []
    ).length;
  }

  it("docs/target-architecture.md names both exceptions to 'not a long-running daemon': the epic sequencer and the manager's session-bound waiter", () => {
    const arch = read("docs", "target-architecture.md");
    expect(arch).toContain(
      "It is not a long-running daemon. The two exceptions are `flow epic manage <slug>`: a foreground process the owner starts in its own tmux window and stops with Ctrl-C or by closing the window — never detached, never launchd, and making no model calls — and `flow manage`: one tmux window per repo running a long-lived Claude session over that repo's pipelines, woken only by `flow-manager-wait`, a session-bound background command",
    );
  });

  it("the /flow-epic-run hands table lists the sequencer without giving the playbook a loop", () => {
    const skill = read("skills", "pipeline", "flow-epic-run", "SKILL.md");
    const row = skill
      .split("\n")
      .find((l) => l.startsWith("| `flow epic manage <slug>`"));
    expect(
      row,
      "flow-epic-run/SKILL.md hands table must have a `flow epic manage <slug>` row",
    ).toBeDefined();
    expect(row).toContain(
      "The owner-started, zero-token sequencer that launches the safe frontier on its own and halts on drift with a pointer back to this playbook's reconcile-drift. This playbook itself still runs no loop.",
    );
  });

  it("AGENTS.md names flow epic manage as a zero-model, no-fan-out, never-merges process", () => {
    const section = agentsContent.slice(
      agentsContent.indexOf("## Supervisor and sub-skills: in-process only"),
      agentsContent.indexOf("## Compact Instructions"),
    );
    expect(section).toMatch(
      /`flow epic manage` is one: no model, no Task\/forms, never merges/,
    );
  });
});

describe("epic-metadata auto-commit/auto-push exemption doc wiring (Task 6)", () => {
  // The base-branch guard's v4 status-board allowlist gets a documented
  // --commit --push route in the epic-run playbook, and a lean pointer in
  // AGENTS.md's ## Don'ts — both must land, and the old
  // bare-invocation-plus-hand-commit instruction must be gone so the
  // playbook can't drift back into instructing an action the guard refuses.
  const EPIC_RUN_SKILL_MD_PATH = path.resolve(
    HERE,
    "..",
    "skills",
    "pipeline",
    "flow-epic-run",
    "SKILL.md",
  );
  const epicRunSyncContent = fs.readFileSync(EPIC_RUN_SKILL_MD_PATH, "utf8");

  it("flow-epic-run/SKILL.md's reconcile recipe uses the --commit --push route", () => {
    expect(
      epicRunSyncContent.includes(
        "flow-epic-sync --epic-slug <slug> --commit --push",
      ),
      "flow-epic-run/SKILL.md's reconcile-drift recipe must invoke " +
        "`flow-epic-sync --epic-slug <slug> --commit --push` — the base-branch " +
        "guard's v4 status-board allowlist makes this legal on the base branch.",
    ).toBe(true);
  });

  it("flow-epic-run/SKILL.md no longer instructs a bare-invocation-plus-hand-commit for the board", () => {
    expect(
      /flow-epic-sync --epic-slug <slug>`\s*\n\s*\(writes/.test(
        epicRunSyncContent,
      ),
      "flow-epic-run/SKILL.md must not still carry the pre-Task-6 " +
        "bare-invocation-then-hand-commit sentence for the status board — the " +
        "guard refuses that shape on the base branch; use --commit --push instead.",
    ).toBe(false);
  });

  it("flow-epic-run/SKILL.md's amend-manifest step names the switch-branch route, not a base-branch commit", () => {
    expect(
      epicRunSyncContent.includes("git switch -c flow-epic-amend/"),
      "flow-epic-run/SKILL.md's amend-manifest step must name the " +
        "`git switch -c flow-epic-amend/<epic>` route — the base-branch guard " +
        "refuses a manifest.json commit on the base branch directly.",
    ).toBe(true);
  });

  it(".claude/rules/flow-supervisor-contracts.md names both the auto-commit and auto-push epic-sync exemptions", () => {
    expect(
      supervisorRulesContent.includes("Auto-commit exemption"),
      ".claude/rules/flow-supervisor-contracts.md '## Don'ts' must name the 'Auto-commit exemption' for flow-epic-sync --commit.",
    ).toBe(true);
    expect(
      supervisorRulesContent.includes("flow-epic-sync --push"),
      ".claude/rules/flow-supervisor-contracts.md '## Don'ts' must name 'flow-epic-sync --push' as the auto-push exemption.",
    ).toBe(true);
  });
});

describe("per-phase model-routing wiring lint (feature: per-phase model selection)", () => {
  // Each named Task-spawn site that gained a `model:` override must name its
  // resolution field + precedence + reference the central model-routing doc, so
  // a future edit can't silently drop the per-phase wiring. Adding a `model:`
  // override to an EXISTING fan-out is NOT a new exemption — these anchors guard
  // the wiring, not a new spawn count.
  const skillsDir = path.resolve(HERE, "..", "skills", "pipeline");
  const read = (rel: string) => readSkillText(path.resolve(skillsDir, rel));

  it("the central model-routing reference exists with its precedence table", () => {
    const routing = read("flow-pipeline/references/model-routing.md");
    expect(routing).toContain("Per-phase model routing");
    // Every phase state field is named in the precedence table.
    for (const field of [
      "modelPlanning",
      "modelImplement",
      "modelReview",
      "modelFixApplier",
      "modelConsolidator",
      "modelMergeResolver",
    ]) {
      expect(
        routing.includes(field),
        `model-routing.md must name the '${field}' resolution field.`,
      ).toBe(true);
    }
    // The fixApplier-sonnet asymmetry is documented there.
    expect(routing).toMatch(/fixApplier.*sonnet/i);
  });

  it.each([
    [
      "flow-pipeline/SKILL.md",
      "modelMergeResolver",
      "config.models.mergeResolver",
    ],
    ["flow-pipeline/SKILL.md", "modelPlanning", "config.models.planning"],
    ["flow-new-feature/SKILL.md", "modelImplement", "config.models.scout"],
    ["flow-coder/SKILL.md", "modelImplement", "config.models.coder"],
    ["flow-pr-review/SKILL.md", "modelReview", "config.models.review"],
    ["flow-pr-review/SKILL.md", "modelFixApplier", "config.models.fixApplier"],
    [
      "flow-pr-review/SKILL.md",
      "modelConsolidator",
      "config.models.consolidator",
    ],
    ["flow-epic-create/SKILL.md", "modelPlanning", "config.models.planning"],
  ])(
    "%s names the %s resolution field + %s precedence key at its spawn site",
    (skill, field, cfgKey) => {
      const content = read(skill);
      expect(
        content.includes(field),
        `${skill} must name the '${field}' resolution field at its per-phase model spawn site.`,
      ).toBe(true);
      expect(
        content.includes(cfgKey),
        `${skill} must name the '${cfgKey}' config precedence key at its per-phase model spawn site.`,
      ).toBe(true);
      expect(
        content.includes("model-routing.md"),
        `${skill} must reference the central model-routing.md at its per-phase model spawn site.`,
      ).toBe(true);
    },
  );

  it("product-planning forwards the MODEL_PLANNING marker to its discovery spawn", () => {
    const pp = read("flow-product-planning/SKILL.md");
    expect(pp).toContain("MODEL_PLANNING");
    expect(pp).toContain("model-routing.md");
  });
});

describe("discovery-process improvements anchors (candidate ranking table, REVISION marker, --lint, plan-review re-fire)", () => {
  // Structural anchors for the four consumer-run lessons baked into
  // /flow-product-planning: the mandatory value-vs-complexity ranking table, the
  // first-class REVISION marker + its {{REVISION_OVERRIDE}} spawn block, the
  // flow-candidate-issues --lint consistency backstop, and the
  // decision-analysis-materially-changed re-fire rule for flow-plan-review.
  // These close the CLAUDE.md "renames must update the lint in the same commit"
  // loop: the exact contract strings live in the docs, so an edit that drops or
  // renames one goes red here on `npm run verify`.
  const skillsDir = path.resolve(HERE, "..", "skills", "pipeline");
  const read = (rel: string) => readSkillText(path.resolve(skillsDir, rel));

  const RANKING_TABLE_HEADER =
    "Candidate | Value | Complexity | Rationale | Relation to current request | Pull into this pipeline?";

  it("discovery-instructions.md mandates the ranking-table columns and the plain-Yes/No pull rule", () => {
    const di = read(
      "flow-product-planning/references/discovery-instructions.md",
    );
    expect(
      di.includes(RANKING_TABLE_HEADER),
      "discovery-instructions.md must name the exact candidate ranking-table " +
        "columns — the prd-template sketch anchors on the same header.",
    ).toBe(true);
    expect(di).toContain("plain `Yes` / `No`");
  });

  it("discovery-revision.md carries the Revision pass mode section and the --lint consistency rubric", () => {
    const di = discoveryRevisionContent;
    expect(
      di.includes("## Revision pass mode"),
      "discovery-revision.md must carry the top-level 'Revision pass mode' " +
        "section — the single source of truth the REVISION marker forwards to.",
    ).toBe(true);
    expect(discoveryInstructionsContent).toContain(
      "flow-candidate-issues --lint",
    );
    // The revision contract names the MUST-NOT-regenerate embedded marker.
    expect(di).toContain("flow-plan-review-hash");
  });

  it("prd-template.md carries the ranking-table sketch header", () => {
    const tpl = read("flow-product-planning/templates/prd-template.md");
    expect(
      tpl.includes(RANKING_TABLE_HEADER),
      "prd-template.md must carry the candidate ranking-table sketch with the " +
        "exact column header — kept in lockstep with discovery-instructions.md.",
    ).toBe(true);
  });

  it("discovery-instructions.md mandates objective-item triage bundling", () => {
    const di = read(
      "flow-product-planning/references/discovery-instructions.md",
    );
    expect(
      di.includes("Objective-item triage"),
      "discovery-instructions.md must carry the 'Objective-item triage' rule " +
        "folding objective bug fixes / hardening into the task breakdown.",
    ).toBe(true);
  });

  it("flow-pipeline/SKILL.md carries the pull-#N offer plus the --details echo instruction", () => {
    const fp = read("flow-pipeline/SKILL.md");
    const pullMatches = fp.match(/pull #N into the plan/g) ?? [];
    expect(
      pullMatches.length,
      "flow-pipeline/SKILL.md must name the 'pull #N into the plan' reply " +
        "verb (>=2 occurrences) — the mechanical curation surface that " +
        "replaced the retired candidate-issues form.",
    ).toBeGreaterThanOrEqual(2);
    expect(
      fp.includes("--details") && /echo its output\s+VERBATIM/.test(fp),
      "flow-pipeline/SKILL.md must instruct running `--details` and echoing " +
        "its output verbatim as part of the plan-review checkpoint disclosure " +
        "(there is no candidate-issues form to fire — the disclosure precedes " +
        "the AWAITING APPROVAL block instead).",
    ).toBe(true);
  });

  it("flow-pipeline/SKILL.md names --untick, defer task #N, and drop candidate #N", () => {
    const fp = read("flow-pipeline/SKILL.md");
    for (const marker of ["--untick", "defer task #N", "drop candidate #N"]) {
      expect(
        fp.includes(marker),
        `flow-pipeline/SKILL.md must name '${marker}' — one of the ` +
          "mechanical reply verbs the plan-review checkpoint documents in " +
          "place of the retired candidate-issues AskUserQuestion form.",
      ).toBe(true);
    }
  });

  it("flow-pipeline/SKILL.md's Hard rules blockquote names gate-override as the only authorised AskUserQuestion form", () => {
    const fp = read("flow-pipeline/SKILL.md");
    expect(
      fp.includes("You only call `AskUserQuestion` from the one named form"),
      "flow-pipeline/SKILL.md's Hard rules blockquote must state the " +
        "one-named-form contract verbatim — the candidate-issues form is " +
        "retired, so gate-override is the supervisor's sole AskUserQuestion site.",
    ).toBe(true);
    expect(
      fp.includes("### Gate override (post-verdict, opt-in)"),
      "flow-pipeline/SKILL.md must carry the '### Gate override " +
        "(post-verdict, opt-in)' step-9 heading the Hard rules blockquote " +
        "names as the sole authorised AskUserQuestion form.",
    ).toBe(true);
    expect(
      fp.includes("no candidate-issues form"),
      "flow-pipeline/SKILL.md's Hard rules blockquote must state " +
        "'no candidate-issues form' so a reintroduction attempt trips this lint.",
    ).toBe(true);
  });

  it("flow-pipeline/SKILL.md drops the retired skip-already-ticked and candidate-issues-overflow markers", () => {
    const fp = read("flow-pipeline/SKILL.md");
    expect(
      fp.includes("skip-already-ticked"),
      "flow-pipeline/SKILL.md must NOT reference 'skip-already-ticked' — " +
        "that reply-classification marker belonged to the retired " +
        "candidate-issues AskUserQuestion form.",
    ).toBe(false);
    expect(
      fp.includes("candidate-issues-overflow"),
      "flow-pipeline/SKILL.md must NOT reference 'candidate-issues-overflow' " +
        "— the overflow-marker mechanic belonged to the retired " +
        "candidate-issues AskUserQuestion form.",
    ).toBe(false);
  });

  it("discovery-instructions.md names the four bundle exclusions and the cumulative size rule", () => {
    const di = read(
      "flow-product-planning/references/discovery-instructions.md",
    );
    expect(
      di.includes("genuinely novel non-trivial feature"),
      "discovery-instructions.md must name the verbatim exclusion phrase " +
        "'genuinely novel non-trivial feature' — one of the four named " +
        "exclusions from bundle-by-default triage.",
    ).toBe(true);
    expect(
      di.includes("cumulatively"),
      "discovery-instructions.md must state the bundle-size test " +
        "cumulatively (several individually-fine bundles can together " +
        "clear the exclusion bar) — a per-candidate-only reading would " +
        "under-exclude.",
    ).toBe(true);
    expect(
      di.includes("- **Bundled:**"),
      "discovery-instructions.md must require the `- **Bundled:**` marker " +
        "bullet on every task that originated as a folded-in candidate.",
    ).toBe(true);
    expect(
      di.includes("**user-foreclosed**"),
      "discovery-instructions.md must name the fourth named exclusion, " +
        "'user-foreclosed', added alongside the original three.",
    ).toBe(true);
  });

  it("discovery-instructions.md names the Small/Low rule and its --lint self-check", () => {
    const di = read(
      "flow-product-planning/references/discovery-instructions.md",
    );
    expect(
      di.includes("user-foreclosed") && di.includes("the open decision is"),
      "discovery-instructions.md must name 'user-foreclosed' and the " +
        "verbatim Small/Low decision-naming clause 'the open decision is'.",
    ).toBe(true);
    expect(
      di.includes(
        "flow-candidate-issues --lint --plan-md-file <the plan.md path>",
      ),
      "discovery-instructions.md's Verification self-check must name " +
        "`flow-candidate-issues --lint --plan-md-file <the plan.md path>`.",
    ).toBe(true);
  });

  it("prd-template.md names the fourth exclusion, user-foreclosed", () => {
    const tpl = read("flow-product-planning/templates/prd-template.md");
    expect(
      tpl.includes("user-foreclosed"),
      "prd-template.md's ranking-table sketch must name the fourth " +
        "exclusion, 'user-foreclosed', alongside the other three.",
    ).toBe(true);
  });

  it("flow-pipeline/SKILL.md names the auto-bundle revision pass and the defer-task foreclosure guard", () => {
    const fp = read("flow-pipeline/SKILL.md");
    expect(
      fp.includes("auto-bundle-pass") &&
        fp.includes("Auto-bundle revision pass"),
      "flow-pipeline/SKILL.md must name the auto-bundle marker file " +
        "('auto-bundle-pass') and the 'Auto-bundle revision pass' pointer " +
        "paragraph.",
    ).toBe(true);
    expect(
      fp.includes('user-foreclosed: "defer task #N"'),
      "flow-pipeline/SKILL.md's defer-task drift guard must require the " +
        'verbatim Rationale `user-foreclosed: "defer task #N"` so the ' +
        "auto-bundle pass never pulls a deferred item back in.",
    ).toBe(true);
  });

  it("flow-pipeline/references/step3-threading.md names the auto-bundle revision pass contract", () => {
    const t3 = read("flow-pipeline/references/step3-threading.md");
    for (const needle of [
      "AUTO-BUNDLE REDIRECT",
      "bundlingMisses",
      "auto-bundle-pass",
      "exclusion-missing",
      "decision-unnamed",
      "small-low-risk",
    ]) {
      expect(
        t3.includes(needle),
        `step3-threading.md must name '${needle}' as part of the ` +
          "auto-bundle revision pass contract.",
      ).toBe(true);
    }
  });

  it("prd-template.md carries a ticked (bar-clearing) candidate sketch", () => {
    const tpl = read("flow-product-planning/templates/prd-template.md");
    expect(
      tpl.includes("- [x]"),
      "prd-template.md must sketch a ticked `- [x]` candidate line — a " +
        "candidate ships ticked only once its value-prop block clears the bar.",
    ).toBe(true);
  });

  it("flow-new-feature/SKILL.md and flow-pr-review/references/checklists/pattern-consistency.md both name the 'Bundled during implementation:' marker", () => {
    const nf = read("flow-new-feature/SKILL.md");
    const rc = read(
      "flow-pr-review/references/checklists/pattern-consistency.md",
    );
    expect(
      nf.includes("Bundled during implementation:"),
      "flow-new-feature/SKILL.md must name the verbatim " +
        "'Bundled during implementation:' PR-body marker for late-discovery bundling.",
    ).toBe(true);
    expect(
      rc.includes("Bundled during implementation:"),
      "flow-pr-review/references/checklists/pattern-consistency.md must name the same " +
        "verbatim marker so the review-side check stays anchored to the " +
        "implementation-side contract.",
    ).toBe(true);
  });

  it("the candidate-issues AskUserQuestion exemption is gone from AGENTS.md", () => {
    // Proven non-vacuous: this phrase matched exactly once in AGENTS.md at
    // the commit immediately before the candidate-issues form's retirement
    // (`git show HEAD~2:AGENTS.md` from the commit that retired it) and
    // matches zero times post-retirement. A phrase that already matched
    // zero pre-change (e.g. a line-wrapped substring) would be a vacuous
    // anchor — this one is not.
    expect(
      agentsContent.includes(
        "AskUserQuestion exemption: `/flow-pipeline` candidate-issues",
      ),
      "AGENTS.md must NOT reference the retired 'AskUserQuestion exemption: " +
        "`/flow-pipeline` candidate-issues' bullet — full retirement (option " +
        "(e)) means only the gate-override form remains authorised.",
    ).toBe(false);
  });

  it("the candidate-issues AskUserQuestion exemption is gone from .claude/rules/flow-supervisor-contracts.md", () => {
    expect(
      supervisorRulesContent.includes(
        "AskUserQuestion exemption: `/flow-pipeline` candidate-issues",
      ),
      ".claude/rules/flow-supervisor-contracts.md must NOT reference the retired " +
        "'AskUserQuestion exemption: `/flow-pipeline` candidate-issues' bullet — " +
        "full retirement (option (e)) means only the gate-override form remains authorised.",
    ).toBe(false);
  });

  it("the candidate-issues form's 'picks which orthogonal candidates' description is gone from references/git-workflow.md", () => {
    // Proven non-vacuous the same way as the AGENTS.md check above: this
    // exact phrase (on one line, unlike its line-wrapped AGENTS.md
    // counterpart) matched once pre-retirement and zero times now.
    const gw = fs.readFileSync(
      path.resolve(HERE, "..", "references", "git-workflow.md"),
      "utf8",
    );
    expect(
      gw.includes("picks which orthogonal candidates"),
      "references/git-workflow.md must NOT describe a form that " +
        "'picks which orthogonal candidates' — the candidate-issues " +
        "AskUserQuestion form is fully retired.",
    ).toBe(false);
  });

  it("flow-product-planning/SKILL.md defines the {{REVISION_OVERRIDE}} spawn block", () => {
    const pp = read("flow-product-planning/SKILL.md");
    expect(
      pp.includes("{{REVISION_OVERRIDE}}"),
      "flow-product-planning/SKILL.md must define the {{REVISION_OVERRIDE}} " +
        "omit-when-absent spawn block that forwards the REVISION marker.",
    ).toBe(true);
    expect(pp).toContain("Revision pass mode");
  });

  it("flow-pipeline/SKILL.md step 3 threads the REVISION marker, the --lint backstop, and the re-fire rule", () => {
    const fp = read("flow-pipeline/SKILL.md");
    expect(
      fp.includes("Revision-pass threading"),
      "flow-pipeline/SKILL.md must thread the REVISION marker on step-3 re-entry.",
    ).toBe(true);
    expect(fp).toContain("REVISION: <n>");
    expect(
      fp.includes("flow-candidate-issues --lint --plan-md-file"),
      "flow-pipeline/SKILL.md step 3 must run the --lint consistency backstop.",
    ).toBe(true);
    expect(
      fp.includes("decision-analysis-unchanged"),
      "flow-pipeline/SKILL.md must state the flow-plan-review re-fire rule keyed " +
        "on the decision-analysis-unchanged skip.",
    ).toBe(true);
    // The marker hash MUST be sourced from `--print-hash` on the final revised
    // plan, not the `ran:true` envelope's pre-revision hash (else the embedded
    // marker is stale and falsely re-fires the next pass). Lock in the fix.
    expect(
      fp.includes("flow-plan-review --print-hash"),
      "flow-pipeline/SKILL.md step 3 must embed the marker from " +
        "`flow-plan-review --print-hash` run on the final revised plan.",
    ).toBe(true);
  });
});

describe("design-artifact fidelity structural anchors", () => {
  // Freezes the cross-file design-fidelity contract: the per-site gate
  // phrases, the {{DESIGN_CONTEXT}} producer/consumer symmetry, and the
  // spec-shape symmetry between the schema module and the documented shape.
  // The two run-time consumer sites gate on the EPHEMERAL spec file's
  // existence; discovery is a PRODUCER — its gate is the
  // request-references-an-artifact judgment (spec.json does not exist at plan
  // time), so the three sites deliberately do NOT share one literal string.
  const designSpecSchemaContent = fs.readFileSync(
    path.resolve(HERE, "lib", "design-spec-schema.ts"),
    "utf8",
  );
  const prdTemplateContent = fs.readFileSync(
    path.resolve(
      HERE,
      "..",
      "skills",
      "pipeline",
      "flow-product-planning",
      "templates",
      "prd-template.md",
    ),
    "utf8",
  );

  const SPEC_GATE_PHRASE = "worktree-local `.flow-tmp/design/spec.json` exists";

  it("ui-smoke-pass.md opens the design-fidelity sub-pass with the spec-existence gate", () => {
    expect(
      uiSmokePassContent.includes(SPEC_GATE_PHRASE),
      "flow-pipeline references/ui-smoke-pass.md must gate its design-fidelity " +
        `sub-pass on the phrase '${SPEC_GATE_PHRASE}' — the zero-cost contract: ` +
        "no spec.json → the sub-pass does not exist. Renaming the phrase must " +
        "update this lint in the same commit (AGENTS.md anchored-phrase rule).",
    ).toBe(true);
    expect(
      uiSmokePassContent.includes("flow-design-spec"),
      "ui-smoke-pass.md must name the flow-design-spec helper.",
    ).toBe(true);
  });

  it("ui-validation-evidence.md opens the per-assertion walk with the spec-existence gate", () => {
    expect(
      uiValidationEvidenceContent.includes(SPEC_GATE_PHRASE),
      "pr-review references/ui-validation-evidence.md must gate its " +
        `design-fidelity per-assertion walk on the phrase '${SPEC_GATE_PHRASE}'.`,
    ).toBe(true);
    expect(
      uiValidationEvidenceContent.includes("flow-design-spec"),
      "ui-validation-evidence.md must name the flow-design-spec helper.",
    ).toBe(true);
    expect(
      uiValidationEvidenceContent.includes(".flow/design/foundation.md"),
      "ui-validation-evidence.md must document the model-C degradation to " +
        "foundation-conformance against the committed .flow/design/foundation.md.",
    ).toBe(true);
  });

  it("discovery-instructions.md carries the producer gate + the zero-cost-when-absent contract", () => {
    expect(
      discoveryInstructionsContent.includes(
        "the request references a design artifact",
      ),
      "product-planning discovery-instructions.md must gate the design-artifact " +
        "fidelity pre-pass on 'the request references a design artifact' — the " +
        "producer-side judgment gate (spec.json does not exist at plan time).",
    ).toBe(true);
    expect(
      discoveryInstructionsContent.includes("Zero-cost-when-absent"),
      "discovery-instructions.md must name the 'Zero-cost-when-absent' contract " +
        "— no artifact reference → no section, no files, no browser pass.",
    ).toBe(true);
    expect(
      discoveryUiContent.includes("Re-freeze is explicit-only"),
      "discovery-ui.md must state the explicit-only re-freeze policy " +
        "(a user redirect is the only trigger).",
    ).toBe(true);
  });

  it("{{DESIGN_CONTEXT}} is wired symmetrically across producer and consumers", () => {
    expect(
      coderContent.includes("{{DESIGN_CONTEXT}}"),
      "flow-coder/SKILL.md's spawn prompt template must carry the {{DESIGN_CONTEXT}} " +
        "placeholder (optional; the whole block omitted when the caller passed " +
        "none, so non-UI spawn prompts stay byte-identical).",
    ).toBe(true);
    expect(
      coderInstructionsContent.includes("DESIGN_CONTEXT"),
      "coder flow-coder-instructions/SKILL.md must consume DESIGN_CONTEXT as " +
        "REQUIRED context (read foundation.md/spec.json BEFORE the first UI " +
        "edit; conform every edit).",
    ).toBe(true);
    expect(
      newFeatureContent.includes("DESIGN_CONTEXT"),
      "flow-new-feature/SKILL.md Step 5 must produce the DESIGN_CONTEXT argument " +
        "(two-tier: foundation+spec / foundation-only; omit-when-absent).",
    ).toBe(true);
    for (const mode of [
      "foundation+spec mode",
      "foundation-only mode",
      "layout-only mode",
    ]) {
      expect(
        coderContextContent.includes(mode),
        `flow-new-feature/references/coder-context.md must carry the '${mode}' DESIGN_CONTEXT tier.`,
      ).toBe(true);
    }
  });

  it("design-spec-schema.ts and the documented spec shape agree on field names and tiers", () => {
    for (const key of [
      "surfaces",
      "assertions",
      "selector",
      "tier",
      "properties",
      "tolerancePx",
    ]) {
      expect(
        designSpecSchemaContent.includes(key),
        `bin/lib/design-spec-schema.ts must declare the '${key}' field.`,
      ).toBe(true);
      expect(
        discoveryUiContent.includes(key),
        `discovery-ui.md's documented spec shape must carry '${key}' ` +
          "— drift between the schema module and the documented shape silently " +
          "breaks the producer/consumer contract.",
      ).toBe(true);
    }
    for (const tier of ['"mechanical"', '"judged"']) {
      expect(
        designSpecSchemaContent.includes(tier),
        `design-spec-schema.ts must declare the ${tier} tier literal.`,
      ).toBe(true);
      expect(
        discoveryUiContent.includes(tier),
        `discovery-ui.md's spec shape must carry the ${tier} tier.`,
      ).toBe(true);
    }
  });

  it("prd-template.md carries the omit-when-empty ## Visual Spec sketch", () => {
    expect(
      /^## Visual Spec$/m.test(prdTemplateContent),
      "prd-template.md must carry the '## Visual Spec' section (omit-when-empty " +
        "sketch, placed after User Stories / Acceptance Criteria).",
    ).toBe(true);
  });

  it("manual-test-rubric.md forbids SUBJECTIVE-relabelling a Visual Spec assertion", () => {
    expect(
      manualTestRubricContent.includes("never `SUBJECTIVE: `-relabelled"),
      "manual-test-rubric.md must extend the prohibited-move guard: a Visual " +
        "Spec assertion is never `SUBJECTIVE: `-relabelled — its verdict belongs " +
        "to the flow-design-spec diff envelope or the side-by-side comparison.",
    ).toBe(true);
    expect(
      manualTestRubricContent.includes("author **exactly one** overall"),
      "manual-test-rubric.md must scope the SUBJECTIVE contract: exactly one " +
        "overall sign-off for artifact-referencing PRs; per-facet stays for " +
        "artifact-less non-trivial UI changes.",
    ).toBe(true);
  });

  it("flow-pr-review/SKILL.md 8c.iii points at the per-assertion walk", () => {
    expect(
      prReviewContent.includes("design-fidelity per-assertion walk"),
      "flow-pr-review/SKILL.md 8c.iii must point at the design-fidelity " +
        "per-assertion walk in references/ui-validation-evidence.md (terse " +
        "pointer; the walk body lives in the reference).",
    ).toBe(true);
  });

  it("Layout Intent is wired symmetrically across producer and consumers", () => {
    expect(
      discoveryUiContent.includes("### Layout Intent"),
      "discovery-ui.md must carry the '### Layout Intent' " +
        "authoring sub-section.",
    ).toBe(true);
    expect(
      discoveryUiContent.includes(
        "viewport-fill vs intrinsic vs scroll container",
      ),
      "discovery-ui.md's Layout Intent sub-section must require " +
        "the sizing-policy facet to name viewport-fill vs intrinsic vs " +
        "scroll container.",
    ).toBe(true);
    expect(
      discoveryUiContent.includes("the prose is normative"),
      "discovery-ui.md's Layout Intent sub-section must resolve " +
        "any topology-diagram/prose conflict to the prose.",
    ).toBe(true);
    expect(
      prdTemplateContent.includes("## Layout Intent"),
      "prd-template.md must carry the omit-when-empty '## Layout Intent' " +
        "thin-sketch section.",
    ).toBe(true);
    expect(
      coderContextContent.includes("layout-only mode"),
      "flow-new-feature/references/coder-context.md must add the third 'layout-only mode' " +
        "DESIGN_CONTEXT tier, additive alongside foundation+spec / " +
        "foundation-only.",
    ).toBe(true);
    expect(
      coderInstructionsContent.includes("Layout Intent"),
      "coder flow-coder-instructions/SKILL.md must consume a ratified " +
        "Layout Intent as a structural constraint the edit-applier may " +
        "never silently drop.",
    ).toBe(true);
    expect(
      coderContextContent.includes("Layout append"),
      "flow-new-feature/references/coder-context.md must keep the 'Layout append' paragraph that " +
        "threads the Layout Intent body into DESIGN_CONTEXT across every " +
        "mode — deleting it while keeping the 'layout-only mode' bullet " +
        "would silently drop the load-bearing threading this test exists " +
        "to freeze.",
    ).toBe(true);
    expect(
      coderContextContent.includes(
        "only the normative prose reaches the implementer",
      ),
      "flow-new-feature/references/coder-context.md's Layout append paragraph must keep stripping " +
        "fenced ASCII topology diagrams so only normative prose reaches " +
        "/flow-coder.",
    ).toBe(true);
  });

  it("discovery-ui.md carries the spec.json properties-map worked example and self-validate step", () => {
    expect(
      discoveryUiContent.includes(
        '"grid-template-columns": "repeat(auto-fill, minmax(240px, 1fr))"',
      ),
      "discovery-ui.md 1.6(c) must carry a worked example whose " +
        "'properties' is a {prop: extracted-value} map, not a bare array of " +
        "property names.",
    ).toBe(true);
    expect(
      discoveryUiContent.includes(
        "flow-design-spec validate .flow-tmp/design/spec.json",
      ),
      "discovery-ui.md 1.6(c) must instruct the discovery " +
        "subagent to self-validate the frozen spec.json before proceeding.",
    ).toBe(true);
  });

  it("flow-pipeline/SKILL.md step 3 carries the design-spec validation backstop", () => {
    expect(
      content.includes("flow-design-spec validate"),
      "flow-pipeline/SKILL.md step 3 must run 'flow-design-spec validate' " +
        "as a deterministic, advisory backstop before plan-pending-review.",
    ).toBe(true);
    expect(
      content.includes(".flow-tmp/design/spec.json"),
      "flow-pipeline/SKILL.md's design-spec validation backstop must " +
        "existence-gate on .flow-tmp/design/spec.json.",
    ).toBe(true);
    expect(
      content.includes("DESIGN_SPEC_REASON"),
      "flow-pipeline/SKILL.md's design-spec backstop must thread " +
        "DESIGN_SPEC_REASON into the awaiting-approval gate render's " +
        "--why string — the banner-blindness mitigation this backstop " +
        "exists to provide.",
    ).toBe(true);
    expect(
      content.includes("design spec INVALID: $DESIGN_SPEC_REASON"),
      "flow-pipeline/SKILL.md must keep the '--why \"...; design spec " +
        "INVALID: $DESIGN_SPEC_REASON\"' threading in both the feature " +
        "and tension-flag awaiting-approval gate renders.",
    ).toBe(true);
  });
});

describe("module-status conditional-degradation guards (flow-pipeline/SKILL.md, discovery-instructions.md, AGENTS.md)", () => {
  // Pins the `flow-module-status` runtime-gate call sites so a future edit
  // can't silently drop the precheck: Step 7's Copilot request/wait guard,
  // Step 3's forced-research + cross-model plan-review guards, and the
  // AGENTS.md `## Don'ts` convention naming `--check-skill` for optional-
  // module skill deferrals. These are structural anchors, not behavior
  // tests — the runtime contract itself is unit-tested at
  // bin/flow-module-status.test.ts and bin/lib/module-status.test.ts.
  it("flow-pipeline/SKILL.md Step 7 gates the Copilot request path on the copilot module", () => {
    expect(content).toContain("flow-module-status --check copilot");
  });

  it("flow-pipeline/SKILL.md Step 3 gates both the forced-research fan-out and the cross-model plan review on the research module", () => {
    const matches = content.match(/flow-module-status --check research/g) ?? [];
    expect(
      matches.length,
      "flow-pipeline/SKILL.md must carry 'flow-module-status --check research' " +
        "at least twice — once before the forced-research flow-research-run " +
        "block, once before the cross-model flow-plan-review block.",
    ).toBeGreaterThanOrEqual(2);
  });

  it("discovery-research.md (Step 1.5) gates the flow-delegate-fanout research fan-out on the research module", () => {
    expect(discoveryResearchContent).toContain(
      "flow-module-status --check research",
    );
  });

  it("AGENTS.md ## Don'ts names the check-skill convention for optional-module skill deferrals", () => {
    expect(agentsContent).toContain("check-skill");
  });
});

describe("prompt-intent-sanity-check structural anchors", () => {
  it("flow-pipeline/SKILL.md Step 1 carries the Prompt sanity gate sub-step", () => {
    expect(content).toContain("Prompt sanity gate");
  });

  it("flow-pipeline/SKILL.md Prompt sanity gate names all three verdicts and the escalation tag", () => {
    expect(content).toContain("prompt-contradiction");
    for (const verdict of ["sound", "suspect", "contradicted"]) {
      expect(content).toContain(verdict);
    }
  });

  it("references/prompt-sanity.md exists and carries the three-verdict enum", () => {
    const promptSanityPath = path.resolve(
      HERE,
      "..",
      "skills",
      "pipeline",
      "flow-pipeline",
      "references",
      "prompt-sanity.md",
    );
    expect(fs.existsSync(promptSanityPath)).toBe(true);
    const promptSanityContent = fs.readFileSync(promptSanityPath, "utf8");
    expect(promptSanityContent).toContain("prompt-contradiction");
    for (const verdict of ["sound", "suspect", "contradicted"]) {
      expect(promptSanityContent).toContain(verdict);
    }
  });

  it("flow-pipeline/SKILL.md carries the Solution fit and Existing code lines and the SOLUTION-FIT: thread marker", () => {
    expect(content).toContain("Solution fit:");
    expect(content).toContain("SOLUTION-FIT:");
    expect(content).toContain("Existing code:");
  });

  it("flow-pipeline/SKILL.md Prompt sanity gate names the wrong-repo escalation", () => {
    expect(content).toContain("wrong-repo");
  });

  it("references/prompt-sanity.md carries the Repo-fit check and wrong-repo sub-tag", () => {
    const promptSanityContent = fs.readFileSync(
      path.resolve(
        HERE,
        "..",
        "skills",
        "pipeline",
        "flow-pipeline",
        "references",
        "prompt-sanity.md",
      ),
      "utf8",
    );
    expect(promptSanityContent).toContain("Repo-fit check");
    expect(promptSanityContent).toContain("wrong-repo");
  });

  it("flow-pr-review/SKILL.md Step 3 carries the diff-only intent-guess sub-step and blindness prose", () => {
    expect(prReviewContent).toContain("intent-guess");
    expect(prReviewContent).toContain("flow-review-intent-guess");
    expect(prReviewContent).toContain("Diff-only context");
  });

  it("agents/flow-review-intent-guess.md carries the blindness contract and never names Bash", () => {
    const intentGuessAgentPath = path.resolve(
      HERE,
      "..",
      "agents",
      "core",
      "flow-review-intent-guess.md",
    );
    expect(fs.existsSync(intentGuessAgentPath)).toBe(true);
    const intentGuessAgentContent = fs.readFileSync(
      intentGuessAgentPath,
      "utf8",
    );
    expect(intentGuessAgentContent).toContain("Blindness contract");
    expect(intentGuessAgentContent).not.toContain("Bash");
  });

  it("flow-pr-review/SKILL.md carries the ## 3.6 Intent-mismatch resolution heading", () => {
    expect(prReviewContent).toContain("## 3.6");
    expect(prReviewContent).toContain("Intent-mismatch resolution");
  });

  it("references/escalation-recipes.md registers the intent-drift recipe", () => {
    const escalationRecipesPath = path.resolve(
      HERE,
      "..",
      "skills",
      "pipeline",
      "flow-pr-review",
      "references",
      "escalation-recipes.md",
    );
    const escalationRecipesContent = fs.readFileSync(
      escalationRecipesPath,
      "utf8",
    );
    expect(escalationRecipesContent).toContain("## `intent-drift`");
  });

  it("references/intent-mismatch-resolution.md carries the ladder's verdict enum and the gate item", () => {
    const p = path.resolve(
      HERE,
      "..",
      "skills",
      "pipeline",
      "flow-pr-review",
      "references",
      "intent-mismatch-resolution.md",
    );
    expect(fs.existsSync(p)).toBe(true);
    const c = fs.readFileSync(p, "utf8");
    for (const v of [
      "match",
      "benign-divergence",
      "scope-drift",
      "fundamental",
    ]) {
      expect(c).toContain(v);
    }
    expect(c).toContain("- [ ] DECISION: confirm scope drift is intentional");
    expect(c).toContain("NEEDS HUMAN: intent-drift");
  });

  it("references/intent-mismatch-resolution.md invokes the flow-intent-resolution-schema validator", () => {
    const p = path.resolve(
      HERE,
      "..",
      "skills",
      "pipeline",
      "flow-pr-review",
      "references",
      "intent-mismatch-resolution.md",
    );
    const c = fs.readFileSync(p, "utf8");
    expect(
      c.includes("flow-intent-resolution-schema --validate"),
      "references/intent-mismatch-resolution.md must invoke " +
        "'flow-intent-resolution-schema --validate' so Step 3.6 self-validates " +
        "its artifact before proceeding.",
    ).toBe(true);
  });

  it("wires --intent-resolution at the post-review terminal snapshot sites", () => {
    const matches =
      content.match(/flow-pipeline-summary[^\n]*--intent-resolution/g) ?? [];
    expect(
      matches.length,
      "flow-pipeline SKILL.md must pass '--intent-resolution' at every terminal flow-pipeline-summary site so the INTENT section is sourced.",
    ).toBeGreaterThanOrEqual(5);
  });

  it("flow-pipeline/SKILL.md agent table Multi-Agent Review exemption still counts eight total", () => {
    const matches = content.match(/Task-tool exemption #\d+:/g) ?? [];
    expect(matches.length).toBe(8);
  });
});

describe("N-port sentinel doc wiring (AGENTS.md ↔ UI references ↔ SKILL.md resource cleanup)", () => {
  const REPO_ROOT = path.resolve(HERE, "..");
  const UI_SMOKE_PASS_PATH = path.join(
    REPO_ROOT,
    "skills",
    "pipeline",
    "flow-pipeline",
    "references",
    "ui-smoke-pass.md",
  );
  const UI_VALIDATION_EVIDENCE_PATH = path.join(
    REPO_ROOT,
    "skills",
    "pipeline",
    "flow-pr-review",
    "references",
    "ui-validation-evidence.md",
  );
  const INLINE_ONLY_RULE =
    "**Port and URL overrides are passed INLINE to the launch subprocess (env vars / CLI flags) and are NEVER written to `.env.local`, `.env`, or any other file.**";

  it(".claude/rules/flow-bin-conventions.md carries the 'Don't write test-time port or URL overrides to a file.' bullet", () => {
    expect(binRulesContent).toContain(
      "Don't write test-time port or URL overrides to a file.",
    );
  });

  it("both UI references carry the verbatim inline-only rule naming .env.local", () => {
    for (const p of [UI_SMOKE_PASS_PATH, UI_VALIDATION_EVIDENCE_PATH]) {
      const content = fs.readFileSync(p, "utf8");
      expect(
        content,
        `${p} must carry the verbatim inline-only rule`,
      ).toContain(INLINE_ONLY_RULE);
      expect(content).toContain(".env.local");
    }
  });

  it("flow-pipeline/SKILL.md resource-cleanup list carries the agent-written-file class", () => {
    const content = readPipelineSkillCorpus();
    expect(content).toContain("**Agent-written env/config files**");
  });
});

describe("pause-output contract wiring lint", () => {
  // Mirrors the `pipeline-snapshot wiring lint` idiom: pins the
  // pause-output contract file, its slot vocabulary, and every wired
  // pause site so a future edit cannot silently drop the structure.
  // Extend-on-add rule: any NEW pause site (a turn-ending user-facing
  // reply or report in any SKILL.md) must reference
  // pause-output-contract.md AND be added to WIRED_SKILLS below.
  const REPO_ROOT = path.resolve(HERE, "..");
  const CONTRACT_PATH = path.join(
    REPO_ROOT,
    "skills",
    "pipeline",
    "flow-pipeline",
    "references",
    "pause-output-contract.md",
  );
  const SLOT_LABELS = [
    "**TLDR:**",
    "**Unsolved:**",
    "**Needs attention:**",
    "**Manual action:**",
    "**Untracked:**",
    "**Next action:**",
  ];
  // Enumerated by NAME, not a directory glob (scout PLAN-DEVIATION:
  // flow-new-feature / flow-verify live under skills/pipeline/, not
  // skills/universal/).
  const WIRED_SKILLS = [
    "skills/pipeline/flow-epic-create/SKILL.md",
    "skills/pipeline/flow-epic-run/SKILL.md",
    "skills/pipeline/flow-pr-review/SKILL.md",
    "skills/pipeline/flow-product-planning/SKILL.md",
    "skills/pipeline/flow-new-feature/SKILL.md",
    "skills/pipeline/flow-verify/SKILL.md",
    "skills/universal/flow-refactoring/SKILL.md",
    "skills/universal/flow-testing/SKILL.md",
    "skills/universal/flow-research/SKILL.md",
    "skills/universal/flow-ui-ux/SKILL.md",
    "skills/universal/flow-deliberate/SKILL.md",
  ];

  it("the contract file exists and carries the six literal slot labels", () => {
    const c = fs.readFileSync(CONTRACT_PATH, "utf8");
    for (const label of SLOT_LABELS) {
      expect(
        c.includes(label),
        `pause-output-contract.md must define the literal slot label ${label}`,
      ).toBe(true);
    }
  });

  it("pause-output-contract.md carries the Ceiling section", () => {
    const c = fs.readFileSync(CONTRACT_PATH, "utf8");
    expect(c).toMatch(/^## Ceiling$/m);
    expect(c).toMatch(/~12\s*lines?/);
    expect(c).toContain("≤2 bullets per slot");
  });

  it("pause-output-contract.md carries the four Definitions", () => {
    const c = fs.readFileSync(CONTRACT_PATH, "utf8");
    expect(c).toMatch(/^## Definitions$/m);
    expect(c).toContain("**Meaningful deviation**");
    expect(c).toContain("**High-stakes decision**");
    expect(c).toContain("**Untracked**");
    expect(c).toContain("**Count line**");
    expect(c).toContain("**Manual action split**");
    expect(c).toContain('**"Give me the technical version"**');
    expect(c).toContain("**Q&A answers live above the block**");
  });

  it("no legacy pause slot label survives under skills/ or references/", () => {
    // Extend-on-add rule: this is the mechanical form of Task 2's
    // acceptance grep (`! grep -rnE '**(Went wrong|Remaining|Needs your
    // review|Notes):**' skills references`) — an fs walk over every
    // `.md` under skills/**/*.md and references/*.md, so CI catches a
    // reintroduced legacy label without needing the shell one-liner.
    const LEGACY_LABELS = [
      "**Went wrong:**",
      "**Remaining:**",
      "**Needs your review:**",
      "**Notes:**",
    ];
    function walk(dir: string): string[] {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walk(full));
        else if (entry.name.endsWith(".md")) out.push(full);
      }
      return out;
    }
    const roots = [
      path.join(REPO_ROOT, "skills"),
      path.join(REPO_ROOT, "references"),
    ];
    const offenders: string[] = [];
    for (const root of roots) {
      for (const file of walk(root)) {
        const c = fs.readFileSync(file, "utf8");
        for (const label of LEGACY_LABELS) {
          if (c.includes(label)) {
            offenders.push(`${path.relative(REPO_ROOT, file)}: ${label}`);
          }
        }
      }
    }
    expect(
      offenders,
      `Legacy pause slot labels survive: ${JSON.stringify(offenders)}. ` +
        "Replace with the six-slot vocabulary (TLDR/Unsolved/Needs " +
        "attention/Manual action/Untracked/Next action).",
    ).toEqual([]);
  });

  it("flow-pipeline/SKILL.md references pause-output-contract.md at ≥9 pause sites", () => {
    const c = readPipelineSkillCorpus();
    // Strip HTML comments first so the extend-on-add sentinel comments
    // (`<!-- any new pause site below must reference
    // pause-output-contract.md -->`) don't inflate the count — only the
    // backticked in-prose reference form counts as a real wired site.
    const stripped = c.replace(/<!--[\s\S]*?-->/g, "");
    const matches =
      stripped.match(/`references\/pause-output-contract\.md`/g) ?? [];
    expect(
      matches.length,
      "flow-pipeline SKILL.md must reference `references/pause-output-contract.md` " +
        "at each of its ten informal pause sites (triage clarification, plan " +
        "summary, checkpoint nudge, approval clarification, gated feedback, " +
        "post-render QA, resume-mode terminal QA, step-1 intent interview, " +
        "step-3 question-gate interview, and the tenth site — the Step-3 " +
        "blind method survey's method pause).",
    ).toBeGreaterThanOrEqual(10);
  });

  it("the 'At most one question-gate fire per pipeline' paragraph documents the per-source method-pause carve-out", () => {
    const c = readPipelineSkillCorpus();
    const m = c.match(
      /\*\*At most one question-gate fire per pipeline\.\*\*[\s\S]*?(?=\n\n)/,
    );
    expect(
      m,
      "flow-pipeline/SKILL.md must carry the 'At most one question-gate " +
        "fire per pipeline.' paragraph.",
    ).not.toBeNull();
    const paragraph = m ? m[0] : "";
    expect(
      paragraph.includes("method pause"),
      "the question-gate-fire paragraph must name the 'method pause' as a distinct source.",
    ).toBe(true);
    expect(
      paragraph.includes("per-source"),
      "the question-gate-fire paragraph must state the counter is scoped 'per-source'.",
    ).toBe(true);
  });

  it("each wired sibling SKILL.md references the contract via a resolvable cross-skill path", () => {
    expect(
      fs.existsSync(CONTRACT_PATH),
      "the cross-skill path flow-pipeline/references/pause-output-contract.md " +
        "must resolve to an existing file from the repo tree",
    ).toBe(true);
    for (const rel of WIRED_SKILLS) {
      const c = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
      expect(
        c.includes("flow-pipeline/references/pause-output-contract.md"),
        `${rel} must reference the cross-skill path ` +
          "flow-pipeline/references/pause-output-contract.md at its " +
          "turn-ending pause site",
      ).toBe(true);
    }
  });

  it("AGENTS.md carries the binding pause-point bullet", () => {
    const c = fs.readFileSync(path.join(REPO_ROOT, "AGENTS.md"), "utf8");
    expect(c).toContain("**Structure every pause-point message.**");
  });

  it("interview-playbook.md ships no AskUserQuestion site and no numeric question/round cap", () => {
    // Converts the PR's two one-shot Test Steps checklist greps into a
    // durable regression: the intent interview (adaptive) is a one-form-rule
    // exemption (no new AskUserQuestion form) with an explicit no-numeric-cap
    // user clarification, and a future edit to interview-playbook.md could
    // silently reintroduce either without any signal short of this lint.
    const c = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "skills",
        "pipeline",
        "flow-pipeline",
        "references",
        "interview-playbook.md",
      ),
      "utf8",
    );
    expect(c).not.toMatch(/AskUserQuestion/);
    expect(c).not.toMatch(
      /at most \d+ questions|≤ ?\d+ questions|maximum of \d+ (questions|rounds)/i,
    );
  });

  it("step 1's intent interview persists the digest at ask time, not only after the answer", () => {
    // Live-pipeline regression (PR #637): driving a real `flow feature
    // create` battery showed step 1 writing `--phase
    // triage-pending-interview` with NO `--interview-stdin`, because the
    // only persistence instruction sat after answer-parsing. The pause
    // between asking and answering is exactly the /clear-and-crash
    // window, so `state.interview` was absent at the one phase a resume
    // can land on mid-interview — leaving flow-resume-decide's step-1 row
    // with an empty `.context.interview` and forcing it to re-derive a
    // renumbered frontier, breaking the stable-Q<n> contract the compact
    // `3a` answer form depends on. Step 3's question gate does not share
    // the bug (its battery survives on disk at
    // .flow-tmp/interview-questions.md), which is why this pins step 1
    // specifically.
    const c = readPipelineSkillCorpus().replace(/\s+/g, " ");
    const askTimeWrite =
      /flow-state-update --phase triage-pending-interview --interview-stdin/;
    expect(
      askTimeWrite.test(c),
      "step 1 must write the phase together with --interview-stdin so the " +
        "battery survives the pause it ends the turn on",
    ).toBe(true);
    expect(
      c.includes("still-open"),
      "the ask-time digest must carry this round's questions at still-open",
    ).toBe(true);
  });

  it("references/output-style.md carries the section and both carve-outs", () => {
    // Normalize hard-wrapped prose so the carve-out phrases match
    // regardless of where the 72-col wrap falls.
    const c = fs
      .readFileSync(
        path.join(REPO_ROOT, "references", "output-style.md"),
        "utf8",
      )
      .replace(/\s+/g, " ");
    expect(c).toContain("## Structure every pause-point message");
    expect(
      c.includes(
        "except pause-point messages, which always use the labeled pause-block slots",
      ),
      "the 'Calibrate length to task.' bullet must carry the pause-point carve-out",
    ).toBe(true);
    expect(
      c.includes("that turn MUST end in a pause block"),
      "the 'No end-of-turn summary unless asked.' bullet must carry the " +
        "pause-point carve-out",
    ).toBe(true);
  });

  it("the three discovery-return sites agree on the same label vocabulary (lockstep-drift guard)", () => {
    // Match the backticked/bolded rendered form, not a bare substring —
    // a bare "Research:" match is also satisfied by unrelated tokens like
    // `forceResearch: true`, which would let a drifted label pass.
    const DISCOVERY_LABELS = [
      "`Problem:`",
      "`Tasks:`",
      "`Candidates:`",
      "`Top assumptions:`",
      "`Research:`",
      "`Vetting verdict:`",
    ];
    const sites = [
      "skills/pipeline/flow-product-planning/SKILL.md",
      "skills/pipeline/flow-product-planning/references/discovery-instructions.md",
      "agents/core/flow-discovery.md",
    ];
    for (const rel of sites) {
      const c = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
      for (const label of DISCOVERY_LABELS) {
        expect(
          c.includes(label),
          `${rel} must carry the discovery-return label ${label} — the ` +
            "three return-contract sites must agree verbatim on the bullet set",
        ).toBe(true);
      }
      expect(
        /one short paragraph \(3|one-paragraph summary \(3–5 sentences\) — the problem statement/.test(
          c,
        ),
        `${rel} must not retain the old paragraph-grained discovery return contract`,
      ).toBe(false);
    }
  });

  it("pause-output-contract.md carries the Language contract section", () => {
    const c = fs.readFileSync(CONTRACT_PATH, "utf8");
    expect(c).toContain("## Language contract");
  });

  it("references/output-style.md carries the impact-first-language section", () => {
    const c = fs.readFileSync(
      path.join(REPO_ROOT, "references", "output-style.md"),
      "utf8",
    );
    expect(c).toContain("## Explain problems impact-first in plain language");
  });

  it("templates/references/agent-conduct.md carries the impact-first-language bullet", () => {
    expect(agentsTemplateRefAgentConductContent).toContain(
      "**Explain problems impact-first in plain language.**",
    );
  });

  it("the pause TLDR rule carries the was -> now framing and its worked pairs", () => {
    const c = flat(fs.readFileSync(CONTRACT_PATH, "utf8"));
    const gate = flat(
      fs.readFileSync(
        path.join(
          REPO_ROOT,
          "skills",
          "pipeline",
          "flow-pipeline",
          "references",
          "phases",
          "shared-gate-contracts.md",
        ),
        "utf8",
      ),
    );
    for (const [label, content] of [
      ["pause-output-contract.md", c],
      ["shared-gate-contracts.md", gate],
    ] as const) {
      expect(
        content.includes("what was wrong or missing before"),
        `${label} must state the was -> now TLDR rule.`,
      ).toBe(true);
    }
    for (const phrase of [
      "**Change summary, fix-shaped (plan ready):**",
      "**Change summary, feature-shaped (merged):**",
      "naming the change the pipeline was making",
    ]) {
      expect(
        c.includes(phrase),
        `pause-output-contract.md must carry '${phrase}'.`,
      ).toBe(true);
    }
    const after = c.match(
      /\*\*Change summary, fix-shaped \(plan ready\):\*\* > Before:.*? > After: (.*?) \*\*Change summary, feature-shaped/,
    );
    expect(
      after,
      "the fix-shaped pair must carry an After sentence",
    ).not.toBeNull();
    expect(
      after![1].includes("`"),
      "the fix-shaped After sentence must carry no command, flag, or file name (no backticks).",
    ).toBe(false);
  });

  it("the plan-ready, gated, and merged TLDR placeholders carry the was -> now template", () => {
    const phasesDir = path.join(
      REPO_ROOT,
      "skills",
      "pipeline",
      "flow-pipeline",
      "references",
      "phases",
    );
    for (const file of [
      "step-03-plan.md",
      "step-07-ci-wait.md",
      "step-09-gate.md",
      "step-11-follow-ups.md",
    ]) {
      expect(
        flat(fs.readFileSync(path.join(phasesDir, file), "utf8")).includes(
          "used to <problem>; now <new behaviour>",
        ),
        `${file} must carry the TLDR template 'used to <problem>; now <new behaviour>'.`,
      ).toBe(true);
    }
  });

  it("the needs-human TLDR placeholders name the change the pipeline was making", () => {
    const phasesDir = path.join(
      REPO_ROOT,
      "skills",
      "pipeline",
      "flow-pipeline",
      "references",
      "phases",
    );
    for (const file of [
      "failure-paths.md",
      "step-07-ci-wait.md",
      "step-09-gate.md",
    ]) {
      expect(
        flat(fs.readFileSync(path.join(phasesDir, file), "utf8")).includes(
          "naming the change the pipeline was making",
        ),
        `${file} must carry the escalation TLDR clause 'naming the change the pipeline was making'.`,
      ).toBe(true);
    }
  });

  it("every GATED render in step 9 reads the verdict's uiSignoff, and the route allowlist is unchanged", () => {
    const refs = path.join(
      REPO_ROOT,
      "skills",
      "pipeline",
      "flow-pipeline",
      "references",
    );
    const step9 = flat(
      fs.readFileSync(path.join(refs, "phases", "step-09-gate.md"), "utf8"),
    );
    const renders = step9.split("flow-gate-summary --status gated").slice(1);
    expect(renders.length).toBeGreaterThanOrEqual(2);
    for (const tail of renders) {
      expect(
        tail.slice(0, 1200).includes("--signoff-file"),
        "every `flow-gate-summary --status gated` mention in step-09-gate.md must pass --signoff-file.",
      ).toBe(true);
    }
    const WRITE =
      'flow-gate-decide "$PR" > "$WORKTREE/.flow-tmp/gate-verdict.json"';
    const READ =
      "--signoff-file <(jq -c '.uiSignoff // empty' \"$WORKTREE/.flow-tmp/gate-verdict.json\" 2>/dev/null)";
    expect(step9).toContain(
      'printf \'%s\' "$RESULT" > "$WORKTREE/.flow-tmp/gate-verdict.json"',
    );
    expect(step9).toContain(WRITE);
    // main table row, the pr-not-owned/not-gated prose re-render, the non-affirmative re-render
    expect(step9.split(READ).length - 1).toBeGreaterThanOrEqual(3);
    expect(step9).toContain("The only two routes from `gated` to merged");
    expect(step9).not.toContain("list `UI review: <uiReview.reason>`");
    const redirect = flat(
      fs.readFileSync(path.join(refs, "redirect-handling.md"), "utf8"),
    );
    expect(redirect).toContain(WRITE);
    // override refusal re-render and non-affirmative re-render
    expect(redirect.split(READ).length - 1).toBeGreaterThanOrEqual(1);
    expect(redirect).toContain("(same `--signoff-file` argument)");
    expect(redirect.split("--signoff-file").length - 1).toBeGreaterThanOrEqual(
      3,
    );
  });

  it("step 9 rows never read a verdict variable set by an earlier Bash call", () => {
    const step9 = flat(
      fs.readFileSync(
        path.join(
          REPO_ROOT,
          "skills",
          "pipeline",
          "flow-pipeline",
          "references",
          "phases",
          "step-09-gate.md",
        ),
        "utf8",
      ),
    );
    for (const stale of [
      '"$REASON"',
      "$VALIDATION_ITEMS",
      "printf '%s' \"$RESULT\" \\| jq",
    ]) {
      expect(
        step9.includes(stale),
        `step-09-gate.md must read ${stale} from gate-verdict.json, not a shell variable that does not survive across Bash calls.`,
      ).toBe(false);
    }
    expect(step9).toContain(
      "PR_URL=$(jq -r '.prUrl // empty' \"$WORKTREE/.flow-tmp/gate-verdict.json\")",
    );
  });

  it("the step-8c driver shoots a dark-mode SUBJECTIVE item in dark", () => {
    const driver = flat(
      fs.readFileSync(
        path.join(
          REPO_ROOT,
          "skills",
          "pipeline",
          "flow-ui-driver-instructions",
          "SKILL.md",
        ),
        "utf8",
      ),
    );
    expect(driver).toContain(
      'take every size again in dark: `emulate` with `colorScheme: "dark"`',
    );
    expect(driver).toContain("`-dark` token");
    expect(driver).toContain('reason: "partial: app has no dark scheme"');
  });

  it("no skill or PR-template file still documents a 25-word TLDR cap", () => {
    const stale = /(≤|<=)25 words|25 words or fewer|25-word/;
    const hits: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (stale.test(fs.readFileSync(full, "utf8"))) hits.push(full);
      }
    };
    walk(path.join(REPO_ROOT, "skills"));
    walk(path.join(REPO_ROOT, ".github"));
    expect(hits).toEqual([]);
  });

  it("pause-output-contract.md carries the Step contract section", () => {
    const c = fs.readFileSync(CONTRACT_PATH, "utf8");
    expect(c).toContain("## Step contract");
  });

  it("pause-output-contract.md's Step contract carries its three carve-outs", () => {
    // Mirrors the stricter idiom two precedents up in this same file (the
    // output-style.md carve-out pin at :6837 and the Precondition-
    // concreteness anchored-phrase pin at :4766-4796): pinning only the
    // heading lets a future edit delete carve-out 2 (Test Steps are never
    // renumbered — the one whose loss silently flips every gated PR to
    // auto-merge) while every other test stays green.
    const c = fs.readFileSync(CONTRACT_PATH, "utf8").replace(/\s+/g, " ");
    expect(c).toContain("## Step contract");
    expect(c).toContain("never padded into a one-item numbered list");
    expect(c).toContain("never** renumbered to ordinals");
    expect(c).toContain("numbering a recap of what already happened");
  });

  it("the two new authoring sites defer to the Step contract by name and carry the never-renumber carve-out", () => {
    const discovery = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "skills",
        "pipeline",
        "flow-product-planning",
        "references",
        "discovery-instructions.md",
      ),
      "utf8",
    );
    const rubric = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "skills",
        "pipeline",
        "flow-pr-review",
        "references",
        "manual-test-rubric.md",
      ),
      "utf8",
    );
    for (const [name, c] of [
      ["discovery-instructions.md", discovery],
      ["manual-test-rubric.md", rubric],
    ] as const) {
      expect(
        c.includes("Step contract"),
        `${name} must defer to the Step contract by name — dropping the ` +
          "reference silently orphans the requirement",
      ).toBe(true);
      expect(
        c.includes("NEVER renumbered") || c.includes("never renumbered"),
        `${name} must carry the never-renumber carve-out`,
      ).toBe(true);
    }
  });

  it("references/output-style.md carries the scannable-numbered-steps section", () => {
    const c = fs.readFileSync(
      path.join(REPO_ROOT, "references", "output-style.md"),
      "utf8",
    );
    expect(c).toContain("## Emit instructions as scannable numbered steps");
  });

  it("AGENTS.md and templates/references/agent-conduct.md carry the numbered-steps bullet", () => {
    const agentsC = fs.readFileSync(path.join(REPO_ROOT, "AGENTS.md"), "utf8");
    expect(agentsC).toContain(
      "**Emit instructions as scannable numbered steps.**",
    );
    expect(agentsTemplateRefAgentConductContent).toContain(
      "**Emit instructions as scannable numbered steps.**",
    );
  });

  it("references/output-style.md carries the product-lens impact-first section", () => {
    // Deliberately NOT mirrored into templates/AGENTS.md.template — this
    // rule's cross-repo delivery lives in the user's own global
    // ~/.claude/CLAUDE.md (managed outside this repo — flow ships nothing
    // it doesn't manage), and a repo's own AGENTS.md rules win by
    // precedence, so a template mirror would duplicate delivery paths
    // rather than add coverage.
    const c = fs.readFileSync(
      path.join(REPO_ROOT, "references", "output-style.md"),
      "utf8",
    );
    expect(c).toContain(
      "## Frame every explanation impact-first for a product-lens reader",
    );
    expect(c).toContain("### Where impact-first does NOT apply");
    expect(c).toContain("### Per-stage focus");
  });

  it("pause-output-contract.md carries the explanatory-content widening sentence", () => {
    const c = fs.readFileSync(CONTRACT_PATH, "utf8").replace(/\s+/g, " ");
    expect(c).toContain(
      "Explanatory content in any slot follows rules 1–2 as well",
    );
  });

  it("no .md file under skills/ probes the legacy ~/.claude/agents/ location", () => {
    // The three-tier legacy-bare-name resolution tier was collapsed to two
    // tiers (plugin-qualified → general-purpose) across every spawn-site
    // guard. This is a negative repo-wide guard against reintroducing the
    // `~/.claude/agents/` probe anywhere under skills/ — scoped to skills/
    // ONLY, never bin/ (bin/lib/setup.ts legitimately still references it
    // for the sweep-migration path).
    const skillsRoot = path.join(REPO_ROOT, "skills");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile() && entry.name.endsWith(".md")) {
          const c = fs.readFileSync(full, "utf8");
          if (c.includes(".claude/agents")) {
            offenders.push(path.relative(REPO_ROOT, full));
          }
        }
      }
    };
    walk(skillsRoot);
    expect(
      offenders,
      `The following skills/ .md files reference the legacy '.claude/agents' ` +
        `location, which no live spawn-site guard resolves against anymore: ` +
        `${offenders.join(", ")}`,
    ).toEqual([]);
  });

  it("no inline code span is split across a hard line-wrap in review checklist files", () => {
    // Scoped deliberately to the six per-lens checklist files, NOT a repo-wide
    // scan — a repo-wide scan flags ~177 pre-existing spans elsewhere; the
    // wider sweep is a filed follow-up, not this guard's job. CommonMark/GFM
    // inline code spans cannot contain an unescaped line break: a span whose
    // opening backtick lands on one line and closing backtick on the next
    // breaks exact-string grep anchors that cite the span later, even though
    // rendering is (mostly) unaffected — some renderers merge the tokens
    // instead, but the anchor breakage is the reason this guard exists.
    const findBrokenInlineSpans = (content: string): { line: number }[] => {
      const lines = content.split("\n");
      const offenders: { line: number }[] = [];
      let inFence = false;
      let pendingOpenLine: number | null = null;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^\s*```/.test(line)) {
          inFence = !inFence;
          pendingOpenLine = null;
          continue;
        }
        if (inFence) continue;
        if (line.trim() === "") {
          // Paragraph boundary — an unclosed span here isn't "split across a
          // hard line-wrap within a paragraph"; drop any pending state.
          pendingOpenLine = null;
          continue;
        }
        // Strip complete double-backtick spans (CommonMark's escape for
        // embedding a literal backtick, e.g. `` `$` ``) before counting —
        // otherwise their odd per-span backtick total corrupts the parity
        // check on an otherwise-fully-closed line.
        const stripped = line.replace(/``[^`]*``/g, "");
        const backtickCount = (stripped.match(/`/g) || []).length;
        if (pendingOpenLine !== null) {
          if (backtickCount > 0) {
            offenders.push({ line: pendingOpenLine });
          }
          pendingOpenLine = null;
        }
        if (backtickCount % 2 === 1) {
          pendingOpenLine = i + 1;
        }
      }
      return offenders;
    };

    const checklistsDir = path.join(
      REPO_ROOT,
      "skills",
      "pipeline",
      "flow-pr-review",
      "references",
      "checklists",
    );
    const offenders: string[] = [];
    for (const name of fs.readdirSync(checklistsDir)) {
      if (!name.endsWith(".md")) continue;
      const full = path.join(checklistsDir, name);
      const content = fs.readFileSync(full, "utf8");
      for (const { line } of findBrokenInlineSpans(content)) {
        offenders.push(`${path.relative(REPO_ROOT, full)}:${line}`);
      }
    }
    expect(
      offenders,
      `The following review checklist files split an inline code span across ` +
        `a hard line-wrap (opening backtick on one line, closing on the next): ` +
        `${offenders.join(", ")}. Wrapped spans break exact-string grep anchors ` +
        `even though rendering is unaffected — keep the span on one line or ` +
        `split it into two adjacent spans.`,
    ).toEqual([]);
  });

  it("findBrokenInlineSpans fixture coverage (split spans, double-backtick spans, fences)", () => {
    const findBrokenInlineSpans = (content: string): { line: number }[] => {
      const lines = content.split("\n");
      const offenders: { line: number }[] = [];
      let inFence = false;
      let pendingOpenLine: number | null = null;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^\s*```/.test(line)) {
          inFence = !inFence;
          pendingOpenLine = null;
          continue;
        }
        if (inFence) continue;
        if (line.trim() === "") {
          pendingOpenLine = null;
          continue;
        }
        const stripped = line.replace(/``[^`]*``/g, "");
        const backtickCount = (stripped.match(/`/g) || []).length;
        if (pendingOpenLine !== null) {
          if (backtickCount > 0) {
            offenders.push({ line: pendingOpenLine });
          }
          pendingOpenLine = null;
        }
        if (backtickCount % 2 === 1) {
          pendingOpenLine = i + 1;
        }
      }
      return offenders;
    };

    // A genuinely split span is flagged at the opening line.
    expect(findBrokenInlineSpans("see `foo\nbar` next")).toEqual([{ line: 1 }]);

    // A fenced code block's odd backtick counts are ignored.
    expect(findBrokenInlineSpans("```\nlone ` backtick\n```")).toEqual([]);

    // A blank-line paragraph boundary clears pending state — no false flag.
    expect(findBrokenInlineSpans("odd ` count\n\nmore text")).toEqual([]);

    // A double-backtick span containing a literal backtick, fully closed on
    // one line, must not be flagged even though it carries an odd raw count.
    expect(
      findBrokenInlineSpans("interprets `` $` `` as substitution"),
    ).toEqual([]);

    // An odd-count line followed by a zero-backtick line clears pending
    // state without flagging — the intentional continuation-must-carry-a-
    // backtick rule.
    expect(findBrokenInlineSpans("odd ` count\nno backticks here")).toEqual([]);
  });

  it("the seven lens checklist files exist and the monolith stays deleted", () => {
    const checklistsDir = path.join(
      REPO_ROOT,
      "skills",
      "pipeline",
      "flow-pr-review",
      "references",
      "checklists",
    );
    const expected = [
      "bug-detection.md",
      "security.md",
      "pattern-consistency.md",
      "performance.md",
      "supply-chain.md",
      "test-coverage.md",
      "product.md",
    ];
    const present = fs
      .readdirSync(checklistsDir)
      .filter((n) => n.endsWith(".md"))
      .sort();
    expect(present).toEqual([...expected].sort());
    expect(
      fs.existsSync(
        path.join(
          REPO_ROOT,
          "skills",
          "pipeline",
          "flow-pr-review",
          "references",
          "review-checklist.md",
        ),
      ),
    ).toBe(false);
  });

  it("no skills/ markdown file references the deleted review-checklist.md monolith path", () => {
    const skillsDir = path.join(REPO_ROOT, "skills");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile() && entry.name.endsWith(".md")) {
          const content = fs.readFileSync(full, "utf8");
          if (content.includes("references/review-checklist.md")) {
            offenders.push(path.relative(REPO_ROOT, full));
          }
        }
      }
    };
    walk(skillsDir);
    expect(
      offenders,
      `The following files still reference the deleted monolith path ` +
        `references/review-checklist.md: ${offenders.join(", ")}. Repoint ` +
        `to references/checklists/<lens>.md.`,
    ).toEqual([]);
  });

  it("no pattern heading is duplicated across lens checklist files", () => {
    const checklistsDir = path.join(
      REPO_ROOT,
      "skills",
      "pipeline",
      "flow-pr-review",
      "references",
      "checklists",
    );
    const seen = new Map<string, string>();
    const dupes: string[] = [];
    for (const name of fs.readdirSync(checklistsDir)) {
      if (!name.endsWith(".md")) continue;
      const content = fs.readFileSync(path.join(checklistsDir, name), "utf8");
      for (const m of content.matchAll(/^## (.+)$/gm)) {
        const heading = m[1].trim();
        if (seen.has(heading)) {
          dupes.push(`"${heading}" in ${seen.get(heading)} and ${name}`);
        } else {
          seen.set(heading, name);
        }
      }
    }
    expect(
      dupes,
      `The following pattern headings appear in more than one lens ` +
        `checklist file: ${dupes.join(", ")}. Each pattern should live in ` +
        `exactly one lens file — condense into one entry.`,
    ).toEqual([]);
  });

  it("every lens checklist stays within the 200-line cap its header states", () => {
    const checklistsDir = path.join(
      REPO_ROOT,
      "skills",
      "pipeline",
      "flow-pr-review",
      "references",
      "checklists",
    );
    const LINE_LIMIT = 200;
    const CAP_SENTENCE =
      `Cap: ${LINE_LIMIT} lines, lint-enforced. Before an addition would ` +
      `cross it: condense, fold instance entries into a class rule, re-home ` +
      `an entry to the lens whose checklist owns its surface, automate ` +
      `deterministic entries into lint, or move consumer-specific entries to ` +
      `\`docs/consumer-review-patterns.md\`.`;
    const STALE_CAP_RE = /soft[- ]?capped?|~\d+ lines each|accretion tripwire/i;
    const offenders: string[] = [];
    for (const name of fs.readdirSync(checklistsDir)) {
      if (!name.endsWith(".md")) continue;
      const content = fs.readFileSync(path.join(checklistsDir, name), "utf8");
      if (STALE_CAP_RE.test(content)) {
        offenders.push(`${name} (states a conflicting cap)`);
      }
      const lineCount = (content.match(/\n/g) ?? []).length;
      if (lineCount > LINE_LIMIT) {
        offenders.push(`${name} (${lineCount} lines)`);
      }
      if (!content.replace(/\s+/g, " ").includes(CAP_SENTENCE)) {
        offenders.push(`${name} (header lacks the shared cap sentence)`);
      }
    }
    expect(
      offenders,
      `The following lens checklist files break the ${LINE_LIMIT}-line cap ` +
        `contract: ${offenders.join(", ")}. Remediate in this order: ` +
        `condense → fold instance entries into a class rule → re-home an ` +
        `entry to the lens whose checklist owns its surface → automate ` +
        `deterministic entries into lint → move consumer-specific entries to ` +
        `the portable doc (docs/consumer-review-patterns.md). Never split a ` +
        `lens file into sub-files, and never delete a load-bearing pattern ` +
        `just for length.`,
    ).toEqual([]);
    expect(prReviewContent).toContain(`capped at ${LINE_LIMIT} lines each`);
    expect(prReviewContent).not.toMatch(STALE_CAP_RE);
  });

  it("every code-lens Process step walks every checklist entry", () => {
    const codeLenses = (
      Object.keys(LENS_HEADINGS) as Array<keyof typeof LENS_HEADINGS>
    ).filter((lens) => lens !== "product");
    expect(codeLenses).toHaveLength(6);
    const missing = codeLenses.filter(
      (lens) =>
        !extractLensSections(agentPromptsContent, lens).lensSection.includes(
          `Walk every \`## \` entry in \`references/checklists/${lens}.md\``,
        ),
    );
    expect(
      missing,
      `The following code lenses' Process sections in agent-prompts.md do not ` +
        `say "every \`## \` entry": ${missing.join(", ")}. Each code lens must ` +
        `walk the whole references/checklists/<lens>.md, not only the sections ` +
        `its Process step names.`,
    ).toEqual([]);
    expect(
      extractLensSections(agentPromptsContent, "pattern-consistency")
        .lensSection,
      "pattern-consistency Process must keep the claim-enumeration step.",
    ).toContain("**Enumerate claims.**");
  });
});

describe("goal reading and solutions menu (wording anchors)", () => {
  const REPO_ROOT = path.resolve(HERE, "..");
  const PIPELINE_REFS = "skills/pipeline/flow-pipeline/references";
  const read = (rel: string): string =>
    fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
  const norm = (s: string): string => s.replace(/\s+/g, " ");
  const expectAll = (text: string, phrases: string[], file: string): void => {
    for (const p of phrases) {
      expect(text, `${file} must contain: ${p}`).toContain(p);
    }
  };

  it("the playbook carries the goal reading, the solutions menu and the required pick", () => {
    const raw = read(`${PIPELINE_REFS}/interview-playbook.md`);
    const start = raw.indexOf("## 9. Goal reading and solutions menu");
    expect(start).toBeGreaterThan(-1);
    const section = raw.slice(start);
    expect(section.split("\n").filter((l) => l.startsWith("### "))).toEqual([]);
    expectAll(
      norm(section),
      [
        "OWNER PICKS —",
        "**One pause or two.**",
        "**Pause shape.**",
        "It does not offer `proceed`",
        "two to four solutions, simplest first",
        "adds: <moving parts>; removes:",
        "build: small|medium|large",
        "never the ceiling",
        MOVING_PART_KINDS,
        "is always on the menu",
        "**A pick is required.**",
        "never a default",
        "Solutions round: skipped",
        "GOAL:",
        "CHOSEN SOLUTION:",
        "NOT CHOSEN:",
        "LEFT OPEN:",
      ],
      "interview-playbook.md ## 9",
    );
  });

  it("a feature request cannot skip the questions by naming files, and proceed does not choose", () => {
    const playbook = norm(read(`${PIPELINE_REFS}/interview-playbook.md`));
    expectAll(
      playbook,
      [
        "**Feature bright line.**",
        "the solutions menu still follows",
        "does not settle the solutions menu",
        "**Trivial.**",
        "**Non-feature requests only**",
      ],
      "interview-playbook.md",
    );
    expectAll(
      norm(read(`${PIPELINE_REFS}/phases/step-01-triage.md`)),
      ["Decide the intent first", "NO-PICK:"],
      "step-01-triage.md",
    );
    expectAll(
      norm(read(`${PIPELINE_REFS}/redirect-handling.md`)),
      ["ask for a letter"],
      "redirect-handling.md",
    );
  });

  it("the owner's pick is a ceiling for planning and plan review", () => {
    expectAll(
      norm(
        read(
          "skills/pipeline/flow-product-planning/references/discovery-instructions.md",
        ),
      ),
      [
        "**Chosen solution is a ceiling.**",
        "starts `Ceiling:`",
        "starts `Not chosen:`",
        "starts `Plan adds:`",
        "Build effort (files, tasks, lines) is not the ceiling",
        "cost more, run more often or fire in more cases",
        "not removed: <part>",
        "Your pick cannot be built without",
        "Changes to the solution you chose",
        MOVING_PART_KINDS,
        "Ceiling: none —",
      ],
      "discovery-instructions.md",
    );
    expectAll(
      norm(read(`${PIPELINE_REFS}/phases/step-03-plan.md`)),
      [
        "**Chosen-solution ceiling.**",
        "user-foreclosed",
        "owner picked a solution",
        "NO-PICK:",
        "You picked: <",
        "This plan adds: nothing beyond your pick",
        "This plan adds beyond your pick: <",
        "Your pick cannot be built without",
        "Changes to the solution you chose",
        "any moving part the plan adds that the pick does not list",
        "any removal the pick promises that the tasks do not carry out",
      ],
      "step-03-plan.md",
    );
    expectAll(
      norm(read("references/executive-review.md")),
      ["OWNER PICKS —", "ruled out by the owner, not by the planner"],
      "executive-review.md",
    );
    expectAll(
      norm(read(`${PIPELINE_REFS}/blind-survey.md`)),
      ["Four parts, ALL of which must pass", "owner picked a solution"],
      "blind-survey.md",
    );
    const threading = norm(read(`${PIPELINE_REFS}/step3-threading.md`));
    expectAll(
      threading,
      ['INTENT="INTENT-NOT-SET"', '--intent "$INTENT"', "unknown --intent"],
      "step3-threading.md",
    );
    for (const gone of [
      'INTENT="feature"',
      "does not say what it adds",
      "Larger than your pick",
    ]) {
      expect(threading).not.toContain(gone);
    }
  });
});

describe("PM-lens supervisor wiring lint (Tasks 9/10)", () => {
  it("every flow-gate-summary --status (merged|gated|needs-human|cancelled) invocation in flow-pipeline SKILL.md carries --tldr", () => {
    const c = readPipelineSkillCorpus();
    const stripped = c.replace(/<!--[\s\S]*?-->/g, "");
    const lines = stripped.split("\n");
    const offenders: string[] = [];
    const STATUS_RE =
      /flow-gate-summary --status (merged|gated|needs-human|cancelled)/;
    for (let i = 0; i < lines.length; i++) {
      if (!STATUS_RE.test(lines[i])) continue;
      // A fenced-bash invocation continues via a trailing backslash; a
      // hard-wrapped prose invocation continues as long as the paragraph
      // does (non-blank lines, not starting a new `|`-table row or list
      // item) — scan forward under either continuation rule until neither
      // applies.
      let j = i;
      let block = lines[j];
      for (;;) {
        const backslashContinuation = /\\\s*$/.test(lines[j]);
        const nextExists = j < lines.length - 1;
        const nextIsParagraphContinuation =
          nextExists &&
          lines[j + 1].trim() !== "" &&
          !/^\s*\|/.test(lines[j + 1]) &&
          !/^```/.test(lines[j + 1]);
        if (
          !nextExists ||
          (!backslashContinuation && !nextIsParagraphContinuation)
        ) {
          break;
        }
        j++;
        block += "\n" + lines[j];
      }
      if (!block.includes("--tldr")) {
        offenders.push(`line ${i + 1}: ${lines[i].trim()}`);
      }
    }
    expect(
      offenders,
      `Every flow-gate-summary --status merged|gated|needs-human|cancelled ` +
        `invocation must pass --tldr. Offenders: ${JSON.stringify(offenders)}`,
    ).toEqual([]);
  });

  it("step-3 plan-summary template states task titles and file lists are not echoed", () => {
    const c = readPipelineSkillCorpus();
    expect(c).toContain("task titles and file lists are not echoed");
  });

  it("`file #N` / `drop #N` reply verbs appear at the three named sites", () => {
    const skillC = readPipelineSkillCorpus();
    const matches = skillC.match(/file #N/g) ?? [];
    expect(
      matches.length,
      "flow-pipeline/SKILL.md must offer the `file #N` reply verb at " +
        "plan-pending-review, gated feedback mode, and the resume terminal " +
        `row (≥3 sites). Found ${matches.length}.`,
    ).toBeGreaterThanOrEqual(3);
    expect(skillC).toContain("drop #N");
    const redirectC = fs.readFileSync(REDIRECT_HANDLING_PATH, "utf8");
    expect(redirectC).toContain("file #N");
  });

  it("`## Deviations from plan` docs-sync anchor appears at the four sites", () => {
    const sites: Array<[string, string]> = [
      ["pr-description-authoring.md", PR_DESCRIPTION_AUTHORING_PATH],
      ["discovery-instructions.md", DISCOVERY_INSTRUCTIONS_PATH],
      ["flow-pr-review/SKILL.md", PR_REVIEW_SKILL_MD_PATH],
      ["AGENTS.md", AGENTS_MD_PATH],
    ];
    for (const [label, p] of sites) {
      const c = fs.readFileSync(p, "utf8");
      expect(
        c.includes("Deviations from plan"),
        `${label} must reference 'Deviations from plan'`,
      ).toBe(true);
    }
    // The authoring template and discovery draft mirror carry the real
    // `## ` heading (source of truth); pr-review 11a and AGENTS.md name
    // it in prose/bullet form, not as a standalone heading.
    expect(fs.readFileSync(PR_DESCRIPTION_AUTHORING_PATH, "utf8")).toContain(
      "## Deviations from plan",
    );
    expect(fs.readFileSync(DISCOVERY_INSTRUCTIONS_PATH, "utf8")).toContain(
      "## Deviations from plan",
    );
  });

  it("flow-pr-review/SKILL.md Step 13 carries the two mechanical flow-untracked add seeds", () => {
    const c = fs.readFileSync(PR_REVIEW_SKILL_MD_PATH, "utf8");
    const idx = c.indexOf("## 13. Register Local Follow-ups");
    expect(idx, "Step 13 heading must exist").toBeGreaterThan(-1);
    const section = c.slice(idx, idx + 4000);
    expect(section).toContain("flow-untracked add");
    expect(section).toContain("tracker_entry_url");
    expect(section).toContain("introduced_by_this_pr");
  });

  it("failure-recovery.md's flow-gate-summary blocks and needs-human flow-notify calls carry --tldr/--reason", () => {
    const c = fs.readFileSync(FAILURE_RECOVERY_PATH, "utf8");
    const gateBlocks = c.match(/flow-gate-summary --status[^\n]*/g) ?? [];
    for (const block of gateBlocks) {
      // A multi-line invocation is validated at the containing paragraph
      // level below; the single-line form must self-carry --tldr.
      if (!/\\\s*$/.test(block)) {
        expect(
          block.includes("--tldr") || c.includes("--tldr"),
          `failure-recovery.md flow-gate-summary line must be near a --tldr flag: ${block}`,
        ).toBe(true);
      }
    }
    expect(c).toContain("--tldr");
    const notifyBlocks =
      c.match(/flow-notify --status needs-human[^\n]*/g) ?? [];
    expect(
      notifyBlocks.length,
      "failure-recovery.md must carry 3 flow-notify --status needs-human calls",
    ).toBeGreaterThanOrEqual(3);
    expect(c).toContain("--reason");
  });

  it("redirect-handling.md's Phase × input action matrix carries a file #N / drop #N row", () => {
    const c = fs.readFileSync(REDIRECT_HANDLING_PATH, "utf8");
    const idx = c.indexOf("## Phase × input action matrix");
    expect(idx).toBeGreaterThan(-1);
    const nextHeadingIdx = c.indexOf("\n## ", idx + 1);
    const section = c.slice(
      idx,
      nextHeadingIdx === -1 ? undefined : nextHeadingIdx,
    );
    expect(section).toContain("file #N");
  });
});

describe("flow-checkpoint SKILL.md frontmatter policy", () => {
  const frontmatter = checkpointSkillContent.split("---")[1] ?? "";

  it("pins effort: medium", () => {
    expect(
      /^effort: medium$/m.test(frontmatter),
      "skills/universal/flow-checkpoint/SKILL.md frontmatter must declare " +
        "'effort: medium' — the skill's judgment calls (what conversational " +
        "state is load-bearing, and whether an addendum is an implementation " +
        "nuance or a scope change) fail silently and unrecoverably once the " +
        "transcript is cleared, so 'effort: low' is not safe.",
    ).toBe(true);
  });

  it("does NOT pin a model", () => {
    expect(
      /^model:/m.test(frontmatter),
      "skills/universal/flow-checkpoint/SKILL.md frontmatter must NOT pin a " +
        "'model:' — prompt caches are model-scoped, so a model switch on this " +
        "turn would discard the supervisor's warm cache and re-read the whole " +
        "transcript at full input rate, the opposite of the intended saving.",
    ).toBe(false);
  });

  it("does NOT fork context or pin an agent", () => {
    expect(
      /^context:/m.test(frontmatter),
      "skills/universal/flow-checkpoint/SKILL.md frontmatter must NOT set " +
        "'context:' (e.g. fork) — a forked context cannot see the " +
        "conversation, which is this skill's only input.",
    ).toBe(false);
    expect(
      /^agent:/m.test(frontmatter),
      "skills/universal/flow-checkpoint/SKILL.md frontmatter must NOT set " +
        "'agent:' — a forked context cannot see the conversation, which is " +
        "this skill's only input.",
    ).toBe(false);
  });

  it("does NOT disable model invocation", () => {
    expect(
      /^disable-model-invocation:/m.test(frontmatter),
      "skills/universal/flow-checkpoint/SKILL.md frontmatter must NOT set " +
        "'disable-model-invocation:' — it would block the Skill-tool load " +
        "path skills/pipeline/flow-pipeline/references/redirect-handling.md " +
        "documents for the supervisor's natural-language checkpoint redirect.",
    ).toBe(false);
  });

  // Repo-wide freeze on the two claims above: AGENTS.md states flow-checkpoint
  // is the ONLY skill pinning `effort:` and that NO skill pins `model:`
  // (see AGENTS.md's per-spawn model:-still-wins passage and
  // skills/pipeline/flow-pipeline/references/model-routing.md). The two
  // `it`s above only check flow-checkpoint's own file; without this scan
  // both claims go stale silently the moment a second SKILL.md pins effort
  // or any SKILL.md pins model.
  it("is the ONLY SKILL.md pinning effort:, and no SKILL.md pins model:", () => {
    const repoRoot = path.resolve(HERE, "..");
    const skillsRoot = path.join(repoRoot, "skills");
    const effortPinned: string[] = [];
    const modelPinned: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile() && entry.name === "SKILL.md") {
          const fm = fs.readFileSync(full, "utf8").split("---")[1] ?? "";
          if (/^effort:/m.test(fm))
            effortPinned.push(path.relative(repoRoot, full));
          if (/^model:/m.test(fm))
            modelPinned.push(path.relative(repoRoot, full));
        }
      }
    };
    walk(skillsRoot);
    expect(
      effortPinned,
      "AGENTS.md claims skills/universal/flow-checkpoint/SKILL.md is the ONLY " +
        "skill pinning 'effort:' — the following SKILL.md files also pin it, " +
        "which makes that claim stale: " +
        effortPinned.join(", "),
    ).toEqual(["skills/universal/flow-checkpoint/SKILL.md"]);
    expect(
      modelPinned,
      "AGENTS.md states skills never pin 'model:' (see also " +
        "skills/pipeline/flow-pipeline/references/model-routing.md) — the " +
        "following SKILL.md files pin one, which makes that claim stale: " +
        modelPinned.join(", "),
    ).toEqual([]);
  });
});

describe("gh pr edit --body-file recipes repair <details> blank-line gaps first", () => {
  // Enumerated by NAME, not a directory glob (house style pinned above at
  // the "pause-output contract wiring lint" describe block). Every
  // hand-written `gh pr edit ... --body-file` recipe across the skill
  // library must run `flow-md-validate --fix-pr-body` on the same file
  // immediately before writing it, so a malformed <details> block a prior
  // step produced never reaches GitHub unrepaired. Model this on the
  // "Load the Task tool before spawning" precedent above.
  type BodyEditSite = {
    file: string;
    siteName: string;
    kind: "adjacent-lines" | "same-paragraph";
    anchor: string;
  };

  const BODY_EDIT_SITES: BodyEditSite[] = [
    {
      file: "skills/pipeline/flow-pipeline/SKILL.md",
      siteName: "pipeline-ui-smoke-note",
      kind: "adjacent-lines",
      anchor: 'upsert the sibling line "> [!NOTE] UI changed',
    },
    {
      file: "skills/pipeline/flow-pipeline/SKILL.md",
      siteName: "pipeline-verify-exhausted-caution",
      kind: "adjacent-lines",
      anchor: "verify-caution.txt",
    },
    {
      file: "skills/pipeline/flow-pipeline/SKILL.md",
      siteName: "pipeline-verify-clear-caution",
      kind: "adjacent-lines",
      anchor: "--clear-caution | grep",
    },
    // The former `pr-review-evidence-injection` entry (flow-pr-review 8c.i's
    // hand-written fix-then-edit fence) is gone: `flow-run-test-steps` now owns
    // that repair-before-push, and bin/flow-run-test-steps.test.ts asserts the
    // `flow-md-validate --fix-pr-body` -> `--check-pr-body` -> single
    // `gh pr edit` ordering instead.
    {
      file: "skills/pipeline/flow-new-feature/SKILL.md",
      siteName: "new-feature-overflow-note",
      kind: "same-paragraph",
      anchor: "append it as a self-contained callout at the END of the PR body",
    },
  ];

  function findAdjacentRepairPair(content: string, anchor: string): boolean {
    const anchorIdx = content.indexOf(anchor);
    if (anchorIdx < 0) return false;
    // Search a bounded window after the anchor for a
    // `flow-md-validate --fix-pr-body` line immediately followed (next
    // non-blank line) by a `gh pr edit ... --body-file` line — or, when
    // the two are chained on one `&&` line, the same line.
    const window = content.slice(anchorIdx, anchorIdx + 2000);
    const lines = window.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].includes("flow-md-validate --fix-pr-body")) continue;
      if (/gh pr edit .*--body-file/.test(lines[i])) return true;
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === "") j++;
      if (j < lines.length && /gh pr edit .*--body-file/.test(lines[j])) {
        return true;
      }
    }
    return false;
  }

  function findSameParagraphRepairPair(
    content: string,
    anchor: string,
  ): boolean {
    const anchorIdx = content.indexOf(anchor);
    if (anchorIdx < 0) return false;
    const before = content.lastIndexOf("\n\n", anchorIdx);
    const after = content.indexOf("\n\n", anchorIdx);
    const paragraph = content.slice(
      before < 0 ? 0 : before,
      after < 0 ? content.length : after,
    );
    return (
      paragraph.includes("flow-md-validate --fix-pr-body") &&
      /gh pr edit .*--body-file/.test(paragraph)
    );
  }

  it.each(BODY_EDIT_SITES)(
    "$file names the '$siteName' site running flow-md-validate --fix-pr-body before its gh pr edit --body-file call",
    ({ file, siteName, kind, anchor }) => {
      const absPath = path.resolve(HERE, "..", ...file.split("/"));
      const content = readSkillText(absPath);
      const found =
        kind === "adjacent-lines"
          ? findAdjacentRepairPair(content, anchor)
          : findSameParagraphRepairPair(content, anchor);
      expect(
        found,
        `${file}'s '${siteName}' recipe (anchored on ${JSON.stringify(anchor)}) ` +
          `must run 'flow-md-validate --fix-pr-body' on the same body file ` +
          `immediately before its 'gh pr edit ... --body-file' call, so a ` +
          `malformed <details> block never reaches GitHub unrepaired.`,
      ).toBe(true);
    },
  );

  it("covers exactly the four known gh pr edit --body-file recipe sites, by name", () => {
    expect(BODY_EDIT_SITES.map((s) => s.siteName)).toEqual([
      "pipeline-ui-smoke-note",
      "pipeline-verify-exhausted-caution",
      "pipeline-verify-clear-caution",
      "new-feature-overflow-note",
    ]);
  });

  it("BODY_EDIT_SITES' per-file count matches the actual 'gh pr edit ... --body-file' occurrence count in each covered file (independent of the enumerated list itself)", () => {
    // The test above only asserts BODY_EDIT_SITES against a literal copy
    // of its own siteName list, so an eighth recipe added to a covered
    // file (or a ninth in a new file) would silently slip through
    // unrepaired without failing anything. Cross-check against the raw
    // occurrence count in each file this describe block actually reads,
    // so drift between the enumerated sites and the real markdown is
    // caught mechanically.
    const filesCovered = [...new Set(BODY_EDIT_SITES.map((s) => s.file))];
    for (const file of filesCovered) {
      const absPath = path.resolve(HERE, "..", ...file.split("/"));
      const content = readSkillText(absPath);
      const actualCount = (content.match(/gh pr edit .*--body-file/g) ?? [])
        .length;
      const enumeratedCount = BODY_EDIT_SITES.filter(
        (s) => s.file === file,
      ).length;
      expect(
        actualCount,
        `${file}: found ${actualCount} 'gh pr edit ... --body-file' occurrence(s) ` +
          `but BODY_EDIT_SITES enumerates ${enumeratedCount} site(s) for this file — ` +
          `a recipe was added or removed without updating BODY_EDIT_SITES.`,
      ).toBe(enumeratedCount);
    }
  });
});

describe("phase-write emitter lint (bin/lib/phase-advance.ts's PHASE_EMITTERS)", () => {
  // Precedent idiom: `content.indexOf("## Step N — …")` slicing (:2383),
  // NOT `findStepHeadings` (:467) — it returns heading *lines*, not
  // offsets, so a section slice built on it would silently grade the
  // whole document (plan.md Contract adjustment #5).
  const STEP_HEADING_BY_PHASE: Record<string, string> = {
    implementing: "## Step 5 — Implement",
    verifying: "## Step 6 — Local verify",
    "ci-wait": "## Step 7 — CI + Copilot wait",
    reviewing: "## Step 8 — Review",
    gating: "## Step 9 — Auto-merge gate",
    merging: "## Step 10 — Merge",
  };

  function sliceStepSection(heading: string): string {
    const start = content.indexOf(heading);
    expect(start >= 0, `heading not found in SKILL.md: '${heading}'`).toBe(
      true,
    );
    const afterHeading = start + heading.length;
    const nextOffset = content.slice(afterHeading).search(/\n## Step /);
    const end = nextOffset === -1 ? content.length : afterHeading + nextOffset;
    return content.slice(start, end);
  }

  /**
   * The marker each EARLY_PHASE_WRITES step's phase fence must PRECEDE —
   * the first thing that step actually does after recording the phase.
   * An existence-only lint would happily pass a fence appended to the
   * step's tail, which is exactly the bug the step-head fences fix (the
   * phase named the previous step for the whole of the current one), so
   * the ordering assertion below is the load-bearing half.
   *
   * Each marker is LINE-ANCHORED (`^`, optionally after a `**` bold
   * lead-in), never a bare substring: the invocation sites are a fenced
   * `/flow-new-feature` / `/flow-pr-review` command line and the
   * `**Copilot-module precheck …**` lead-in, all of which start their
   * line. A bare `indexOf` would instead match the FIRST prose mention of
   * the marker anywhere in the section, so ordinary explanatory prose
   * above a correctly-placed fence would fail the lint — a doc-wording
   * coupling, not a contract violation. Anchoring keeps the assertion
   * about where the step starts working, not about how it is described.
   */
  const STEP_INVOCATION_MARKER: Record<string, RegExp> = {
    implementing: /^[ \t]*(?:\*\*)?\/flow-new-feature\b/m,
    "ci-wait": /^[ \t]*(?:\*\*)?Copilot-module precheck\b/m,
    reviewing: /^[ \t]*(?:\*\*)?\/flow-pr-review\b/m,
  };

  it.each(Object.entries(PHASE_EMITTERS))(
    "%s: its step section names the emitting helper (%s), and its `--phase` fence is step-head-required (EARLY_PHASE_WRITES) or document-wide forbidden (helper-only)",
    (phase, helper) => {
      // Word-boundary anchored so the legitimate `--phase ci-wait-pending`
      // yield write (SKILL.md ~1714-1715, wrapped across lines today) can
      // never trip this — and stays safe even if that paragraph is
      // re-flowed onto one line later (plan.md Contract adjustment #6).
      const standaloneWrite = new RegExp(`--phase ${phase}(?![-\\w])`);
      const heading = STEP_HEADING_BY_PHASE[phase];
      const section = sliceStepSection(heading);

      if (EARLY_PHASE_WRITES.has(phase as keyof typeof PHASE_EMITTERS)) {
        // Step-head class: the fence is REQUIRED inside its own step
        // section and forbidden everywhere else, so the helper stays a
        // backstop rather than the sole writer.
        const fence = standaloneWrite.exec(section);
        expect(
          fence !== null,
          `the '${heading}' section must carry a step-head ` +
            `'flow-state-update --phase ${phase}' fence — '${phase}' is an ` +
            "EARLY_PHASE_WRITES member (bin/lib/phase-advance.ts), so the " +
            `${helper} emission is only its idempotent backstop.`,
        ).toBe(true);
        expect(
          standaloneWrite.test(content.replace(section, "")),
          `flow-pipeline SKILL.md must carry exactly ONE '--phase ${phase}' ` +
            `fence — a second one outside the '${heading}' section would ` +
            "re-record the phase from a step that is not this one.",
        ).toBe(false);

        const marker = STEP_INVOCATION_MARKER[phase];
        const markerMatch = marker.exec(section);
        expect(
          markerMatch !== null,
          `the '${heading}' section must still name its invocation marker ` +
            `(${marker}) at the start of a line for the fence-ordering ` +
            "assertion to mean anything.",
        ).toBe(true);
        const markerAt = markerMatch!.index;
        expect(
          fence!.index < markerAt,
          `the '--phase ${phase}' fence must appear BEFORE ${marker} in ` +
            `the '${heading}' section. A tail-placed fence passes an ` +
            "existence-only check while reproducing the exact bug this " +
            "contract fixes: the phase would name the PREVIOUS step for " +
            "the whole of this one.",
        ).toBe(true);
      } else {
        // Helper-only class (gating, merging): these already write at
        // their step's first command, so any prose fence is a duplicate.
        expect(
          standaloneWrite.test(content),
          `flow-pipeline SKILL.md must carry no standalone '--phase ${phase}' ` +
            `write — it is ${helper}'s side effect now, not a documented ` +
            "pipeline-step instruction.",
        ).toBe(false);
      }

      expect(
        section.includes(helper),
        `the '${heading}' section must name its emitting helper ('${helper}') ` +
          "so a maintainer editing this step can find the write.",
      ).toBe(true);
    },
  );

  it("every PHASE_EMITTERS key is a STEP_PHASES member, and every named emitter resolves to an existing bin/<name>.ts", () => {
    for (const [phase, helper] of Object.entries(PHASE_EMITTERS)) {
      expect(
        (STEP_PHASES as readonly string[]).includes(phase),
        `PHASE_EMITTERS key '${phase}' must be a STEP_PHASES member.`,
      ).toBe(true);
      const helperPath = path.resolve(HERE, `${helper}.ts`);
      expect(
        fs.existsSync(helperPath),
        `PHASE_EMITTERS['${phase}'] names '${helper}', but bin/${helper}.ts does not exist.`,
      ).toBe(true);
    }
  });

  it("'verifying' is deliberately absent from PHASE_EMITTERS but Step 6 still carries its own explicit --phase verifying write", () => {
    // phase-advance.ts documents 'verifying' as an explicit prose call (no
    // helper side effect), so it is excluded from the it.each loop above —
    // this is the standalone anchor that keeps that explicit write honest.
    expect(
      Object.keys(PHASE_EMITTERS).includes("verifying"),
      "'verifying' is expected to stay OUT of PHASE_EMITTERS (see phase-advance.ts) — " +
        "if it was added, delete this test and let the it.each loop above cover it instead.",
    ).toBe(false);
    const section = sliceStepSection(STEP_HEADING_BY_PHASE.verifying);
    expect(
      /--phase verifying/.test(section),
      "flow-pipeline SKILL.md Step 6 must still carry an explicit " +
        "'--phase verifying' flow-state-update call — this is its only " +
        "phase-write anchor since 'verifying' is absent from PHASE_EMITTERS.",
    ).toBe(true);
  });
});

describe("terminal phase-write emitter lint (bin/lib/phase-advance.ts's TERMINAL_PHASE_EMITTERS)", () => {
  // Sibling of the `phase-write emitter lint` describe above, scoped to the
  // four terminal phases — which are NOT STEP_PHASES members, so they can't
  // live in PHASE_EMITTERS (its own parity test above requires every key to
  // be a STEP_PHASES member). Deliberately scoped to flow-pipeline/SKILL.md
  // only (this file's `content` const): a repo-wide grep would red on
  // flow-epic-create/SKILL.md's legitimate `flow-state-update --phase
  // cancelled` epic-designer cancel path, which `finalizePhase` refuses by
  // design (the `epic-` prefix guard) and which renders no gate-summary.
  // Also covers references/failure-recovery.md, which was de-fenced
  // (`write \`phase: cancelled\`` removed, prose pointed at the helper's own
  // side effect) in lockstep with SKILL.md — a prose-phrased write (not
  // just a `--phase` flag) must be caught here too, in either document.
  const failureRecoveryContent = fs.readFileSync(
    path.resolve(
      HERE,
      "..",
      "skills",
      "pipeline",
      "flow-pipeline",
      "references",
      "failure-recovery.md",
    ),
    "utf8",
  );

  it.each(Object.entries(TERMINAL_PHASE_EMITTERS))(
    "%s carries no standalone `--phase %s` fence or prose-phrased write, and names the emitting helper",
    (phase, helper) => {
      // Same word-boundary anchoring as the PHASE_EMITTERS lint above, so
      // e.g. `--phase needs-human` can never be confused with a longer
      // token (there is none today, but the shape is load-bearing).
      const standaloneWrite = new RegExp(`--phase ${phase}(?![-\\w])`);
      const proseWrite = new RegExp(`write \`phase: ${phase}\``);
      for (const [label, doc] of [
        ["flow-pipeline SKILL.md", content],
        ["failure-recovery.md", failureRecoveryContent],
      ] as const) {
        expect(
          standaloneWrite.test(doc),
          `${label} must carry no standalone '--phase ${phase}' ` +
            `write — it is ${helper}'s side effect now, not a documented ` +
            "instruction the supervisor may skip.",
        ).toBe(false);
        expect(
          proseWrite.test(doc),
          `${label} must carry no prose-phrased 'write \`phase: ${phase}\`' ` +
            `instruction — it is ${helper}'s side effect now, not a documented ` +
            "instruction the supervisor may skip.",
        ).toBe(false);
      }

      const helperPath = path.resolve(HERE, `${helper}.ts`);
      expect(
        fs.existsSync(helperPath),
        `TERMINAL_PHASE_EMITTERS['${phase}'] names '${helper}', but bin/${helper}.ts does not exist.`,
      ).toBe(true);

      expect(
        content.includes(`flow-gate-summary --status ${phase}`),
        `flow-pipeline SKILL.md must render 'flow-gate-summary --status ${phase}' ` +
          `somewhere — the terminal render is the only site that can record ` +
          `'phase: ${phase}'.`,
      ).toBe(true);
    },
  );
});

describe("REQUEST_FILE seed-pointer contract — both supervisor SKILL.md files", () => {
  // Drift guard: the launch seed is now a single control-char-free line
  // carrying only a REQUEST_FILE pointer, never the verbatim request text —
  // if either supervisor doc silently loses the instruction to read that
  // file first, the supervisor would resume treating the seed's own text as
  // the request, which no longer contains it. Reads flow-epic-create/SKILL.md
  // fresh (rather than reusing the sibling describe block's `epicCreateContent`,
  // which is scoped inside that block's own callback) to stay standalone.
  const epicCreateContent = fs.readFileSync(
    path.resolve(
      HERE,
      "..",
      "skills",
      "pipeline",
      "flow-epic-create",
      "SKILL.md",
    ),
    "utf8",
  );

  const REQUIRED_LITERALS: Array<[string, string]> = [
    ["REQUEST_FILE", "the request-file pointer carried on the launch seed"],
    [
      "request-file-missing",
      "the NEEDS HUMAN escalation for an absent REQUEST_FILE",
    ],
  ];

  it.each(REQUIRED_LITERALS)(
    "flow-pipeline/SKILL.md contains the load-bearing literal %j (%s)",
    (literal) => {
      expect(
        content.includes(literal),
        `skills/pipeline/flow-pipeline/SKILL.md must contain '${literal}'. ` +
          `Dropping it breaks the seed's REQUEST_FILE contract; restore it or ` +
          `update this anchor in lockstep.`,
      ).toBe(true);
    },
  );

  it.each(REQUIRED_LITERALS)(
    "flow-epic-create/SKILL.md contains the load-bearing literal %j (%s)",
    (literal) => {
      expect(
        epicCreateContent.includes(literal),
        `skills/pipeline/flow-epic-create/SKILL.md must contain '${literal}'. ` +
          `Dropping it breaks the seed's REQUEST_FILE contract; restore it or ` +
          `update this anchor in lockstep.`,
      ).toBe(true);
    },
  );
});

describe("Lens negative-findings entry shape", () => {
  // Explicit seven-path list, NEVER a readdir or a `flow-review-*.md` glob:
  // the glob matches an EIGHTH file, flow-review-intent-guess.md, which
  // emits a different artifact (the blind intent guess) and must not be
  // pinned to this shape.
  const LENS_AGENT_FILES = [
    "flow-review-bug-detection.md",
    "flow-review-security.md",
    "flow-review-pattern-consistency.md",
    "flow-review-performance.md",
    "flow-review-supply-chain.md",
    "flow-review-test-coverage.md",
    "flow-review-product.md",
  ];

  const CANONICAL_SHAPE_SENTENCE =
    'Each `rejected_alternatives` entry is exactly `{"considered_approach": "...", "why_rejected": "..."}`; each `anti_patterns_found` entry is exactly `{"location": "file:line", "pattern": "...", "recommendation": "..."}` — these key names are the contract (`bin/lib/negative-findings-schema.ts`), not a paraphrase; an entry keyed any other way is DROPPED before it reaches the report.';

  it.each(LENS_AGENT_FILES)(
    "agents/core/%s pins the canonical negative-findings entry shape, byte-identical",
    (file) => {
      const content = fs.readFileSync(
        path.resolve(HERE, "..", "agents", "core", file),
        "utf8",
      );
      expect(
        content.includes(CANONICAL_SHAPE_SENTENCE),
        `agents/core/${file} must contain the byte-identical canonical-shape ` +
          `sentence (matching bin/lib/negative-findings-schema.ts's field ` +
          `names) immediately after its artifact-shape clause, so a lens ` +
          `can't drift onto an off-contract vocabulary at spawn time. A ` +
          `substring match, not a keyword check — a misspelled key name ` +
          `must fail this test.`,
      ).toBe(true);
    },
  );

  it("agents/core/flow-review-intent-guess.md is NOT pinned to the lens negative-findings shape", () => {
    const content = fs.readFileSync(
      path.resolve(HERE, "..", "agents", "core", "flow-review-intent-guess.md"),
      "utf8",
    );
    expect(
      content.includes(CANONICAL_SHAPE_SENTENCE),
      "flow-review-intent-guess.md emits the blind intent guess, not a " +
        "lens findings file — pinning it to the negative-findings entry " +
        "shape would put a contract into a prompt that never emits those " +
        "keys.",
    ).toBe(false);
  });
});

describe("review scope, lens gates, telemetry pins", () => {
  const REVIEW_SCOPE_REF_PATH = path.resolve(
    HERE,
    "..",
    "skills",
    "pipeline",
    "flow-pr-review",
    "references",
    "review-scope.md",
  );
  const DOCS_CONFIGURATION_PATH = path.resolve(
    HERE,
    "..",
    "docs",
    "configuration.md",
  );
  const FLOW_PIPELINE_SUMMARY_PATH = path.resolve(
    HERE,
    "flow-pipeline-summary.ts",
  );

  const reviewScopeRefContent = fs.readFileSync(REVIEW_SCOPE_REF_PATH, "utf8");
  const docsConfigurationContent = fs.readFileSync(
    DOCS_CONFIGURATION_PATH,
    "utf8",
  );
  const flowPipelineSummaryContent = fs.readFileSync(
    FLOW_PIPELINE_SUMMARY_PATH,
    "utf8",
  );

  it("flow-pr-review/SKILL.md Step 3 runs flow-review-scope and references review-scope.md which echoes NOTICE — lens-gated lines", () => {
    expect(
      prReviewContent.includes("flow-review-scope"),
      "flow-pr-review/SKILL.md Step 3 must run the flow-review-scope helper — " +
        "without it, delta scoping and lens gating are never invoked.",
    ).toBe(true);
    expect(
      prReviewContent.includes("references/review-scope.md"),
      "flow-pr-review/SKILL.md must point at references/review-scope.md for " +
        "the full scope/gate procedure (offloaded to stay under the line budget).",
    ).toBe(true);
    expect(
      reviewScopeRefContent.includes("NOTICE — lens-gated:"),
      "references/review-scope.md must document the 'NOTICE — lens-gated:' " +
        "line format the wrapper echoes for every gated lens.",
    ).toBe(true);
  });

  it("pr-review-last-sha is written from local HEAD at Step 13 and read against local HEAD by the Step 1.5 metadata triage", () => {
    // Extends the existing paired-contract lint (both sites must reference
    // the literal 'pr-review-last-sha') with the local-HEAD sourcing that
    // closes the GitHub head-sync stall: neither site may fall back to
    // `gh pr view` for the marker comparison. Both sites now live in the
    // same file since the triage went inline.
    const occurrences = (prReviewContent.match(/pr-review-last-sha/g) ?? [])
      .length;
    expect(occurrences).toBeGreaterThanOrEqual(2);

    const step13Idx = prReviewContent.indexOf(
      "## 13. Register Local Follow-ups (when applicable)",
    );
    expect(
      step13Idx,
      "flow-pr-review/SKILL.md must have a '## 13. Register Local Follow-ups' " +
        "heading to slice the marker-write block from.",
    ).toBeGreaterThan(-1);
    const step13Slice = prReviewContent.slice(step13Idx, step13Idx + 6000);
    expect(
      step13Slice.includes("rev-parse HEAD"),
      "flow-pr-review/SKILL.md Step 13's pr-review-last-sha write must " +
        "source HEAD_SHA from local `git rev-parse HEAD`, not `gh pr view` — " +
        "the GitHub PR object can lag the tree by hours (known head-sync stall).",
    ).toBe(true);

    const step15Idx = prReviewContent.indexOf("\n## 1.5. Metadata triage\n");
    expect(
      step15Idx,
      "flow-pr-review/SKILL.md must have a '## 1.5. Metadata triage' " +
        "heading to slice the no-new-commits skip rule from.",
    ).toBeGreaterThan(-1);
    const step15Slice = prReviewContent.slice(step15Idx, step15Idx + 6000);
    expect(
      step15Slice.includes("rev-parse HEAD"),
      "flow-pr-review/SKILL.md Step 1.5's no-new-commits rule must compare " +
        "the marker against local `git rev-parse HEAD`.",
    ).toBe(true);
  });

  it("review-lens-gates ALWAYS_ON_LENSES and gate keys are a subset of AGENT_LENS_MAP", () => {
    const lensMapKeys = new Set(Object.keys(AGENT_LENS_MAP));
    for (const lens of ALWAYS_ON_LENSES as string[]) {
      expect(
        lensMapKeys.has(lens),
        `ALWAYS_ON_LENSES entry '${lens}' must be a member of AGENT_LENS_MAP's ` +
          `key set — the gate module must never name a lens the agent table ` +
          `doesn't know about.`,
      ).toBe(true);
    }
    const gateKeys = Object.keys(evaluateGates([], { enabled: true }));
    expect(new Set(gateKeys)).toEqual(lensMapKeys);
  });

  it("widen is bounded: review-scope.md names widen-cap and exemption-contracts.md names the single re-fan-out", () => {
    expect(
      reviewScopeRefContent.includes("widen-cap"),
      "references/review-scope.md must document the 'widen-cap' NOTICE that " +
        "fires when the consolidator asks to widen a second time in the same " +
        "invocation.",
    ).toBe(true);
    expect(
      exemptionContractsContent.includes("re-fanned at most once"),
      "references/exemption-contracts.md's Multi-Agent Review section must " +
        "name the single-widen bound so the exemption's fan-out stays capped.",
    ).toBe(true);
  });

  it("report-template.md and flow-pipeline-summary both name review-telemetry.json", () => {
    expect(reportTemplateContent.includes("review-telemetry.json")).toBe(true);
    expect(flowPipelineSummaryContent.includes("review-telemetry.json")).toBe(
      true,
    );
  });

  it("docs/configuration.md documents review.lensGates and review.deltaScope", () => {
    expect(docsConfigurationContent.includes("review.lensGates")).toBe(true);
    expect(docsConfigurationContent.includes("review.deltaScope")).toBe(true);
  });
});

describe("Preloaded instructions SKILL.md frontmatter + sentinel lint", () => {
  // The six `flow-*-instructions` skills are preloaded via the agent's own
  // `skills:` frontmatter (see AGENTS.md "Static agent-type definitions").
  // Three silent-failure modes are unguarded without this lint: (1) a
  // `name:` drifting from the dir name, or a `disable-model-invocation:
  // true` added to one of the six, makes `skills:` preload inert with no
  // runtime error; (2) a dropped/renamed sentinel comment makes every
  // preloaded agent fall through to the redundant `Read` the spawn prompt
  // keeps for the `general-purpose` fallback; (3) a spawn-prompt sentinel
  // line can name a different skill than the SKILL.md it points at.
  const PRELOAD_SKILLS = [
    "flow-fix-applier-instructions",
    "flow-coder-instructions",
    "flow-merge-resolver-instructions",
    "flow-scout-instructions",
    "flow-consolidator-instructions",
    "flow-ui-driver-instructions",
  ];

  it.each(PRELOAD_SKILLS)(
    "%s SKILL.md is preloadable and opens with its sentinel",
    (name) => {
      const p = path.resolve(
        HERE,
        "..",
        "skills",
        "pipeline",
        name,
        "SKILL.md",
      );
      const content = fs.readFileSync(p, "utf8");
      const fm = content.split("---")[1] ?? "";
      expect(
        new RegExp(`^name:\\s*${name}\\s*$`, "m").test(fm),
        `${p} frontmatter name: must equal the dir name (${name}).`,
      ).toBe(true);
      expect(
        /^description:\s*\S/m.test(fm),
        `${p} frontmatter must have a non-empty description:.`,
      ).toBe(true);
      expect(
        /^disable-model-invocation:/m.test(fm),
        `${p} must not set disable-model-invocation: — that would block skills: preload.`,
      ).toBe(false);
      const body = content.split("---").slice(2).join("---").trim();
      const firstBodyLine = body.split("\n")[0];
      expect(
        firstBodyLine,
        `${p}'s first non-frontmatter line must be the sentinel comment.`,
      ).toBe(`<!-- flow-instructions-sentinel: ${name} -->`);
    },
  );

  // Six consumer sites cite `flow-instructions-sentinel: <name>` in their
  // spawn prompt. Each `<name>` must have a producer among PRELOAD_SKILLS,
  // catching a spawn-prompt site that drifted to name a skill different
  // from the SKILL.md it actually preloads/points at.
  const SENTINEL_CONSUMER_SITES: Array<{ file: string; expectedName: string }> =
    [
      {
        file: "skills/pipeline/flow-coder/SKILL.md",
        expectedName: "flow-coder-instructions",
      },
      {
        file: "skills/pipeline/flow-new-feature/SKILL.md",
        expectedName: "flow-scout-instructions",
      },
      {
        file: "skills/pipeline/flow-pr-review/references/fix-applier-spawn-prompt.md",
        expectedName: "flow-fix-applier-instructions",
      },
      {
        file: "skills/pipeline/flow-pipeline/references/merge-resolver-spawn-prompt.md",
        expectedName: "flow-merge-resolver-instructions",
      },
      {
        file: "skills/pipeline/flow-pr-review/SKILL.md",
        expectedName: "flow-consolidator-instructions",
      },
    ];

  it.each(
    SENTINEL_CONSUMER_SITES.map(({ file, expectedName }) => [
      file,
      expectedName,
    ]),
  )(
    "%s's sentinel-check line names a preloadable skill (%s)",
    (file, expectedName) => {
      const p = path.resolve(HERE, "..", file);
      const content = fs.readFileSync(p, "utf8");
      const match = content.match(/flow-instructions-sentinel:\s*(\S+)`/);
      expect(
        match,
        `${p} must contain a 'flow-instructions-sentinel: <name>' check line.`,
      ).not.toBeNull();
      const namedSkill = match?.[1];
      expect(
        namedSkill,
        `${p}'s sentinel-check line names '${namedSkill}', expected '${expectedName}'.`,
      ).toBe(expectedName);
      expect(
        PRELOAD_SKILLS.includes(namedSkill ?? ""),
        `${p}'s sentinel-check line names '${namedSkill}', which has no producer among PRELOAD_SKILLS.`,
      ).toBe(true);
    },
  );
});

describe("partial-result-continuation.md pointer-site lint", () => {
  // references/partial-result-continuation.md's own "Scope note" declares
  // it is referenced from five sites. The string appears in no file under
  // bin/, so any of these two-line pointers can be silently dropped in a
  // later edit, reverting the supervisor to immediate *-missing-artifact
  // escalation — the exact behaviour this contract exists to replace.
  const POINTER_SITES = [
    "skills/pipeline/flow-pipeline/SKILL.md",
    "skills/pipeline/flow-pr-review/SKILL.md",
    "skills/pipeline/flow-coder/SKILL.md",
  ];

  it.each(POINTER_SITES)(
    "%s references partial-result-continuation.md",
    (file) => {
      const p = path.resolve(HERE, "..", file);
      const content = readSkillText(p);
      expect(
        content.includes("partial-result-continuation.md"),
        `${p} must reference references/partial-result-continuation.md — a dropped pointer silently reverts to immediate *-missing-artifact escalation.`,
      ).toBe(true);
    },
  );

  // The three maxTurns-pinned agent files carry the continuation contract's
  // own paragraph, so the agent-side and supervisor-side halves cannot
  // drift apart independently.
  const MAX_TURNS_AGENT_FILES = [
    "agents/core/flow-fix-applier.md",
    "agents/core/flow-edit-applier.md",
    "agents/core/flow-merge-resolver.md",
  ];

  it.each(MAX_TURNS_AGENT_FILES)(
    "%s references partial-result-continuation.md",
    (file) => {
      const p = path.resolve(HERE, "..", file);
      const content = readSkillText(p);
      expect(
        content.includes("partial-result-continuation.md"),
        `${p} must reference skills/pipeline/flow-pipeline/references/partial-result-continuation.md.`,
      ).toBe(true);
    },
  );

  const COMPLETENESS_CHECK_SITES = [
    "skills/pipeline/flow-coder/SKILL.md",
    "skills/pipeline/flow-new-feature/SKILL.md",
    "skills/pipeline/flow-verify/SKILL.md",
    "skills/universal/flow-refactoring/SKILL.md",
    "skills/pipeline/flow-pr-review/SKILL.md",
  ];

  it.each(COMPLETENESS_CHECK_SITES)(
    "%s uses the status == 'complete' completeness check, not a bare existence check",
    (file) => {
      const p = path.resolve(HERE, "..", file);
      const content = fs.readFileSync(p, "utf8");
      expect(content.includes('status == "complete"')).toBe(true);
    },
  );

  it("partial-result-continuation.md's continuation contract is finish-first", () => {
    const p = path.resolve(
      HERE,
      "..",
      "skills/pipeline/flow-pipeline/references/partial-result-continuation.md",
    );
    const content = fs.readFileSync(p, "utf8");
    expect(content.includes("fresh")).toBe(true);
    expect(content.includes("finish the remaining")).toBe(true);
    expect(content.includes("Agent stalled")).toBe(true);
  });

  const VERIFY_ROUND_CAP_FILES = [
    "skills/pipeline/flow-coder-instructions/SKILL.md",
    "skills/pipeline/flow-fix-applier-instructions/SKILL.md",
  ];

  it.each(VERIFY_ROUND_CAP_FILES)(
    "%s names the verify-fix round cap",
    (file) => {
      const p = path.resolve(HERE, "..", file);
      const content = fs.readFileSync(p, "utf8");
      expect(content.includes("verify-fix round")).toBe(true);
    },
  );

  const NON_BLOCKING_WAIT_SITES = [
    "skills/pipeline/flow-coder/SKILL.md",
    "skills/pipeline/flow-pr-review/SKILL.md",
  ];

  it.each(NON_BLOCKING_WAIT_SITES)(
    "%s forbids a foreground sleep loop while waiting on the subagent",
    (file) => {
      const p = path.resolve(HERE, "..", file);
      const content = fs.readFileSync(p, "utf8");
      expect(content.includes("never a foreground")).toBe(true);
    },
  );
});

describe("no stale references/<agent>-instructions.md anchors (pr-review #756 Test Step 3)", () => {
  // This PR's own Test Step 3 was `git grep -l
  // 'references/(verify-loop|fix-applier|coder|merge-resolver|scout|consolidator)-instructions.md' HEAD`,
  // expecting no output — a deterministic repo-tree assertion, so per the
  // automate-first rubric it belongs here as a lint rather than a one-off
  // manual checkbox that only protects this merge.
  const STALE_PATH =
    /references\/(verify-loop|fix-applier|coder|merge-resolver|scout|consolidator)-instructions\.md/;
  // Same exclusions as the PR's own Test Step 3: frozen fixtures/recorded
  // inputs, not live anchors.
  const EXCLUDE_DIRS = [
    "node_modules",
    ".git",
    "bin/fixtures",
    "evals",
    "docs/subagent-features-probe.md",
    ".flow-tmp",
  ];

  function walkRepoTextFiles(root: string): string[] {
    const out: string[] = [];
    const stack = [root];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, entry.name);
        const rel = path.relative(root, abs);
        if (EXCLUDE_DIRS.some((ex) => rel === ex || rel.startsWith(`${ex}/`)))
          continue;
        if (entry.isDirectory()) {
          stack.push(abs);
        } else if (/\.(md|ts|template)$/.test(entry.name)) {
          out.push(abs);
        }
      }
    }
    return out;
  }

  it("no file still references a pre-move references/<agent>-instructions.md path", () => {
    const root = path.resolve(HERE, "..");
    for (const file of walkRepoTextFiles(root)) {
      const content = fs.readFileSync(file, "utf8");
      expect(
        STALE_PATH.test(content),
        `${file} references a moved instructions path (references/<agent>-instructions.md); the six instruction files now live at skills/pipeline/flow-<agent>-instructions/SKILL.md.`,
      ).toBe(false);
    }
  });
});

/**
 * Structural lint for f1's ONE prose threading site: the product-brief
 * read-obligation in `discovery-instructions.md`. Site 2 (the cross-model
 * battery prompt) renders a string, so its zero-cost-when-absent guarantee
 * is a real byte-identity assertion in `bin/lib/plan-review-prompt.test.ts`.
 * A prose obligation has no string to diff, so this is the honest,
 * machine-checkable half: the block exists, it still obliges the agent to
 * CITE the brief, and it still names the "no brief resolved ⇒ change
 * nothing" branch.
 *
 * Every assertion anchors on a STABLE STRUCTURAL MARKER — the section
 * heading, the helper name, the envelope's literal `found` values — never on
 * an exact English sentence, so ordinary prose rewording does not turn the
 * suite red.
 *
 * Deliberately no assertions over `skills/pipeline/flow-pipeline/`: the
 * TLDR-authoring sites are f2-explanation-judge's, and a lint here would go
 * red on an f1-only merge.
 */
describe("product-brief threading site (discovery read-obligation)", () => {
  const PRODUCT_BRIEF_HEADING = "## 1.9. Product brief";

  function briefSection(): string {
    const c = fs.readFileSync(DISCOVERY_INSTRUCTIONS_PATH, "utf8");
    const start = c.indexOf(PRODUCT_BRIEF_HEADING);
    expect(
      start,
      `discovery-instructions.md must carry a '${PRODUCT_BRIEF_HEADING}' ` +
        "section — the product brief's only prose read site. Removing it " +
        "leaves f2-explanation-judge and f3-product-critic consuming a " +
        "read-obligation that no longer exists.",
    ).toBeGreaterThan(-1);
    const rest = c.slice(start + PRODUCT_BRIEF_HEADING.length);
    const next = rest.search(/^## /m);
    return rest.slice(0, next === -1 ? rest.length : next);
  }

  it("sits before the scope check, so the brief is loaded as project context", () => {
    const c = fs.readFileSync(DISCOVERY_INSTRUCTIONS_PATH, "utf8");
    expect(c.indexOf(PRODUCT_BRIEF_HEADING)).toBeLessThan(
      c.indexOf("## 2. Scope Check"),
    );
  });

  it("reads the brief by bare PATH name, never a bin/lib import", () => {
    const section = briefSection();
    expect(
      section.includes("flow-product-brief"),
      "the section must name the `flow-product-brief` helper — the bare " +
        "PATH name is how a subagent running in the consumer worktree " +
        "reaches the resolver at all.",
    ).toBe(true);
    expect(
      /bin\/lib/.test(section) === false ||
        /never an? `?import`?/i.test(section),
      "the section must not direct discovery at a bin/lib import; " +
        "discovery runs in the consumer/target worktree, where flow's own " +
        "source tree does not exist.",
    ).toBe(true);
  });

  it("states the read as a REQUIRED obligation and names the sites to cite", () => {
    const section = briefSection();
    expect(
      section.includes("REQUIRED"),
      "the section must mark a resolved brief as REQUIRED context — the " +
        "same obligation shape as the committed-foundation rule in step " +
        "1.6(e). A read with no obligation to cite would pass silently.",
    ).toBe(true);
    expect(
      /\bcite\b/i.test(section),
      "the section must oblige the agent to CITE the brief, not merely " +
        "read it (a future edit that keeps the read and drops the " +
        "citation is the regression this pins).",
    ).toBe(true);
    for (const site of [
      "## Problem Statement",
      "Stakes:",
      "## Decision analysis",
      "Value rank:",
    ]) {
      expect(
        section.includes(site),
        `the section must name '${site}' as a citation site.`,
      ).toBe(true);
    }
  });

  it("names the absent branch: no brief resolved ⇒ change nothing", () => {
    const section = briefSection();
    expect(
      section.includes('"found":false') || /found:\s*false/.test(section),
      "the section must name the resolver's absent envelope, so a future " +
        "edit cannot quietly make the read-obligation unconditional.",
    ).toBe(true);
    expect(
      /change NOTHING|change nothing/.test(section),
      "the section must state that an absent brief changes nothing — the " +
        "prose half of the zero-cost-when-absent guarantee.",
    ).toBe(true);
    expect(
      /byte-identical/.test(section),
      "the section must state that the resulting plan.md is byte-identical " +
        "to today's when no brief resolves.",
    ).toBe(true);
  });

  it("runs the helper bare, with no shell-chain guard around it", () => {
    const section = briefSection();
    expect(
      /^flow-product-brief$/m.test(section),
      "the section must run `flow-product-brief` as a bare command — the " +
        "helper resolves the brief itself and always exits 0, so a " +
        "`test -f … && … || echo` chain only adds classifier-visible shell.",
    ).toBe(true);
    expect(
      section.includes("test -f"),
      "the section must not wrap the helper in a `test -f` existence chain.",
    ).toBe(false);
  });
});

// The Deliberation step is the ONLY pipeline site wired to the blind judge
// (plan Decision 2: discovery's escape point, not a supervisor-wide hook and
// not a new pipeline step). Its value depends entirely on a handful of
// mechanical properties — a cap, an ordering, a blindness flag, an adoption
// rule — that live in prose and would otherwise rot silently. This pins them.
describe("discovery deliberation wiring", () => {
  const REPO_ROOT = path.resolve(HERE, "..");
  const DISCOVERY_PATH =
    "skills/pipeline/flow-product-planning/references/discovery-instructions.md";

  function deliberationSection(): string {
    const text = fs.readFileSync(path.join(REPO_ROOT, DISCOVERY_PATH), "utf8");
    const start = text.indexOf("**Deliberation step.**");
    expect(
      start,
      "discovery-instructions.md must carry a `**Deliberation step.**` " +
        "paragraph — it is the one wired consumer of the blind judge.",
    ).toBeGreaterThan(-1);
    const end = text.indexOf("**Relation to Decision analysis:**", start);
    expect(
      end,
      "the Deliberation step must sit ABOVE `**Relation to Decision " +
        "analysis:**` — that is the insertion point outside the " +
        "byte-identical confidence-rubric block.",
    ).toBeGreaterThan(start);
    return text.slice(start, end);
  }

  it("sits outside the byte-identical confidence-rubric block", () => {
    const text = fs.readFileSync(path.join(REPO_ROOT, DISCOVERY_PATH), "utf8");
    const rubricEnd = text.indexOf("<!-- flow-confidence-rubric:end -->");
    const step = text.indexOf("**Deliberation step.**");
    expect(rubricEnd).toBeGreaterThan(-1);
    // interview-playbook.md carries a byte-identical copy of the rubric block
    // (bin/flow-confidence-rubric-lint.test.ts); an insert one line early goes
    // red in a file this feature never names.
    expect(
      step,
      "the Deliberation step must be inserted AFTER the rubric block's end " +
        "marker, or it corrupts interview-playbook.md's byte-identical mirror.",
    ).toBeGreaterThan(rubricEnd);
  });

  it("invokes flow-deliberate by bare PATH name, never a bin/lib import", () => {
    const section = deliberationSection();
    expect(section).toContain("flow-deliberate");
    expect(
      /never import `bin\/lib\/\*`|NOT a `bin\/lib` import/.test(section),
      "discovery runs in the consumer worktree, where flow's bin/lib does " +
        "not exist — the section must say so explicitly.",
    ).toBe(true);
    expect(
      section.includes("bun bin/flow-deliberate"),
      "must not invoke the helper through `bun bin/...` — that path does " +
        "not exist in a consumer worktree.",
    ).toBe(false);
  });

  it("passes the lean via --blind-to-file, kept outside the worktree", () => {
    const section = deliberationSection();
    expect(section).toContain("--blind-to-file");
    expect(
      /outside\*{0,2} the worktree|\*\*outside\*\* the worktree/.test(section),
      "the lean file must be written outside the worktree — a `.flow-tmp/` " +
        "lean is readable by the very judge it is hidden from.",
    ).toBe(true);
  });

  it("caps consults at 3 per pass, in descending stakes order", () => {
    const section = deliberationSection();
    expect(section).toMatch(/at most\*{0,2} \*{0,2}3/);
    expect(section).toContain("descending");
    // The one-shot sub-agent's wall-clock budget is already spent when
    // research ran inline, so the cap collapses to zero there.
    expect(section).toMatch(/\*\*0\*\*|\bnever fires\b/);
  });

  it("names the taste and credential carve-outs the judge must never touch", () => {
    const section = deliberationSection();
    expect(section).toMatch(/preference or subjective taste/i);
    expect(section).toMatch(/credentials or production access/i);
  });

  it("adopts only re-verified medium/high and marks provenance", () => {
    const section = deliberationSection();
    expect(section).toMatch(/`medium` or `high`/);
    expect(section).toContain("deliberated (");
    expect(
      /zero retries/.test(section),
      "a skip must fall through to today's escape with no retry — retrying " +
        "a judge is shopping for the answer you wanted.",
    ).toBe(true);
  });

  it("forbids transcribing the judge's own anchor onto a low line", () => {
    const section = deliberationSection();
    // flow-plan-lint requires a `low` anchor to start with `inference`; a
    // `weighing:` anchor on `low` fails the plan gate this step exists to help.
    expect(section).toMatch(/never\s+copy\s+the\s+judge's\s+own\s+anchor/i);
    expect(section).toContain("flow-plan-lint");
  });

  it("is pointed at from the PRD template's Open Questions comment", () => {
    const template = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "skills/pipeline/flow-product-planning/templates/prd-template.md",
      ),
      "utf8",
    );
    expect(template).toContain("deliberated (");
    expect(template).toContain("Deliberation step");
  });
});

describe("flow-review-finalize's documented invocation actually parses", () => {
  // PR #829's review caught this fence exiting 2 before doing any work: it
  // passed `--widened`, which the parser had no case for, and glued each
  // `--lens-tokens` pair into one argv word via `"${ARR[@]/#/PREFIX }"`.
  // Because the batching made this the review phase's ONE wrap-up call, a
  // parse failure silently skips the body upsert, telemetry, the result
  // artifact and the `pr-review-last-sha` marker — and nothing in the recipe
  // checked the exit code. Every test passed the whole time, because nothing
  // tested the recipe's argv against the parser. This does.
  const FENCE_ANCHOR = "flow-review-finalize --pr";

  function finalizeFence(): string {
    const start = prReviewContent.indexOf(FENCE_ANCHOR);
    expect(
      start,
      `flow-pr-review/SKILL.md must document a '${FENCE_ANCHOR}' invocation`,
    ).toBeGreaterThan(-1);
    const end = prReviewContent.indexOf("```", start);
    return prReviewContent.slice(start, end === -1 ? start + 2000 : end);
  }

  it("passes only flags flow-review-finalize's parser accepts", () => {
    const parserSrc = fs.readFileSync(
      path.resolve(HERE, "..", "bin", "flow-review-finalize.ts"),
      "utf8",
    );
    const accepted = new Set(
      (parserSrc.match(/case "(--[a-z-]+)"/g) ?? []).map((m) => m.slice(6, -1)),
    );
    expect(
      accepted.size,
      "parser cases should be discoverable",
    ).toBeGreaterThan(5);
    const used = [...new Set(finalizeFence().match(/--[a-z][a-z-]+/g) ?? [])];
    const unknown = used.filter((f) => !accepted.has(f));
    expect(
      unknown,
      `flow-pr-review/SKILL.md's flow-review-finalize fence passes flag(s) ` +
        `${unknown.join(", ")} that bin/flow-review-finalize.ts's parseArgs ` +
        `has no case for. parseArgs returns exit 2 on an unknown flag, and ` +
        `this is the review phase's single wrap-up call — so the body upsert, ` +
        `telemetry, result artifact and pr-review-last-sha marker would all ` +
        `silently not happen.`,
    ).toEqual([]);
  });

  it('builds every conditional argument as an array, never a `${VAR:+--flag "$VAR"}` expansion', () => {
    // `${VAR:+--flag "$VAR"}` expands to TWO words under bash but exactly ONE
    // under zsh, which does not word-split unquoted expansions. The
    // supervisor's shell is zsh, so the conditional-flag form passes
    // `--widened <reason>` as a single argv word and parseArgs rejects it —
    // a bash-only reading of the recipe cannot see this.
    const fence = finalizeFence();
    const conditionalFlag = /\$\{[A-Z_]+:\+\s*--[a-z-]+/;
    expect(
      conditionalFlag.test(fence),
      `flow-pr-review/SKILL.md's flow-review-finalize fence builds a flag with ` +
        `a \${VAR:+--flag "$VAR"} conditional expansion. That yields two argv ` +
        `words under bash but ONE under zsh (which does not word-split ` +
        `unquoted expansions), so the flag and its value arrive glued together ` +
        `and parseArgs exits 2. Build an array instead: ` +
        `ARGS=(); [ -n "$VAR" ] && ARGS=(--flag "$VAR"); then pass "\${ARGS[@]}".`,
    ).toBe(false);
  });

  it("checks the helper's exit code rather than firing blind", () => {
    const start = prReviewContent.indexOf(FENCE_ANCHOR);
    const window = prReviewContent.slice(start, start + 1200);
    expect(
      /RC=\$\?/.test(window) && /RC/.test(window),
      `flow-pr-review/SKILL.md's flow-review-finalize fence must capture and ` +
        `check the helper's exit code — an unnoticed non-zero exit silently ` +
        `skips the entire review wrap-up.`,
    ).toBe(true);
  });
});

describe("Manifest write-back + shared-artifact write-back anchors", () => {
  it("discovery-survey-epic.md and prd-template.md carry the Manifest write-back contract", () => {
    expect(
      discoverySurveyEpicContent.includes("Manifest write-back"),
      "skills/pipeline/flow-product-planning/references/discovery-survey-epic.md " +
        "must contain the verbatim 'Manifest write-back' anchor — dropping it silently " +
        "drops the same-PR manifest write-back obligation for a discovered/standalone " +
        "producer edge.",
    ).toBe(true);
    expect(
      prdTemplateContent.includes("Manifest write-back"),
      "skills/pipeline/flow-product-planning/templates/prd-template.md must mirror the " +
        "'Manifest write-back' field in its ## Epic context template.",
    ).toBe(true);
  });

  it("discovery-survey-epic.md documents the sharedArtifacts field", () => {
    expect(
      discoverySurveyEpicContent.includes("sharedArtifacts"),
      "skills/pipeline/flow-product-planning/references/discovery-survey-epic.md must " +
        "document the optional per-feature `sharedArtifacts` field.",
    ).toBe(true);
  });

  it("flow-fix-applier-instructions/SKILL.md and flow-pr-review/SKILL.md validate manifests against the diff", () => {
    expect(
      fixApplierContent.includes("flow-epic-dag --touched-files"),
      "skills/pipeline/flow-fix-applier-instructions/SKILL.md must call " +
        "`flow-epic-dag --touched-files` against every epic manifest on every PR.",
    ).toBe(true);
    expect(
      prReviewContent.includes("flow-epic-dag --touched-files"),
      "skills/pipeline/flow-pr-review/SKILL.md must reference `flow-epic-dag --touched-files` " +
        "in its Fix-Applier sync pointer (§7.5).",
    ).toBe(true);
  });
});

describe("turn-budget sentinel + SUBJECTIVE-gating rule wiring (PR #859)", () => {
  const TURN_BUDGET_SENTINEL = "turn-budget — ";

  it.each([
    ["flow-fix-applier-instructions/SKILL.md", () => fixApplierContent],
    ["flow-coder-instructions/SKILL.md", () => coderInstructionsContent],
    ["flow-new-feature/SKILL.md", () => newFeatureContent],
    ["flow-pr-review/SKILL.md", () => prReviewContent],
  ])("%s carries the literal turn-budget sentinel", (name, getContent) => {
    expect(
      getContent().includes(TURN_BUDGET_SENTINEL),
      `${name} must carry the literal turn-budget sentinel ` +
        `"${TURN_BUDGET_SENTINEL}" (em dash + trailing space) so a consumer's ` +
        `startsWith("turn-budget — ") check has something to match verbatim.`,
    ).toBe(true);
  });

  it.each([
    ["flow-new-feature/SKILL.md", () => newFeatureContent],
    ["flow-pr-review/SKILL.md", () => prReviewContent],
  ])(
    "%s gates unattempted entries with a DECISION Test Step",
    (name, getContent) => {
      expect(
        getContent().includes("DECISION: confirm N unattempted entries"),
        `${name} must gate a partial/turn-budget artifact behind an unchecked ` +
          "`- [ ] DECISION: confirm N unattempted entries...` Test Step so the PR " +
          "is never auto-merged with silently-dropped work.",
      ).toBe(true);
    },
  );
});

describe("subagent contract fixes (#587, #853, #590, #494, #834)", () => {
  const read = (...parts: string[]) =>
    fs.readFileSync(path.resolve(HERE, "..", ...parts), "utf8");
  const fixApplier = read(
    "skills",
    "pipeline",
    "flow-fix-applier-instructions",
    "SKILL.md",
  );

  describe("agent tool allowlist covers instruction-mandated tools", () => {
    const agentsDir = path.resolve(HERE, "..", "agents", "core");
    const rows = fs
      .readdirSync(agentsDir)
      .filter((f) => f.endsWith(".md"))
      .map((f) => {
        const fm =
          fs.readFileSync(path.join(agentsDir, f), "utf8").split("---")[1] ??
          "";
        return {
          f,
          tools: /^tools:\s*(.+)$/m.exec(fm)?.[1],
          skill: /^skills:\s*\n\s*-\s*(\S+)/m.exec(fm)?.[1],
        };
      })
      .filter((r) => r.tools && r.skill);

    it.each(rows.map((r) => [r.f, r] as const))(
      "%s grants Skill when its preloaded instructions load a skill via the Skill tool",
      (_f, row) => {
        const p = path.resolve(
          HERE,
          "..",
          "skills",
          "pipeline",
          row.skill as string,
          "SKILL.md",
        );
        expect(fs.existsSync(p)).toBe(true);
        if (/via the `?Skill`? tool/.test(fs.readFileSync(p, "utf8"))) {
          expect(
            (row.tools as string).split(",").map((t) => t.trim()),
          ).toContain("Skill");
        }
      },
    );
  });

  it("fix-applier step 8 re-runs /flow-verify under UI_SMOKE_DRIVER: inline, and verify honors it", () => {
    const step8 = fixApplier.slice(
      fixApplier.indexOf("## 8. "),
      fixApplier.indexOf("## 9. "),
    );
    expect(step8).toContain("/flow-verify");
    expect(step8).toContain("UI_SMOKE_DRIVER: inline");
    expect(step8).toContain(
      "git restore --staged --worktree . && git clean -fd",
    );
    expect(read("skills", "pipeline", "flow-verify", "SKILL.md")).toContain(
      "Under `UI_SMOKE_DRIVER: inline`",
    );
  });

  it("fix-applier deferral never wraps flow-create-issue in $(…)", () => {
    for (const f of [
      fixApplier,
      read("skills", "pipeline", "flow-pr-review", "SKILL.md"),
    ]) {
      expect(/\$\(\s*flow-create-issue/.test(f)).toBe(false);
    }
  });

  it("pr-review and the consolidator forbid / distrust cross-lens agreement claims", () => {
    expect(read("skills", "pipeline", "flow-pr-review", "SKILL.md")).toContain(
      "must never assert that lenses agree",
    );
    expect(
      read("skills", "pipeline", "flow-consolidator-instructions", "SKILL.md"),
    ).toContain("unverified pointer");
  });

  it("fix-applier step 5d computes the touched-file list once, before the manifest loop", () => {
    const from = fixApplier.indexOf("BASE_REF=");
    const block = /^([\s\S]*?)```/.exec(fixApplier.slice(from))?.[1] as string;
    expect(block.match(/git diff/g)?.length).toBe(1);
    expect(block.indexOf("git diff")).toBeLessThan(block.indexOf("for m in"));
  });

  it("no skill claims a spawned sub-agent lacks the Skill tool", () => {
    const walk = (d: string): string[] =>
      fs
        .readdirSync(d, { withFileTypes: true })
        .flatMap((e) =>
          e.isDirectory()
            ? walk(path.join(d, e.name))
            : e.name.endsWith(".md")
              ? [path.join(d, e.name)]
              : [],
        );
    const bad = walk(path.resolve(HERE, "..", "skills")).filter((f) =>
      /(not|NOT)\*{0,2}\s+have the `Skill` tool|sub-agent does not have|has no `?Skill`? tool|lacks? the `?Skill`? tool/.test(
        fs.readFileSync(f, "utf8"),
      ),
    );
    expect(bad).toEqual([]);
  });
});

describe("flow-doc read forms", () => {
  const ROOT = path.resolve(HERE, "..");
  const READ_RULE = "Read flow's own docs with the Read tool";

  const walkMd = (dir: string): string[] =>
    fs.existsSync(dir)
      ? fs
          .readdirSync(dir, { withFileTypes: true })
          .flatMap((e) =>
            e.isDirectory()
              ? walkMd(path.join(dir, e.name))
              : e.name.endsWith(".md")
                ? [path.join(dir, e.name)]
                : [],
          )
      : [];

  it("the flow-pipeline supervisor carries the Read-tool-not-awk hard rule", () => {
    const skill = readPipelineSkillCorpus();
    expect(skill).toContain("never awk or pattern-range sed");
  });

  it("every Bash-capable (or tools-unrestricted) agents/core agent carries the read-forms invariant", () => {
    const agentsDir = path.resolve(ROOT, "agents", "core");
    for (const file of fs.readdirSync(agentsDir)) {
      if (!file.endsWith(".md")) continue;
      const content = fs.readFileSync(path.resolve(agentsDir, file), "utf8");
      const frontmatter = content.split("---")[1] ?? "";
      const tools = /^tools:\s*(.+)$/m.exec(frontmatter)?.[1];
      const hasBash =
        tools === undefined ||
        tools.split(",").some((t) => t.trim() === "Bash");
      if (!hasBash) continue;
      expect(
        content.includes(READ_RULE),
        `agents/core/${file} can run Bash (or omits tools:), so it must carry ` +
          `the "${READ_RULE}" invariant — otherwise it may awk/sed flow's ` +
          "installed docs and stall on a protected-file prompt.",
      ).toBe(true);
    }
  });

  it("no skill, agent, or reference line pairs a flow doc home with awk, sed -i, or pattern-range sed", () => {
    const docPath = /\.flow\/(?:claude-home|overlays)/;
    const risky = /\bawk\b|sed -i|sed -n '\//;
    const offenders: string[] = [];
    for (const root of ["skills", "agents", "references"]) {
      for (const file of walkMd(path.resolve(ROOT, root))) {
        fs.readFileSync(file, "utf8")
          .split("\n")
          .forEach((line, i) => {
            if (docPath.test(line) && risky.test(line))
              offenders.push(`${path.relative(ROOT, file)}:${i + 1}`);
          });
      }
    }
    expect(
      offenders,
      "these lines show an awk / in-place / pattern-range sed form aimed at " +
        "flow's installed docs, which Claude Code can flag as a protected-file " +
        "edit; teach the Read tool (or sed -n 'N,Mp') instead.",
    ).toEqual([]);
  });
});

describe("per-spawn effort wiring lint", () => {
  const root = path.resolve(HERE, "..");
  const read = (rel: string) =>
    fs.readFileSync(path.join(root, rel), "utf8").replace(/\s+/g, " ");

  // The six files holding the eight effort-threaded Task spawn sites. Each
  // variable pairs with the site-specific wording that hands it to the Task
  // call — the resolve line and surrounding frontmatter/echo notes also name
  // the variable next to `effort:`, so only this instruction proves the
  // value is actually passed.
  const PASS_TASK =
    "pass the non-empty result as the Task call's per-spawn `effort:`";
  const SITES: Array<{ file: string; vars: Array<[string, string]> }> = [
    {
      file: "skills/pipeline/flow-pr-review/SKILL.md",
      vars: [
        [
          "LENS_EFFORT",
          "`effort:` set to that lens's printed `resolve_lens` effort",
        ],
        ["FIX_APPLIER_EFFORT", PASS_TASK],
        [
          "CONSOLIDATOR_EFFORT",
          "(plus the resolved `model:` and `effort:` above when non-empty)",
        ],
      ],
    },
    {
      file: "skills/pipeline/flow-verify/SKILL.md",
      vars: [["UI_DRIVER_EFFORT", PASS_TASK]],
    },
    {
      file: "skills/pipeline/flow-product-planning/SKILL.md",
      vars: [
        [
          "PLANNING_EFFORT",
          "as the discovery Task call's per-spawn `effort:` argument",
        ],
      ],
    },
    {
      file: "skills/pipeline/flow-new-feature/SKILL.md",
      vars: [["SCOUT_EFFORT", 'pass effort: "$SCOUT_EFFORT"']],
    },
    {
      file: "skills/pipeline/flow-coder/SKILL.md",
      vars: [
        [
          "CODER_EFFORT",
          "rides the same Task call as its per-spawn `effort:` argument",
        ],
      ],
    },
    {
      file: "skills/pipeline/flow-pipeline/references/phases/step-10-merge.md",
      vars: [
        [
          "MERGE_RESOLVER_EFFORT",
          'the per-spawn `effort: "$MERGE_RESOLVER_EFFORT"` argument resolved above',
        ],
      ],
    },
  ];

  it("every spawn-site file resolves effort through flow-spawn-effort and passes each variable as an `effort:` argument", () => {
    for (const { file, vars } of SITES) {
      const text = read(file);
      expect(text, `${file} must name flow-spawn-effort`).toContain(
        "flow-spawn-effort",
      );
      for (const [v, passInstruction] of vars) {
        expect(
          text.includes(`${v}=$(command -v flow-spawn-effort`),
          `${file} must resolve ${v} through flow-spawn-effort`,
        ).toBe(true);
        expect(
          text,
          `${file} must keep the instruction that hands ${v} to the Task call`,
        ).toContain(passInstruction);
      }
    }
  });

  it("no spawn site carries schema-gate or version prose — the helper's build gate is the single gate", () => {
    for (const { file } of SITES) {
      expect(
        read(file).toLowerCase(),
        `${file} must not gate effort on the loaded schema`,
      ).not.toContain("only if the loaded schema lists");
    }
  });

  it("no shipped doc, agent, skill, reference or bin/lib source still claims the Task tool has no per-spawn effort argument", () => {
    const STALE = [
      /no per-spawn effort argument/i,
      /no per-invocation `effort` parameter/i,
    ];
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === "node_modules" || entry.name === ".git") continue;
          if (path.relative(root, full) === path.join("docs", "eval")) continue;
          walk(full);
        } else if (
          /\.(md|ts)$/.test(entry.name) &&
          !/\.test\.ts$/.test(entry.name)
        ) {
          files.push(full);
        }
      }
    };
    for (const dir of ["agents", "skills", "references", "docs"]) {
      walk(path.join(root, dir));
    }
    for (const entry of fs.readdirSync(path.join(root, "bin", "lib"))) {
      if (/\.ts$/.test(entry) && !/\.test\.ts$/.test(entry)) {
        files.push(path.join(root, "bin", "lib", entry));
      }
    }
    const offenders = files.filter((f) => {
      const text = fs.readFileSync(f, "utf8").replace(/\s+/g, " ");
      return STALE.some((re) => re.test(text));
    });
    expect(
      offenders.map((f) => path.relative(root, f)),
      "the Task tool takes a per-invocation `effort` parameter on Claude Code " +
        "2.1.292+; rewrite these stale claims (docs/eval/** fixtures are exempt)",
    ).toEqual([]);
  });
});

describe("flow-pr-review run list has one reader", () => {
  const PR_REVIEW_DIR = path.dirname(PR_REVIEW_SKILL_MD_PATH);
  const skill = fs.readFileSync(PR_REVIEW_SKILL_MD_PATH, "utf8");

  it("neither SKILL.md nor any reference mentions the retired .gated_lenses summary field", () => {
    const files = [
      path.join(PR_REVIEW_DIR, "SKILL.md"),
      ...fs
        .readdirSync(path.join(PR_REVIEW_DIR, "references"), {
          recursive: true,
          encoding: "utf8",
        })
        .map((rel) => path.join(PR_REVIEW_DIR, "references", rel))
        .filter((p) => fs.statSync(p).isFile()),
    ];
    const offenders = files.filter((p) =>
      fs.readFileSync(p, "utf8").includes(".gated_lenses"),
    );
    expect(
      offenders,
      "the run list has ONE reader (review-scope.json `.gates` in the Step 3 " +
        "spawn loop); a second `.gated_lenses` reader is the #839 drift",
    ).toEqual([]);
  });

  it("Step 3 reads the run list off review-scope.json .gates exactly once", () => {
    const start = skill.indexOf("\n## 3. ");
    const end = skill.indexOf("\n## 3.5");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const step3 = skill.slice(start, end);
    const reader = ".gates | to_entries[] | select(.value.run==true)";
    expect(step3.split(reader).length - 1).toBe(1);
    expect(step3).toContain('"$WORKTREE/.flow-tmp/review-scope.json"');
  });

  it("the Completeness rule does not promise to run all lenses on a setup failure", () => {
    const start = skill.indexOf("**Completeness rule.**");
    const end = skill.indexOf("\n\n", start);
    expect(start).toBeGreaterThan(-1);
    const rule = skill.slice(start, end);
    expect(rule).not.toContain("run all six");
    expect(rule).not.toContain("ungated regardless");
  });
});

describe("executive review anchors", () => {
  // The decision helper's binding surfaces: the prompt's hard rules and
  // sections, the plan step's cross-model gate, the manager's shadow rule, and
  // the governance line. No pipeline step or playbook calls the removed
  // `review` subcommand. Losing any of these silently weakens a rule the owner
  // relies on.
  const ROOT = path.resolve(HERE, "..");
  const read = (...p: string[]) =>
    fs.readFileSync(path.join(ROOT, ...p), "utf8");
  const prompt = read("references", "executive-review.md");
  const step03 = read(
    "skills/pipeline/flow-pipeline/references/phases/step-03-plan.md",
  );
  const step04 = read(
    "skills/pipeline/flow-pipeline/references/phases/step-04-approval.md",
  );
  const playbook = read("skills/pipeline/flow-epic-run/SKILL.md");
  const decisionRules = read(
    "skills/pipeline/flow-manage/references/decision-rules.md",
  );

  const HARD_RULES = [
    "never merge",
    "never call `flow-merge-guard --record-override`",
    "never answer a question that authorizes a production action, a shared-database write, a usage-counter change, or a shared-service reset",
    "never `send-keys`",
    "owner rulings win",
  ];

  it.each(HARD_RULES)(
    "references/executive-review.md ## Hard rules states %j",
    (phrase) => {
      const start = prompt.indexOf("## Hard rules");
      expect(
        start,
        "the prompt must keep its ## Hard rules heading",
      ).toBeGreaterThan(-1);
      expect(prompt.slice(start)).toContain(phrase);
    },
  );

  it.each([
    "## Plan decision",
    "## Interview decision",
    "## Pipeline errors",
    "## The settle list",
    "## The last exchange",
    "## Wave review",
  ])("the prompt carries the %j section", (heading) => {
    expect(prompt).toContain(heading);
  });

  it("the prompt names all five pipeline-error types", () => {
    for (const type of PIPELINE_ERROR_TYPES) {
      expect(prompt, type).toContain(`\`${type}\``);
    }
  });

  it("the prompt tells the judge what a redirect costs and keeps no challenge round", () => {
    expect(prompt).toContain("Goal line, Decision analysis, Cut list");
    expect(prompt).toContain("fresh cross-model review");
    expect(prompt).not.toContain("challenge round");
  });

  it("the plan step reads coverage from the manager and forces the review for a covered pipeline", () => {
    expect(step03).toContain("--require-review");
    expect(step03).toContain("flow-manager-msg covered");
    expect(step03).not.toContain("flow-exec-review status");
    expect(step03).not.toContain("EXEC_SCOPE");
  });

  it("the plan, approval and epic-run skills name no flow-exec-review review call", () => {
    for (const [name, text] of [
      ["step-03-plan.md", step03],
      ["step-04-approval.md", step04],
      ["flow-epic-run/SKILL.md", playbook],
    ] as const) {
      expect(text, name).not.toContain("flow-exec-review review");
    }
  });

  it("step 4 no longer has an executive section or an accept reply", () => {
    expect(step04).not.toContain("### Executive review");
    expect(step04).not.toContain("- **`accept`**");
  });

  it("the manager's decision rules send only what the decision helper prepared and never merge", () => {
    expect(decisionRules).toContain("## Send what is prepared");
    expect(decisionRules).toContain("## Escalations");
    expect(decisionRules).toContain(
      "flow-exec-review decide --kind plan --slug <slug>",
    );
    expect(decisionRules).toContain(
      "never compose an approve, redirect or answer",
    );
    expect(decisionRules).toContain("never merge");
    expect(decisionRules).not.toContain("flow-exec-review review");
    for (const gone of ["## Shadow decision", "## Proposals", "ruling"]) {
      expect(decisionRules, gone).not.toContain(gone);
    }
  });

  it("the manager's decision rules print an escalation as written, name a pipeline by slug and read the brief's open Test Steps", () => {
    for (const phrase of [
      "word for word",
      "first three lines",
      "openTestSteps",
      "pipeline slug",
      "TELL THE OWNER",
    ]) {
      expect(decisionRules, phrase).toContain(phrase);
    }
    expect(decisionRules).not.toContain("ONE recommendation");
    expect(decisionRules).not.toContain("prSections");
  });

  it("step 5 runs stamp-check before the first flow-open-pr", () => {
    const step05 = read(
      "skills/pipeline/flow-pipeline/references/phases/step-05-implement.md",
    );
    const stamp = step05.indexOf("flow-exec-review stamp-check");
    expect(stamp).toBeGreaterThan(-1);
    const open = step05.indexOf("PR_URL=$(flow-open-pr");
    expect(open).toBeGreaterThan(-1);
    expect(open).toBeGreaterThan(stamp);
  });

  it("the /flow-epic-run playbook still orders the frontier and spawns no sub-agent", () => {
    expect(playbook).toContain("flow-exec-review order --epic <slug>");
    expect(playbook).not.toContain("Executive wave review");
    expect(playbook).toMatch(/spawn\s+\*\*no Task\/Agent sub-agent\*\*/);
  });

  it("governance: no session grants autonomy or writes grant.json", () => {
    expect(supervisorRulesContent).toContain(
      "Don't let a session grant autonomy",
    );
    expect(supervisorRulesContent).toContain("grants.json");
    expect(supervisorRulesContent).toContain("--relay");
    expect(supervisorRulesContent).toMatch(
      /not a\s+proof against a session that rewrites its own environment/,
    );
  });
});

describe("coder design-reading enforcement (#981)", () => {
  const skill = (name: string) =>
    fs.readFileSync(
      path.resolve(HERE, "..", "skills", "pipeline", name, "SKILL.md"),
      "utf8",
    );
  const walk = (dir: string): string[] =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .flatMap((e) =>
        e.isDirectory()
          ? walk(path.join(dir, e.name))
          : e.name.endsWith(".md")
            ? [path.join(dir, e.name)]
            : [],
      );

  it("flow-coder waits on the completion notification, then runs the skills check with one SendMessage", () => {
    const coder = skill("flow-coder");
    expect(coder).toContain("completion notification");
    expect(coder).toContain("never counts as completion");
    const start = coder.indexOf("**Skills check (entries with skill_docs).**");
    expect(start).toBeGreaterThan(-1);
    const block = coder.slice(start, coder.indexOf("\n\n## ", start));
    expect(block).toContain("flow-coder-skills-check");
    expect(block).toContain("SendMessage");
    expect(block).toContain("exactly ONE continuation");
    expect(block).toContain("one skills continuation");
    expect(block).toContain("artifactWriteRefused");
    expect(block).toContain("evidenceSkip");
    expect(block).not.toContain(
      "remove each rechecked path from skills_read_late",
    );
    expect(coder).not.toContain("falling back to a bounded Monitor");
  });

  it("flow-pr-review's fix-applier wait no longer treats an artifact poll as completion", () => {
    expect(skill("flow-pr-review")).not.toContain(
      "falling back to a bounded Monitor",
    );
  });

  it("flow-coder-instructions makes skill-docs reading a Read-tool pre-check and complete the final write", () => {
    const instructions = skill("flow-coder-instructions");
    expect(instructions).toContain("Skill-docs pre-check");
    expect(instructions).toContain("Read tool");
    expect(instructions).toContain("skills_read_late");
    expect(instructions).toContain("final artifact write");
    const flat = instructions.replace(/\s+/g, " ");
    expect(flat).toContain("Before the first edit of ANY entry");
    expect(flat).toContain("No exemption however small the edit");
    expect(flat).toContain("append-only");
    expect(flat).toContain("never a Bash heredoc or script");
    expect(flat).toContain(
      "Never issue your final reply or hand-back in the same message as an artifact write",
    );
  });

  it("flow-new-feature step 5 passes GUIDANCE_PLAN and --plan, and flow-coder merges via the helper", () => {
    const nf = skill("flow-new-feature");
    const coder = skill("flow-coder");
    expect(nf).toContain("GUIDANCE_PLAN:");
    expect(nf).toContain("flow-coder-skills-check");
    expect(nf).toContain("--plan auto");
    expect(nf).not.toContain("--design");
    expect(nf).toContain("GUIDANCE_PLAN: auto");
    expect(nf).not.toContain(".flow-tmp/plan.md when that file exists");
    expect(coder).toContain("flow-coder-guidance");
    expect(flat(coder)).toContain(
      'flow-coder-guidance --worktree "$WORKTREE" --plan auto --edit-set-file',
    );
    expect(coder).not.toContain('--plan "$GUIDANCE_PLAN"');
    expect(coder).toContain("GUIDANCE_PLAN");
    expect(coder).toContain("appending `--plan auto` when `GUIDANCE_PLAN`");
    for (const s of [coder, nf]) {
      expect(s).toContain(".flow-tmp/coder-edit-set.json");
    }
  });

  it("no skill under skills/ still emits the bare-skill-name wording", () => {
    const offenders = walk(path.resolve(HERE, "..", "skills")).filter((p) =>
      fs.readFileSync(p, "utf8").includes("skill not applied"),
    );
    expect(offenders).toEqual([]);
  });
});

describe("safeguards-stop retry bound", () => {
  const PHRASE = "at most one safeguards re-spawn";
  const root = path.resolve(HERE, "..");

  it.each([
    ["skills/pipeline/flow-coder/SKILL.md", 3],
    ["skills/pipeline/flow-pr-review/SKILL.md", 1],
    ["references/exemption-contracts.md", 3],
    ["skills/pipeline/flow-pipeline/references/safeguards-stop-retry.md", 2],
    [".claude/rules/flow-supervisor-contracts.md", 3],
  ])("%s states the bounded retry at least %i time(s)", (rel, min) => {
    const text = fs
      .readFileSync(path.join(root, rel), "utf8")
      .replace(/\s+/g, " ");
    expect(text.split(PHRASE).length - 1).toBeGreaterThanOrEqual(min);
  });
});

describe("consolidator safeguards-stop recovery contracts", () => {
  const root = path.resolve(HERE, "..");
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
  const flat = (rel: string) => read(rel).replace(/\s+/g, " ");

  it("the consolidator instructions carry no narration instruction and name the helper modes", () => {
    const text = read(
      "skills/pipeline/flow-consolidator-instructions/SKILL.md",
    );
    expect(text).not.toMatch(/even briefly|rolled back|considered relaxing/i);
    expect(text).not.toMatch(/both-sides|both sides/i);
    expect(text).toContain("--assemble");
    expect(text).toContain("--slim");
  });

  it("the consolidator agent invariants no longer require a both-sides summary", () => {
    const text = read("agents/core/flow-consolidator.md");
    expect(text).not.toContain("both-sides summary");
    expect(text).toContain("--assemble");
  });

  it("flow-pipeline Hard rules keep a safeguards re-spawn inside #1, #6 and #7", () => {
    expect(read("skills/pipeline/flow-pipeline/SKILL.md")).toContain(
      "A safeguards re-spawn stays inside #1, #6 and #7.",
    );
  });

  it("flow-pr-review Step 3.5 follows the consolidator shape and names the escalation", () => {
    const text = flat("skills/pipeline/flow-pr-review/SKILL.md");
    expect(text).toContain("Consolidator shape");
    expect(text).toContain("consolidator-safeguards-stop");
    expect(text).not.toContain("do not retry the Task call");
  });

  it("the resume.md step-8 row routes to a combining-only re-run only when the helper sets combiningOnly", () => {
    const row = read(
      "skills/pipeline/flow-pipeline/references/phases/resume.md",
    )
      .split("\n")
      .find((l) => l.startsWith("| `step-8` |")) as string;
    expect(row).toContain(".context.combiningOnly");
    expect(row).toContain("head SHA");
    expect(row).toContain("consolidator-result.json");
    expect(row).toContain("--resume-from 3.5");
    expect(row).toContain("resets the tag");
  });

  it("result-artifact-write-protocol.md names the consolidator-safeguards-stop reset exception", () => {
    const text = flat(
      "skills/pipeline/flow-pr-review/references/result-artifact-write-protocol.md",
    );
    expect(text).toContain("consolidator-safeguards-stop");
    expect(text).toContain("--resume-from 3.5");
    expect(text).toContain('"partial"');
  });

  it("flow-pr-review Step 3.5 names the missing result as the retry trigger", () => {
    const text = flat("skills/pipeline/flow-pr-review/SKILL.md");
    expect(text).toContain("A missing or empty artifact is the retry trigger");
    expect(text).toContain("flow-safeguards agent-lost");
  });

  it("the review phase authors the pause WHY from the result's summary", () => {
    const text = flat(
      "skills/pipeline/flow-pipeline/references/phases/step-08-review.md",
    );
    expect(text.match(/\(`--why`\) from [^.]*\.summary`/g)).toHaveLength(2);
  });

  it("the reviewer's failure text is read from the file name it is saved under", () => {
    const text = read(
      "skills/pipeline/flow-pipeline/references/safeguards-stop-retry.md",
    );
    expect(text).toContain(
      "--text-file .flow-tmp/safeguards-stop-lens-<lens>.txt",
    );
    expect(text).not.toContain("safeguards-stop-<lens>.txt");
  });

  it("the outdated-helper sentence the combining agent returns is not retried", () => {
    const sentence = /`(flow-agent-finding-schema is outdated[^`]*)`/.exec(
      flat("skills/pipeline/flow-consolidator-instructions/SKILL.md"),
    )?.[1];
    expect(parseAgentFailure(sentence ?? "")).toMatchObject({
      cause: "other",
      retryable: false,
    });
  });

  it("the retry line is identical in the contract and the combining agent's instructions", () => {
    const line = (rel: string) =>
      /`(SAFEGUARDS RETRY: a previous[^`]*)`/.exec(flat(rel))?.[1];
    const contract = line(
      "skills/pipeline/flow-pipeline/references/safeguards-stop-retry.md",
    );
    expect(contract).toContain("ended without a result");
    expect(
      line("skills/pipeline/flow-consolidator-instructions/SKILL.md"),
    ).toBe(contract);
  });
});

describe("flow-coder safeguards-stop retry entry", () => {
  const paragraph = () => {
    const text = fs.readFileSync(
      path.resolve(HERE, "..", "skills/pipeline/flow-coder/SKILL.md"),
      "utf8",
    );
    const start = text.indexOf("**Safeguards-stop retry.**");
    const end = text.indexOf("**Partial-result continuation.**", start);
    return text.slice(start, end).replace(/\s+/g, " ");
  };

  it("enters on a missing result with a recognised stop, not a failed Task", () => {
    expect(paragraph()).toContain("`stopped:true`");
    expect(paragraph()).toContain("missing, invalid or `status: partial`");
    expect(paragraph()).toContain("An unknown cause is never retried here");
    expect(paragraph()).not.toContain("the Task failed and");
  });
});

describe("flow-pr-review shared context block", () => {
  const dir = path.resolve(HERE, "..", "skills/pipeline/flow-pr-review");
  it("every {{VAR}} of the shared block is in Step 3's fill list", () => {
    const prompts = fs.readFileSync(
      path.join(dir, "references/agent-prompts.md"),
      "utf8",
    );
    const start = prompts.indexOf("## Shared Context Block");
    const block = prompts.slice(start, prompts.indexOf("\n---", start));
    const skillText = fs.readFileSync(path.join(dir, "SKILL.md"), "utf8");
    const vars = [...new Set(block.match(/\{\{[A-Z_]+\}\}/g) ?? [])];
    expect(vars).toContain("{{GUIDANCE_PATHS}}");
    for (const v of vars) expect(skillText).toContain(`\`${v}\``);
  });
});

describe("PR-body findings contract", () => {
  const skillPath = (...parts: string[]) =>
    path.resolve(HERE, "..", "skills", "pipeline", ...parts);
  const read = (...parts: string[]) =>
    fs.readFileSync(skillPath(...parts), "utf8");
  // Text from `heading` up to the next line starting with `until` (or EOF).
  const between = (text: string, heading: string, until: string): string => {
    const start = text.indexOf(heading);
    expect(start, `heading ${heading} not found`).toBeGreaterThanOrEqual(0);
    const rest = text.slice(start + heading.length);
    const end = rest.indexOf(until);
    return end === -1 ? rest : rest.slice(0, end);
  };

  const promptsText = agentPromptsContent;
  const productChecklist = read(
    "flow-pr-review",
    "references",
    "checklists",
    "product.md",
  );
  const consolidatorText = read("flow-consolidator-instructions", "SKILL.md");
  const fixApplierText = fixApplierContent;
  const step10 = between(
    prReviewContent,
    "\n## 10. Post Findings to PR",
    "\n## 11.",
  );

  it("the shared lens output format teaches the pr-body target", () => {
    const outputFormat = between(
      promptsText,
      "\n## Output Format",
      "\n## Negative Findings",
    );
    expect(outputFormat).toContain('"target": "pr-body"');
    expect(outputFormat).toContain("every code finding");
  });

  it("the product lens prompt and checklist no longer anchor Test Steps on a diff line", () => {
    for (const text of [promptsText, productChecklist]) {
      expect(text).not.toContain("[test-steps]");
      expect(text).not.toMatch(/anchor the finding on the diff file/i);
    }
    const productAgent = between(
      promptsText,
      "\n## Product Agent",
      "\n## Gemini Cross-Model Lens",
    );
    expect(productAgent).toContain('section: "Test Steps"');
  });

  it("the consolidator never drops a PR-body finding as out-of-diff", () => {
    expect(consolidatorText).toContain(
      "claim does not hold against the PR description",
    );
    expect(consolidatorText).toMatch(
      /out-of-diff rule never\s+applies to PR-body findings/,
    );
  });

  it("pr-review Step 10 concatenates the helper's block file in the summary command", () => {
    const heading = formatPrBodyBlock([{ body: "x" }])
      .split("\n")
      .find((l) => l);
    expect(step10).toContain(heading);
    const recipe = step10
      .split("\n")
      .find((l) => l.startsWith("gh pr comment"));
    expect(recipe, "Step 10 must carry a gh pr comment recipe").toBeDefined();
    expect(recipe).toContain(PR_BODY_BLOCK_FILENAME);
  });

  it("the fix-applier routes PR-body fixes on target, not a subject prefix", () => {
    expect(fixApplierText).toContain('target: "pr-body"');
    expect(fixApplierText).not.toContain("[test-steps]");
  });
});

describe("approval NEXT ACTION docs track approvalNextAction", () => {
  const ROOT = path.resolve(HERE, "..");
  const phases = "skills/pipeline/flow-pipeline/references";
  const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
  const step03 = read(`${phases}/phases/step-03-plan.md`);
  const contract = read(`${phases}/pause-output-contract.md`);

  it("step-03-plan.md shows the helper's default and above-threshold lines", () => {
    expect(step03).toContain(`NEXT ACTION: ${approvalNextAction(undefined)}`);
    expect(step03).toContain(`NEXT ACTION: ${approvalNextAction(356000)}`);
  });

  it("pause-output-contract.md shows the helper's default line", () => {
    expect(contract).toContain(`NEXT ACTION: ${approvalNextAction(undefined)}`);
  });

  it("step-03-plan.md keeps the chat Next-action mirror rule", () => {
    expect(step03).toMatch(/lead this slot with\s+`approve, then clear`/);
  });
});

describe("no caller of a removed manager command is left", () => {
  const ROOT = path.resolve(HERE, "..");
  const REMOVED = [
    "RULING <",
    "flow-exec-review status",
    "flow-exec-review ruling",
    "flow-manager-note",
  ];
  // Left for f3-retire-rulings: the ruling store, the ctl verbs that read it,
  // and the window's belt-and-braces deny rule.
  const ALLOWED = new Set([
    "bin/lib/manager-rulings.ts",
    "bin/flow-manager-ctl.ts",
    "bin/lib/manager-settings.ts",
  ]);
  const walked: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(full);
      } else if (
        /\.(md|ts)$/.test(entry.name) &&
        !entry.name.endsWith(".test.ts")
      ) {
        walked.push(path.relative(ROOT, full));
      }
    }
  };
  for (const dir of ["skills", "references", "docs", "bin"]) {
    walk(path.join(ROOT, dir));
  }

  it("walks the skills, references, docs and bin trees", () => {
    expect(walked).toContain("skills/pipeline/flow-manage/SKILL.md");
    expect(walked).toContain("bin/flow-exec-review.ts");
    expect(walked).toContain("docs/configuration.md");
  });

  it("names none of the removed commands outside the allow-list", () => {
    const hits = walked
      .filter((rel) => !ALLOWED.has(rel))
      .flatMap((rel) => {
        const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
        return REMOVED.filter((s) => text.includes(s)).map(
          (s) => `${rel}: ${s}`,
        );
      });
    expect(hits).toEqual([]);
  });
});

describe("first-questions opinion anchors", () => {
  // The prose that makes a first-questions opinion work: the rules the pipeline
  // follows when the manager's view arrives, the reply forms the owner types,
  // the full-question digest the manager's blind brief is cut from, and the
  // manager window's rows. Losing one leaves a code path with no instruction.
  const ROOT = path.resolve(HERE, "..");
  const REFS = "skills/pipeline/flow-pipeline/references";
  const read = (p: string) =>
    fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\s+/g, " ");
  const expectAll = (p: string, phrases: string[]) => {
    const text = read(p);
    for (const phrase of phrases)
      expect(text, `${p}: ${phrase}`).toContain(phrase);
  };

  it("the message rules print the manager's view verbatim and adopt advised conditions only on approve", () => {
    expectAll(`${REFS}/manager-messages.md`, [
      "### ❓ The manager's view",
      "Print that text verbatim as your whole reply",
      "keep its `Manager's picks:` line and decision id",
      "flow-manager-msg adopt --id",
      "`approve without conditions` approves without running `adopt`",
      "a redirect loops to step 3 without running it",
      "Never write a condition into the plan by hand",
    ]);
    expectAll(`${REFS}/phases/step-04-approval.md`, ["flow-manager-msg adopt"]);
  });

  it("the playbook parses `manager` and `<n><letter> manager` and keeps owner-picks questions with the owner", () => {
    expectAll(`${REFS}/interview-playbook.md`, [
      "`manager` and `<n><letter> manager`",
      "`Manager's picks:` line of the newest accepted opinion note",
      "`2b manager`",
      "With no accepted opinion note for this round, say so and keep the pause",
      "never settles an `OWNER PICKS —` question",
      "name the manager's letter and ask the owner to type it",
      "starting `Goal as I read it:`",
    ]);
    expectAll(`${REFS}/redirect-handling.md`, [
      "`manager` or `<n><letter> manager`",
    ]);
  });

  it("step 1 writes the full question shape, a triaging write between rounds, and loops to item 1", () => {
    expectAll(`${REFS}/phases/step-01-triage.md`, [
      "Write every `still-open` question in full",
      "flow-state-update --phase triaging --interview-stdin",
      "Repeat from item 1 above for a non-empty frontier",
      "flow-state-update --phase triage-pending-interview --interview-stdin",
      '{"covered":true}',
      "The manager's view usually arrives within a few minutes; answer now or wait.",
    ]);
  });

  it("compaction keeps the newest opinion note's picks", () => {
    expectAll("references/compact-anchors.md", [
      "The newest opinion note's decision id and its `Manager's picks:` line",
    ]);
  });

  it("the manager window's rules route a clarification, an owner line and an opinion note", () => {
    expectAll("skills/pipeline/flow-manage/references/decision-rules.md", [
      "`triage-pending-clarification` (new)",
      "only the owner can clarify",
      "naming `flow attach <slug>`",
      "outcome `owner-line`",
      "TELL THE OWNER about <slug>",
      '`state: "no-opinion"`',
      "manager.planApproval: advise",
    ]);
    expectAll("skills/pipeline/flow-manage/references/wake-protocol.md", [
      "`escalation` or `owner-line`",
    ]);
    expectAll("references/executive-review.md", [
      "At first questions (the task section says opinion only)",
      "OWNER PICKS —",
    ]);
  });
});

describe("the safe-to-clear line belongs to the Stop hook, not to any skill", () => {
  const skillsDir = path.resolve(HERE, "..", "skills");
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return walk(full);
      return e.name.endsWith(".md") ? [full] : [];
    });
  const files = walk(skillsDir);
  const rel = (f: string) => path.relative(skillsDir, f);

  it("no shipped skill tells the model to echo or copy the arm line, or links the old anchor", () => {
    const offenders: string[] = [];
    for (const f of files) {
      const text = flat(fs.readFileSync(f, "utf8"));
      if (
        text.includes("arm-signal-echo-verbatim") ||
        text.includes("Checkpoint arm signal (echo-verbatim)") ||
        /\b(echo|copy)\b[^.]{0,120}`checkpointed: /i.test(text) ||
        text.includes("last-arm-banner")
      ) {
        offenders.push(rel(f));
      }
    }
    expect(offenders).toEqual([]);
  });

  it("resume.md scopes the show-and-wait rule to rows without a prompt and defers --consume", () => {
    const text = fs.readFileSync(
      path.join(
        skillsDir,
        "pipeline/flow-pipeline/references/phases/resume.md",
      ),
      "utf8",
    );
    const f = flat(text);
    expect(text).toContain("**Show-and-wait rule.**");
    expect(f).toContain("Open question at <phase> (saved automatically");
    expect(f).toContain("never read it, or the saved reply, as an approval");
    expect(f).toContain(
      "It replaces a row's own action only where that row has no prompt of its own",
    );
    for (const phrase of [
      "`step-1` with reason `awaiting-triage-clarification`",
      "from phase `approval-pending-clarification`",
      "from `plan-pending-interview` with `plan.md` on disk",
      "and `browser-retry`",
      "renders its own prompt exactly as the row says",
    ]) {
      expect(f, phrase).toContain(phrase);
    }
    expect(f).toContain("**Consume timing.**");
    expect(f).toContain("do NOT run `flow-checkpoint --consume` on that turn");
    expect(f).toContain("never overrides `.context.continueAt`");
    expect(f).not.toContain("safe, lossy degrade");
    for (const row of ["| `step-4` |", "| `browser-retry` |"]) {
      const line = text.split("\n").find((l) => l.startsWith(row)) as string;
      expect(line, row).toContain("show-and-wait rule");
    }
    const epic = flat(
      fs.readFileSync(
        path.join(skillsDir, "pipeline/flow-epic-create/SKILL.md"),
        "utf8",
      ),
    );
    expect(epic).toContain("keeps its own render");
    expect(epic).toContain("never treat it as an approval");
  });
});
