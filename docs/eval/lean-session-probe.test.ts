import { describe, expect, it } from "vitest";
import { FLOW_USED_TOOLS } from "../../bin/lib/lean-session-settings";
import {
  diffSurfaces,
  probeFailure,
  requestFault,
  type SessionSurface,
  sessionSurface,
} from "./lean-session-probe";

const line = (o: unknown) => JSON.stringify(o);

const init = (extra: Record<string, unknown> = {}) =>
  line({
    type: "system",
    subtype: "init",
    claude_code_version: "2.1.346",
    tools: ["Bash", "Read"],
    mcp_servers: [{ name: "chrome-devtools", status: "connected" }],
    skills: ["flow-coder"],
    ...extra,
  });

const assistant = (input: number, create: number, read: number) =>
  line({
    type: "assistant",
    message: {
      role: "assistant",
      usage: {
        input_tokens: input,
        cache_creation_input_tokens: create,
        cache_read_input_tokens: read,
        output_tokens: 3,
      },
    },
  });

const surface = (over: Partial<SessionSurface> = {}): SessionSurface => ({
  firstTurnTokens: 1000,
  tools: [...FLOW_USED_TOOLS],
  mcpServers: ["chrome-devtools"],
  skills: [],
  ...over,
});

describe("sessionSurface", () => {
  it("should read the init event, later additions and the last assistant usage", () => {
    // Arrange
    const stdout = [
      init(),
      assistant(1, 2, 3),
      line({
        type: "system",
        subtype: "mcp_update",
        mcp_servers: [{ name: "claude.ai Gmail" }],
        skills: ["anthropic-skills:pdf"],
      }),
      assistant(10, 20, 30),
    ].join("\n");

    // Act
    const s = sessionSurface(stdout);

    // Assert
    expect(s).toEqual({
      firstTurnTokens: 60,
      tools: ["Bash", "Read"],
      mcpServers: ["chrome-devtools", "claude.ai Gmail"],
      skills: ["flow-coder", "anthropic-skills:pdf"],
    });
  });

  it("should return null on a stream with no init event", () => {
    expect(sessionSurface(assistant(1, 1, 1))).toBeNull();
    expect(sessionSurface("")).toBeNull();
  });
});

describe("diffSurfaces", () => {
  it("should name removed tools, servers and skills and the tokens saved", () => {
    const before = surface({
      firstTurnTokens: 5000,
      tools: [...FLOW_USED_TOOLS, "Artifact"],
      mcpServers: ["chrome-devtools", "claude.ai Gmail"],
      skills: ["anthropic-skills:pdf"],
    });
    const after = surface({ firstTurnTokens: 3000 });

    const d = diffSurfaces(before, after);

    expect(d.tokensSaved).toBe(2000);
    expect(d.removedTools).toEqual(["Artifact"]);
    expect(d.removedMcpServers).toEqual(["claude.ai Gmail"]);
    expect(d.removedSkills).toEqual(["anthropic-skills:pdf"]);
    expect(d.missingRequired).toEqual([]);
  });

  it("should report missingRequired when a used tool or the chrome-devtools server disappears", () => {
    const before = surface();
    const after = surface({
      tools: FLOW_USED_TOOLS.filter((t) => t !== "ScheduleWakeup"),
      mcpServers: [],
    });

    expect(diffSurfaces(before, after).missingRequired).toEqual([
      "ScheduleWakeup",
      "chrome-devtools",
    ]);
  });

  it("should mark a feature whose target survives the switch as unproven", () => {
    const both = surface({ tools: [...FLOW_USED_TOOLS, "Artifact"] });

    const d = diffSurfaces(both, both);

    expect(d.unprovenSwitches).toEqual(["artifact"]);
  });

  it("should mark a feature whose target is absent from both arms as unobserved", () => {
    const d = diffSurfaces(surface(), surface());

    expect(d.unobservedSwitches).toEqual([
      "artifact",
      "workflows",
      "connectors",
      "syncedSkills",
    ]);
    expect(d.unprovenSwitches).toEqual([]);
  });
});

describe("requestFault", () => {
  const result = (over: Record<string, unknown> = {}) =>
    line({ type: "result", subtype: "success", is_error: false, ...over });

  it("should accept a success envelope with positive request usage", () => {
    expect(
      requestFault([init(), assistant(1, 2, 3), result()].join("\n")),
    ).toBeNull();
  });

  it("should reject a missing, error or non-success result envelope", () => {
    const body = [init(), assistant(1, 2, 3)];
    expect(requestFault(body.join("\n"))).toBe("no result envelope");
    expect(
      requestFault([...body, result({ is_error: true })].join("\n")),
    ).toContain("error");
    expect(
      requestFault(
        [...body, result({ subtype: "error_max_turns" })].join("\n"),
      ),
    ).toContain("error_max_turns");
  });

  it("should reject a completed request with zero usage", () => {
    expect(
      requestFault([init(), assistant(0, 0, 0), result()].join("\n")),
    ).toBe("zero request usage");
  });
});

describe("probeFailure", () => {
  const base = {
    tokensSaved: 1,
    removedTools: [],
    removedMcpServers: [],
    removedSkills: [],
    missingRequired: [],
    unprovenSwitches: [],
    unobservedSwitches: [],
  } satisfies Parameters<typeof probeFailure>[0];

  it("should pass a clean comparison and keep unobserved switches informational", () => {
    expect(probeFailure(base)).toBeUndefined();
    expect(
      probeFailure({ ...base, unobservedSwitches: ["artifact"] }),
    ).toBeUndefined();
  });

  it("should fail on a missing required tool or an unproven switch and name it", () => {
    expect(probeFailure({ ...base, missingRequired: ["Bash"] })).toContain(
      "missing required: Bash",
    );
    expect(
      probeFailure({ ...base, unprovenSwitches: ["connectors"] }),
    ).toContain("unproven switches: connectors");
  });
});
