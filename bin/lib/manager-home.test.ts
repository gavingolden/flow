import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  RESERVED_HOME_NAMES,
  repoManagerHome,
  windowHome,
} from "./manager-home";

describe("repoManagerHome", () => {
  it("should return <root>/<repo> for a valid name", () => {
    expect(repoManagerHome("flow", "/r")).toBe(path.join("/r", "flow"));
    expect(repoManagerHome("econ-data.v2_x", "/r")).toBe(
      path.join("/r", "econ-data.v2_x"),
    );
  });

  it("should throw for each reserved name", () => {
    expect(RESERVED_HOME_NAMES).toEqual(["rulings", "checkpoint"]);
    for (const name of RESERVED_HOME_NAMES) {
      expect(() => repoManagerHome(name, "/r")).toThrow(/reserved/);
    }
  });

  it("should throw for a leading dot, a space or a path separator", () => {
    for (const name of [".hidden", "a b", "a/b", "..", "", "-x"]) {
      expect(() => repoManagerHome(name, "/r")).toThrow(/valid manager home/);
    }
  });
});

describe("windowHome", () => {
  it("should return the per-repo home under the given root when FLOW_MANAGER_REPO is valid", () => {
    expect(windowHome({ FLOW_MANAGER_REPO: "flow" }, "/r")).toBe(
      path.join("/r", "flow"),
    );
  });

  it("should return null when FLOW_MANAGER_REPO is unset or empty", () => {
    expect(windowHome({}, "/r")).toBeNull();
    expect(windowHome({ FLOW_MANAGER_REPO: "" }, "/r")).toBeNull();
  });

  it("should return null for an invalid or reserved name", () => {
    for (const name of ["a/b", "..", "-x", "rulings", "checkpoint"]) {
      expect(windowHome({ FLOW_MANAGER_REPO: name }, "/r"), name).toBeNull();
    }
  });
});
