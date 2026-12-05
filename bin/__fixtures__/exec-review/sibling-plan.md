# PRD

# Add a --quiet flag to the example CLI

**Goal:** Let a script that runs the example tool silence its progress lines.

## Scope Boundary

**In scope**

- A `--quiet` flag that suppresses every progress line.

**Out of scope**

- Log files, colour, or any other output mode.

## Recommendation

**Proceed** — a one-flag change that shares the entry point with the verbose flag.

# Task breakdown

### Task 1: Read the flag

- **Skill:** `flow-new-feature`
- **Description:** Read `--quiet` from argv in the entry point.
- **Inputs:** none.
- **Outputs:** the parsed flag.
- **Contract:**
  - **Files:** edit `src/example.ts`.
  - **Interfaces:** none.
  - **Call-site edits:** none.
- **Acceptance criteria:** `npx vitest run src/example.test.ts`

### Task 2: Document the flag

- **Skill:** `flow-new-feature`
- **Description:** Add the flag to the usage text.
- **Inputs:** Task 1.
- **Outputs:** the usage line.
- **Contract:**
  - **Files:** edit `src/usage.ts`.
  - **Interfaces:** none.
  - **Call-site edits:** none.
- **Acceptance criteria:** `npx vitest run src/usage.test.ts`
