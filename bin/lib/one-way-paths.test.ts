import { describe, expect, it } from "vitest";
import {
  DESTRUCTIVE_STATEMENT_RE,
  matchOneWayPath,
  planOneWayPaths,
} from "./one-way-paths";

describe("matchOneWayPath", () => {
  it("should class terraform and hcl files as infrastructure", () => {
    for (const p of ["main.tf", "env/prod.tfvars", "a/b.hcl"]) {
      expect(matchOneWayPath(p)).toBe("infrastructure");
    }
  });

  it("should class a file under an infra directory as infrastructure", () => {
    for (const p of ["terraform/x.yml", "infra/a/b.json", "infrastructure/c"]) {
      expect(matchOneWayPath(p)).toBe("infrastructure");
    }
    expect(matchOneWayPath("docs/infra-notes.md")).toBeNull();
  });

  it("should class a file under .github/workflows as workflow", () => {
    expect(matchOneWayPath(".github/workflows/ci.yml")).toBe("workflow");
    expect(matchOneWayPath(".github/CODEOWNERS")).toBeNull();
  });

  it("should match a migration only when a changed line is destructive", () => {
    const p = "db/migrations/001_x.sql";
    expect(matchOneWayPath(p, ["ALTER TABLE t ADD COLUMN c int;"])).toBeNull();
    expect(matchOneWayPath(p, ["DROP TABLE t;"])).toBe("migration-destructive");
  });

  it("should not match a migration with no changed lines given", () => {
    expect(matchOneWayPath("db/migrations/001_x.sql")).toBeNull();
    expect(matchOneWayPath("db/migrations/001_x.sql", [])).toBeNull();
  });

  it("should not match a destructive statement outside a migrations sql file", () => {
    expect(matchOneWayPath("db/seed.sql", ["DROP TABLE t;"])).toBeNull();
    expect(
      matchOneWayPath("migrations/notes.md", ["DROP TABLE t;"]),
    ).toBeNull();
  });
});

describe("DESTRUCTIVE_STATEMENT_RE", () => {
  it("should match each destructive statement in any case", () => {
    for (const s of [
      "DROP TABLE a",
      "drop database a",
      "Drop Schema a",
      "dRoP iNdEx i",
      "TRUNCATE a",
      "truncate table a",
      "alter table a drop column c",
    ]) {
      expect(DESTRUCTIVE_STATEMENT_RE.test(s)).toBe(true);
    }
  });

  it("should not match an additive statement", () => {
    for (const s of [
      "CREATE TABLE a (id int)",
      "ALTER TABLE a ADD COLUMN c int",
    ]) {
      expect(DESTRUCTIVE_STATEMENT_RE.test(s)).toBe(false);
    }
  });
});

describe("planOneWayPaths", () => {
  it("should keep only the one-way paths", () => {
    expect(
      planOneWayPaths([
        "bin/lib/a.ts",
        "main.tf",
        ".github/workflows/ci.yml",
        "db/migrations/1.sql",
      ]),
    ).toEqual(["main.tf", ".github/workflows/ci.yml"]);
  });
});
