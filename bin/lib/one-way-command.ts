const SHELL_TAGS = new Set([
  "",
  "sh",
  "bash",
  "zsh",
  "shell",
  "console",
  "sql",
]);
const SQL_START = /^(?:DROP|TRUNCATE|DELETE|ALTER|INSERT|UPDATE|CREATE)\b/;
const BARE_WORD = /^[a-z][a-z0-9-]*$/;
const LOCAL_PATH = /^[\w./-]+$/;
const PATH_COMMAND = /^(?:~|\/)?[\w.-]*(?:\/[\w.-]+)+$/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=\S*\s+/;
const ENV_OPTION = /^(?:-u\s+\S+|-i|--)(?:\s+|$)/;

function stripPrefixes(span: string): { rest: string; local: boolean } {
  let rest = span.trim();
  let inEnv = false;
  let local = false;
  for (;;) {
    const m =
      ASSIGNMENT.exec(rest) ??
      /^!\s*/.exec(rest) ??
      /^sudo\s+/.exec(rest) ??
      /^env\s+/.exec(rest) ??
      (inEnv ? ENV_OPTION.exec(rest) : null);
    if (m) {
      if (/^env\s/.test(m[0])) inEnv = true;
      rest = rest.slice(m[0].length);
    } else if (rest.startsWith("./")) {
      local = true;
      rest = rest.slice(2);
    } else {
      return { rest, local };
    }
  }
}

function isCommandSpan(span: string): boolean {
  const text = span.trim();
  if (SQL_START.test(text)) return true;
  const { rest, local } = stripPrefixes(text);
  const tokens = rest.split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return false;
  return (
    (local ? LOCAL_PATH : BARE_WORD).test(tokens[0]) ||
    PATH_COMMAND.test(tokens[0])
  );
}

function fenceTag(line: string): string | null {
  const m = /^\s*(?:[-*]\s+)?```+\s*([^\s`]*)/.exec(line);
  return m ? m[1].toLowerCase() : null;
}

/** The command texts on each input line, aligned by index. */
export function commandsByLine(lines: string[]): string[][] {
  const fence = { open: false, shell: false };
  return lines.map((line) => {
    const tag = fenceTag(line);
    if (tag !== null) {
      fence.open = !fence.open;
      fence.shell = fence.open && SHELL_TAGS.has(tag);
      return [];
    }
    if (fence.open) return fence.shell && line.trim() ? [line.trim()] : [];
    return [...line.matchAll(/`([^`\n]+)`/g)]
      .map((m) => m[1])
      .filter(isCommandSpan);
  });
}

export function commandTexts(lines: string[]): string[] {
  return commandsByLine(lines).flat();
}
