import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  collectEvidence,
  findCoderTranscripts,
  mergeEvidence,
  readTranscriptEvidence,
  type TranscriptEvidence,
} from "./coder-transcript";

const CWD = "/home/u/work/repo";
const ART = `${CWD}/.flow-tmp/coder-result.json`;
const DOC = "/home/u/.flow/skills/flow-testing/SKILL.md";
const DOC2 = "/home/u/.flow/skills/flow-ui-ux/SKILL.md";

let n = 0;
const line = (o: object) => JSON.stringify({ cwd: CWD, ...o });
const spawn = (text: string = `write ${ART}`, extra: object = {}) =>
  line({ type: "user", promptId: "p1", message: { content: text }, ...extra });
const use = (name: string, input: object, id = `t${++n}`) =>
  line({
    type: "assistant",
    message: { id: `m${n}`, content: [{ type: "tool_use", id, name, input }] },
  });
const result = (id: string, extra: object = {}, block: object = {}) =>
  line({
    type: "user",
    message: {
      content: [
        { type: "tool_result", tool_use_id: id, content: "ok", ...block },
      ],
    },
    ...extra,
  });
/** A tool call plus its result, as adjacent lines. */
const call = (
  name: string,
  input: object,
  opts: { error?: boolean; extra?: object; text?: string } = {},
) => {
  const id = `t${++n}`;
  return [
    use(name, input, id),
    result(id, opts.extra, {
      ...(opts.error ? { is_error: true } : {}),
      ...(opts.text ? { content: opts.text } : {}),
    }),
  ];
};
const log = (...parts: (string | string[])[]) => parts.flat().join("\n");
const coordinator = () =>
  line({
    type: "user",
    isMeta: true,
    promptId: "p2",
    origin: { kind: "coordinator" },
    message: {
      content: "The coordinator sent a message while you were working:",
    },
  });

const paths = (e: TranscriptEvidence) => e.reads.map((r) => r.path);

describe("readTranscriptEvidence reads", () => {
  it("counts only successful, unranged Read calls", () => {
    const ev = readTranscriptEvidence(
      log(
        spawn(),
        call("Read", { file_path: DOC }),
        call("Read", { file_path: "/x/failed.md" }, { error: true }),
        call("Read", { file_path: "/x/ranged.md", offset: 5 }),
        call("Read", { file_path: "/x/limited.md", limit: 10 }),
        call("Bash", { command: `cat ${DOC2}` }),
      ),
      ART,
    );
    expect(ev.recognized).toBe(true);
    expect(paths(ev)).toEqual([DOC]);
    expect(ev.reads[0]).toEqual({
      path: DOC,
      afterEdit: false,
      afterFollowUp: false,
    });
  });

  it("dedupes a repeated read by its first occurrence", () => {
    const ev = readTranscriptEvidence(
      log(
        call("Read", { file_path: DOC }),
        call("Edit", { file_path: "/a.ts" }),
        call("Read", { file_path: DOC }),
      ),
      ART,
    );
    expect(ev.reads).toHaveLength(1);
    expect(ev.reads[0].afterEdit).toBe(false);
  });

  it("is unrecognized when no assistant tool call parses", () => {
    expect(readTranscriptEvidence(spawn(), ART).recognized).toBe(false);
    expect(readTranscriptEvidence("", ART)).toEqual({
      recognized: false,
      reads: [],
      artifactWriteRefused: false,
    });
  });

  it("skips malformed and non-object lines without throwing", () => {
    const ev = readTranscriptEvidence(
      log("{not json", "42", "null", "[]", call("Read", { file_path: DOC })),
      ART,
    );
    expect(paths(ev)).toEqual([DOC]);
  });

  it("ignores api-request-blob entries that re-embed tool blocks", () => {
    const blob = line({
      type: "api-request-blob",
      request: {
        messages: [
          {
            content: [
              {
                type: "tool_use",
                id: "dup",
                name: "Read",
                input: { file_path: DOC2 },
              },
            ],
          },
          {
            content: [
              { type: "tool_result", tool_use_id: "dup", content: "x" },
            ],
          },
        ],
      },
    });
    const ev = readTranscriptEvidence(
      log(call("Read", { file_path: DOC }), blob),
      ART,
    );
    expect(paths(ev)).toEqual([DOC]);
  });
});

describe("readTranscriptEvidence ordering", () => {
  it("marks reads after the first Edit/Write of a non-artifact file", () => {
    const ev = readTranscriptEvidence(
      log(
        call("Read", { file_path: DOC }),
        call("Write", { file_path: ART }),
        call("Edit", { file_path: "/home/u/work/repo/src/a.ts" }),
        call("Read", { file_path: DOC2 }),
      ),
      ART,
    );
    expect(ev.reads.map((r) => r.afterEdit)).toEqual([false, true]);
  });

  it("counts a Bash edit only with a write marker naming an edit-set file", () => {
    const edit = (cmd: string) =>
      readTranscriptEvidence(
        log(call("Bash", { command: cmd }), call("Read", { file_path: DOC })),
        ART,
        { editFiles: ["src/a.svelte"] },
      ).reads[0].afterEdit;
    expect(edit("python3 -c \"open('src/a.svelte','w').write('x')\"")).toBe(
      true,
    );
    expect(edit("sed -i 's/a/b/' src/a.svelte")).toBe(true);
    expect(edit("echo hi > src/a.svelte")).toBe(true);
    expect(edit("sed -n 1,5p src/a.svelte")).toBe(false);
    expect(edit("python3 -c \"open('src/other.ts','w').write('x')\"")).toBe(
      false,
    );
    const noFiles = readTranscriptEvidence(
      log(
        call("Bash", { command: "sed -i s/a/b/ src/a.svelte" }),
        call("Read", { file_path: DOC }),
      ),
      ART,
    );
    expect(noFiles.reads[0].afterEdit).toBe(false);
  });

  it("treats a failed Edit as not an edit", () => {
    const ev = readTranscriptEvidence(
      log(
        call("Edit", { file_path: "/a.ts" }, { error: true }),
        call("Read", { file_path: DOC }),
      ),
      ART,
    );
    expect(ev.reads[0].afterEdit).toBe(false);
  });
});

describe("readTranscriptEvidence follow-up detection", () => {
  const withFollow = (before: string[], after: string[]) =>
    log(spawn(), before, coordinator(), after);

  it("marks reads after the coordinator message, not isMeta preamble or harness messages", () => {
    const preamble = line({
      type: "user",
      isMeta: true,
      promptId: "p1",
      message: { content: "<system-reminder>x</system-reminder>" },
    });
    const safety = line({
      type: "user",
      promptId: "p3",
      message: {
        content: "Your response above was stopped by a safety classifier",
      },
    });
    const notif = line({
      type: "user",
      origin: { kind: "task-notification" },
      promptId: "p4",
      message: { content: "done" },
    });
    const ev = readTranscriptEvidence(
      withFollow(
        [preamble, safety, notif, ...call("Read", { file_path: DOC })],
        call("Read", { file_path: DOC2 }),
      ),
      ART,
    );
    expect(ev.reads.map((r) => r.afterFollowUp)).toEqual([false, true]);
  });

  it("falls back to a changed promptId when no entry carries origin", () => {
    const follow = line({
      type: "user",
      promptId: "p2",
      message: { content: "please recheck" },
    });
    const ev = readTranscriptEvidence(
      log(
        spawn(),
        call("Read", { file_path: DOC }),
        follow,
        call("Read", { file_path: DOC2 }),
      ),
      ART,
    );
    expect(ev.reads.map((r) => r.afterFollowUp)).toEqual([false, true]);
  });

  it("reports no follow-up when none exists", () => {
    const ev = readTranscriptEvidence(
      log(spawn(), call("Read", { file_path: DOC })),
      ART,
    );
    expect(ev.reads[0].afterFollowUp).toBe(false);
  });
});

describe("readTranscriptEvidence artifact refusal", () => {
  const reject = { permissionDecision: { decision: "reject" } };
  const rel = ".flow-tmp/coder-result.json";

  it("flags a refused relative-path Bash write", () => {
    const ev = readTranscriptEvidence(
      log(
        call(
          "Bash",
          { command: `python3 -c "open('${rel}','w')"` },
          { error: true, extra: reject },
        ),
      ),
      ART,
    );
    expect(ev.artifactWriteRefused).toBe(true);
  });

  it("matches the ./ form and a Write call on the absolute path", () => {
    expect(
      readTranscriptEvidence(
        log(
          call(
            "Bash",
            { command: `cat > ./${rel}` },
            { error: true, extra: reject },
          ),
        ),
        ART,
      ).artifactWriteRefused,
    ).toBe(true);
    expect(
      readTranscriptEvidence(
        log(call("Write", { file_path: ART }, { error: true, extra: reject })),
        ART,
      ).artifactWriteRefused,
    ).toBe(true);
  });

  it("recognizes a denial carried only by the error text", () => {
    const ev = readTranscriptEvidence(
      log(
        call(
          "Bash",
          { command: `echo > ${rel}` },
          { error: true, text: "Permission for this action was denied" },
        ),
      ),
      ART,
    );
    expect(ev.artifactWriteRefused).toBe(true);
  });

  it("does not treat a plain non-zero exit as a refusal", () => {
    const ev = readTranscriptEvidence(
      log(
        call(
          "Bash",
          { command: `jq -e .status ${rel}` },
          { error: true, text: "Exit code 1" },
        ),
      ),
      ART,
    );
    expect(ev.artifactWriteRefused).toBe(false);
  });

  it("clears the refusal after a later successful Write or Edit on the artifact", () => {
    const ev = readTranscriptEvidence(
      log(
        call(
          "Bash",
          { command: `echo > ${rel}` },
          { error: true, extra: reject },
        ),
        call("Edit", { file_path: ART }),
      ),
      ART,
    );
    expect(ev.artifactWriteRefused).toBe(false);
  });

  it("clears a refused Bash artifact write after a later successful Bash write", () => {
    const ev = readTranscriptEvidence(
      log(
        call(
          "Bash",
          { command: `echo > ${rel}` },
          { error: true, extra: reject },
        ),
        call("Bash", { command: `printf x | tee ${rel}` }),
      ),
      ART,
    );
    expect(ev.artifactWriteRefused).toBe(false);
  });

  it("does not count a refused non-write Bash call that only names the artifact", () => {
    const ev = readTranscriptEvidence(
      log(
        call("Bash", { command: `rm ${rel}` }, { error: true, extra: reject }),
      ),
      ART,
    );
    expect(ev.artifactWriteRefused).toBe(false);
  });

  it("is false when nothing targeted the artifact", () => {
    expect(
      readTranscriptEvidence(
        log(call("Bash", { command: "ls" }, { error: true, extra: reject })),
        ART,
      ).artifactWriteRefused,
    ).toBe(false);
  });
});

describe("mergeEvidence", () => {
  const ev = (
    reads: TranscriptEvidence["reads"],
    refused: boolean,
    recognized = true,
  ): TranscriptEvidence => ({
    recognized,
    reads,
    artifactWriteRefused: refused,
  });

  it("is late only when late in every transcript that read the path", () => {
    const merged = mergeEvidence([
      ev(
        [
          { path: "/a", afterEdit: true, afterFollowUp: false },
          { path: "/b", afterEdit: true, afterFollowUp: false },
        ],
        true,
      ),
      ev(
        [
          { path: "/a", afterEdit: false, afterFollowUp: false },
          { path: "/c", afterEdit: false, afterFollowUp: true },
        ],
        false,
      ),
    ]);
    expect(merged.reads).toEqual([
      { path: "/a", afterEdit: false, afterFollowUp: false },
      { path: "/b", afterEdit: true, afterFollowUp: false },
      { path: "/c", afterEdit: false, afterFollowUp: true },
    ]);
    expect(merged.artifactWriteRefused).toBe(false);
    expect(merged.recognized).toBe(true);
  });

  it("stays late when each transcript is late through a different flag", () => {
    const merged = mergeEvidence([
      ev([{ path: "/a", afterEdit: true, afterFollowUp: false }], false),
      ev([{ path: "/a", afterEdit: false, afterFollowUp: true }], false),
    ]);
    const [r] = merged.reads;
    expect(r.afterEdit || r.afterFollowUp).toBe(true);
  });

  it("returns an unrecognized empty evidence for an empty list", () => {
    expect(mergeEvidence([])).toEqual({
      recognized: false,
      reads: [],
      artifactWriteRefused: false,
    });
  });
});

describe("findCoderTranscripts and collectEvidence", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "coder-transcript-"));
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
  const T0 = Date.parse("2026-11-30T10:00:00.000Z");

  const put = (
    proj: string,
    session: string,
    name: string,
    firstTs: string,
    prompt: string,
    body = "",
  ) => {
    const dir = path.join(root, proj, session, "subagents");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name);
    fs.writeFileSync(
      file,
      `${JSON.stringify({ type: "user", timestamp: firstTs, message: { content: prompt } })}\n${body}`,
    );
    return file;
  };

  it("prefers the session dir, filters by artifact path and timestamp, sorts by start", () => {
    const late = put(
      "p1",
      "sess",
      "agent-b.jsonl",
      "2026-11-30T10:05:00.000Z",
      `x ${ART}`,
    );
    const early = put(
      "p1",
      "sess",
      "agent-a.jsonl",
      "2026-11-30T10:01:00.000Z",
      `x ${ART}`,
    );
    put(
      "p1",
      "sess",
      "agent-c.jsonl",
      "2026-11-30T10:02:00.000Z",
      "no artifact here",
    );
    put("p1", "sess", "agent-d.jsonl", "2026-11-30T09:00:00.000Z", `x ${ART}`);
    put("p1", "other", "agent-e.jsonl", "2026-11-30T10:03:00.000Z", `x ${ART}`);
    const found = findCoderTranscripts(ART, T0, {
      sessionId: "sess",
      projectsRoot: root,
    });
    expect(found).toEqual([early, late]);
  });

  it("falls back to the broad scan when the session dir has no match or no id is given", () => {
    const hit = put(
      "p2",
      "sess2",
      "agent-f.jsonl",
      "2026-11-30T10:10:00.000Z",
      `y ${ART}`,
    );
    expect(
      findCoderTranscripts(ART, Date.parse("2026-11-30T10:09:00.000Z"), {
        sessionId: "sess",
        projectsRoot: root,
      }),
    ).toEqual([hit]);
    expect(
      findCoderTranscripts(ART, Date.parse("2026-11-30T10:09:00.000Z"), {
        projectsRoot: root,
      }),
    ).toEqual([hit]);
  });

  it("drops files older than the mtime cutoff and tolerates a missing root", () => {
    const stale = put(
      "p3",
      "sess3",
      "agent-g.jsonl",
      "2026-11-30T10:20:00.000Z",
      `z ${ART}`,
    );
    const old = new Date("2020-01-01T00:00:00Z");
    fs.utimesSync(stale, old, old);
    expect(
      findCoderTranscripts(ART, Date.parse("2026-11-30T10:19:00.000Z"), {
        projectsRoot: root,
      }),
    ).toEqual([]);
    expect(
      findCoderTranscripts(ART, T0, { projectsRoot: path.join(root, "nope") }),
    ).toEqual([]);
  });

  it("matches a text-block-array spawn prompt", () => {
    const dir = path.join(root, "p4", "sess4", "subagents");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "agent-h.jsonl");
    fs.writeFileSync(
      file,
      `${JSON.stringify({ type: "user", timestamp: "2026-11-30T10:30:00.000Z", message: { content: [{ type: "text", text: `go ${ART}` }] } })}\n`,
    );
    expect(
      findCoderTranscripts(ART, Date.parse("2026-11-30T10:29:00.000Z"), {
        sessionId: "sess4",
        projectsRoot: root,
      }),
    ).toEqual([file]);
  });

  it("collects evidence from explicit paths and names each skip reason", () => {
    const good = path.join(root, "good.jsonl");
    fs.writeFileSync(good, log(spawn(), call("Read", { file_path: DOC })));
    const junk = path.join(root, "junk.jsonl");
    fs.writeFileSync(junk, "not a transcript\n");
    const base = { artifactPath: ART, notBeforeMs: T0 };
    const ok = collectEvidence({ ...base, transcripts: [good] });
    expect(ok.evidenceSkip).toBeNull();
    expect(paths(ok.evidence as TranscriptEvidence)).toEqual([DOC]);
    expect(
      collectEvidence({
        ...base,
        transcripts: [path.join(root, "missing.jsonl")],
      }).evidenceSkip,
    ).toBe("transcript-not-found");
    const bad = collectEvidence({ ...base, transcripts: [junk] });
    expect(bad.evidence).toBeNull();
    expect(bad.evidenceSkip).toBe("transcript-unrecognized");
    expect(bad.transcripts).toEqual([junk]);
  });
});
