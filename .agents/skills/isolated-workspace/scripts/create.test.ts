import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  assertSafeBranch,
  hasStagedGitIndexEntries,
  parseGitWorktrees,
  parseHgBookmarks,
  parseNulPairs,
  requiredBinaries,
  type Vcs,
} from "./lib.ts";

const SCRIPT = resolve(import.meta.dir, "create.ts");
const temporaryPaths: string[] = [];

interface ScriptOutput {
  skill: string;
  mode: "apply" | "plan";
  vcs?: Vcs;
  workspaceRoot: string;
  planId: string;
  result: {
    action?: string;
    branch: string;
    vcs: Vcs;
    workspacePath: string;
  };
}

function hasTool(name: string): boolean {
  return Boolean(Bun.which(name));
}

function hasSupportedJj(): boolean {
  if (!hasTool("jj")) return false;
  const result = spawnSync("jj", ["--version"], { encoding: "utf8", shell: false });
  const match = (result.stdout ?? "").match(/\b(\d+)\.(\d+)/);
  return (
    result.status === 0 &&
    Boolean(match) &&
    (Number(match?.[1]) > 0 || Number(match?.[2]) >= 38)
  );
}

const AVAILABLE = {
  git: hasTool("git"),
  jj: hasSupportedJj(),
  hg: hasTool("hg"),
};
const HAS_JJ_GIT = AVAILABLE.jj && AVAILABLE.git;

function run(
  executable: string,
  args: string[],
  cwd: string,
): SpawnSyncReturns<string> {
  return spawnSync(executable, args, { cwd, encoding: "utf8", shell: false });
}

function mustRun(executable: string, args: string[], cwd: string): SpawnSyncReturns<string> {
  const result = run(executable, args, cwd);
  if (result.status !== 0) {
    throw new Error(`${executable} ${args.join(" ")} failed:\n${result.stdout}${result.stderr}`);
  }
  return result;
}

function temporaryRepository(prefix: string): string {
  const repository = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  temporaryPaths.push(repository, `${repository}--workspaces`);
  return repository;
}

function gitRepository(): string {
  const repository = temporaryRepository("workspace-create-git-");
  mustRun("git", ["init", "-q", "-b", "main"], repository);
  mustRun("git", ["config", "user.name", "Workspace Test"], repository);
  mustRun("git", ["config", "user.email", "workspace@example.invalid"], repository);
  writeFileSync(join(repository, "README.md"), "test\n");
  mustRun("git", ["add", "README.md"], repository);
  mustRun("git", ["commit", "-qm", "initial"], repository);
  return repository;
}

function jjRepository(): string {
  const repository = temporaryRepository("workspace-create-jj-");
  mustRun("jj", ["git", "init", "."], repository);
  return repository;
}

function colocatedRepository(): string {
  const repository = gitRepository();
  mustRun("jj", ["git", "init", "--colocate", "."], repository);
  return repository;
}

function hgRepository(): string {
  const repository = temporaryRepository("workspace-create-hg-");
  mustRun("hg", ["init", "."], repository);
  writeFileSync(
    join(repository, ".hg", "hgrc"),
    "[ui]\nusername = Workspace Test <workspace@example.invalid>\n[extensions]\nshare =\n",
  );
  writeFileSync(join(repository, "README.md"), "test\n");
  mustRun("hg", ["add", "README.md"], repository);
  mustRun("hg", ["commit", "-m", "initial"], repository);
  return repository;
}

function invoke(repository: string, args: string[]): SpawnSyncReturns<string> {
  return run("bun", [SCRIPT, ...args], repository);
}

function output(result: SpawnSyncReturns<string>): ScriptOutput {
  if (result.status !== 0) {
    throw new Error(`Expected exit 0, got ${String(result.status)}:\n${result.stdout}${result.stderr}`);
  }
  return JSON.parse(result.stdout) as ScriptOutput;
}

function approvedApply(args: string[], plan: ScriptOutput): string[] {
  return [...args, "--apply", "--confirm", "--plan-id", plan.planId];
}

afterEach(() => {
  for (const path of temporaryPaths.splice(0).reverse()) {
    rmSync(path, { recursive: true, force: true });
  }
});

describe("isolated-workspace create script", () => {
  test("all required VCS binaries from REQUIRE_VCS are installed", () => {
    const required = (process.env.REQUIRE_VCS ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    for (const vcs of required) {
      if (vcs === "git") expect(AVAILABLE.git).toBe(true);
      else if (vcs === "jj") expect(AVAILABLE.jj).toBe(true);
      else if (vcs === "jj+git") expect(HAS_JJ_GIT).toBe(true);
      else if (vcs === "hg") expect(AVAILABLE.hg).toBe(true);
      else throw new Error(`Unknown REQUIRE_VCS entry: ${vcs}`);
    }
  });

  test("validates CLI options, lane syntax, and helper parsers without VCS binaries", () => {
    const scratch = temporaryRepository("workspace-create-unit-");

    const help = invoke(scratch, ["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("git|jj|jj+git|hg");

    const missingVcs = invoke(scratch, ["--branch", "change/issue-42"]);
    expect(missingVcs.status).toBe(2);
    expect(missingVcs.stderr).toContain("--vcs");

    const unknownVcs = invoke(scratch, ["--vcs", "svn", "--branch", "change/issue-42"]);
    expect(unknownVcs.status).toBe(2);
    expect(unknownVcs.stderr).toContain("git, jj, jj+git, hg");

    for (const vcs of ["git", "jj", "jj+git", "hg"] as const) {
      const unconfirmed = invoke(scratch, [
        "--vcs",
        vcs,
        "--branch",
        "change/issue-42",
        "--apply",
      ]);
      expect(unconfirmed.status).toBe(2);
      expect(unconfirmed.stderr).toContain("--confirm");

      const missingPlan = invoke(scratch, [
        "--vcs",
        vcs,
        "--branch",
        "change/issue-42",
        "--apply",
        "--confirm",
      ]);
      expect(missingPlan.status).toBe(2);
      expect(missingPlan.stderr).toContain("--plan-id");
    }

    const traversal = invoke(scratch, ["--vcs", "hg", "--branch", "change/../escape"]);
    expect(traversal.status).toBe(2);

    const missingBase = invoke(scratch, [
      "--vcs",
      "hg",
      "--branch",
      "change/canonical--lane-worker-a",
    ]);
    expect(missingBase.status).toBe(2);
    expect(missingBase.stderr).toContain("requires --base");

    const wrongBase = invoke(scratch, [
      "--vcs",
      "hg",
      "--branch",
      "change/canonical--lane-worker-a",
      "--base",
      "default",
    ]);
    expect(wrongBase.status).toBe(2);
    expect(wrongBase.stderr).toContain("equal its canonical ref");

    const nestedLane = invoke(scratch, [
      "--vcs",
      "jj+git",
      "--branch",
      "change/canonical--lane-worker-a--lane-child",
      "--base",
      "change/canonical--lane-worker-a",
    ]);
    expect(nestedLane.status).toBe(2);
    expect(nestedLane.stderr).toContain("exactly once");

    const pathKey = invoke(scratch, [
      "--vcs",
      "git",
      "--branch",
      "change/canonical--lane-team/worker-a",
      "--base",
      "change/canonical",
    ]);
    expect(pathKey.status).toBe(2);
    expect(pathKey.stderr).toContain("one safe path component");

    const reservedHg = invoke(scratch, ["--vcs", "hg", "--branch", "tip"]);
    expect(reservedHg.status).toBe(2);
    expect(reservedHg.stderr).toContain("Reserved Mercurial");

    expect(requiredBinaries("git")).toEqual(["git"]);
    expect(requiredBinaries("jj")).toEqual(["jj"]);
    expect(requiredBinaries("jj+git")).toEqual(["jj", "git"]);
    expect(requiredBinaries("hg")).toEqual(["hg"]);
    expect(assertSafeBranch("change/issue-42")).toBe("issue-42");
    expect(parseGitWorktrees("worktree /repo\0HEAD abc\0branch refs/heads/main\0\0")).toEqual([
      { worktree: "/repo", HEAD: "abc", branch: "refs/heads/main" },
    ]);
    expect(parseNulPairs("default\0abc\0ws1\0def\0")).toEqual([
      { name: "default", target: "abc" },
      { name: "ws1", target: "def" },
    ]);
    expect(parseHgBookmarks("feat/one\0aaa111\0True\0feat/two\0bbb222\0False\0")).toEqual([
      { name: "feat/one", node: "aaa111", active: true },
      { name: "feat/two", node: "bbb222", active: false },
    ]);
    expect(hasStagedGitIndexEntries(" A unstaged.txt\0?? untracked.txt\0")).toBe(false);
    expect(hasStagedGitIndexEntries("A  staged.txt\0")).toBe(true);
    expect(hasStagedGitIndexEntries("R  new.txt\0old.txt\0")).toBe(true);
  });

  describe.skipIf(!AVAILABLE.git)("git", () => {
    test("rejects mismatched plan ID without mutating", () => {
      const repository = gitRepository();
      const args = ["--vcs", "git", "--branch", "change/issue-42"];
      const plan = output(invoke(repository, args));

      const wrongPlan = invoke(repository, [
        ...args,
        "--apply",
        "--confirm",
        "--plan-id",
        "0".repeat(64),
      ]);
      expect(wrongPlan.status).toBe(3);
      expect(wrongPlan.stderr).toContain("does not match");
      expect(existsSync(plan.result.workspacePath)).toBe(false);
    });

    test("plans, creates, and reuses a Git worktree", () => {
      const repository = gitRepository();
      const workspace = `${repository}--workspaces/issue-42`;
      const args = ["--vcs", "git", "--branch", "change/issue-42"];

      const plan = output(invoke(repository, args));
      expect(plan.mode).toBe("plan");
      expect(plan.result.action).toBe("create");
      expect(plan.result.workspacePath).toBe(workspace);
      expect(existsSync(workspace)).toBe(false);

      const applied = output(invoke(repository, approvedApply(args, plan)));
      expect(applied.mode).toBe("apply");
      expect(existsSync(workspace)).toBe(true);

      const reused = output(invoke(repository, args));
      expect(reused.result.action).toBe("reuse");
      expect(mustRun("git", ["branch", "--show-current"], workspace).stdout.trim())
        .toBe("change/issue-42");
    });

    test("creates a temporary sibling lane from an explicit canonical Git base", () => {
      const repository = gitRepository();
      const canonicalArgs = ["--vcs", "git", "--branch", "change/-canonical", "--base", "main"];
      const canonicalPlan = output(invoke(repository, canonicalArgs));
      output(invoke(repository, approvedApply(canonicalArgs, canonicalPlan)));
      writeFileSync(join(canonicalPlan.result.workspacePath, "canonical.txt"), "canonical\n");
      mustRun("git", ["add", "canonical.txt"], canonicalPlan.result.workspacePath);
      mustRun("git", ["commit", "-qm", "canonical change"], canonicalPlan.result.workspacePath);
      mustRun("git", ["tag", "change/-canonical", "main"], repository);

      const laneArgs = [
        "--vcs",
        "git",
        "--branch",
        "change/-canonical--lane-worker-a",
        "--base",
        "change/-canonical",
      ];
      const lanePlan = output(invoke(canonicalPlan.result.workspacePath, laneArgs));
      output(invoke(canonicalPlan.result.workspacePath, approvedApply(laneArgs, lanePlan)));

      expect(lanePlan.result.workspacePath).toBe(
        `${repository}--workspaces/-canonical--lane-worker-a`,
      );
      expect(mustRun("git", ["rev-parse", "HEAD"], lanePlan.result.workspacePath).stdout.trim())
        .toBe(
          mustRun("git", ["rev-parse", "HEAD"], canonicalPlan.result.workspacePath).stdout.trim(),
        );
    });

    test("rejects apply when repository state differs from the approved plan", () => {
      const repository = gitRepository();
      const args = ["--vcs", "git", "--branch", "change/state-change"];
      const plan = output(invoke(repository, args));
      writeFileSync(join(repository, "after-plan.txt"), "changed\n");
      mustRun("git", ["add", "after-plan.txt"], repository);
      mustRun("git", ["commit", "-qm", "advance base"], repository);

      const result = invoke(repository, approvedApply(args, plan));
      expect(result.status).toBe(3);
      expect(result.stderr).toContain("does not match");
      expect(existsSync(plan.result.workspacePath)).toBe(false);
    });

    test("attaches an existing Git branch that is not checked out elsewhere", () => {
      const repository = gitRepository();
      mustRun("git", ["branch", "change/existing", "main"], repository);
      const args = ["--vcs", "git", "--branch", "change/existing"];

      const plan = output(invoke(repository, args));
      expect(plan.result.action).toBe("attach");
      output(invoke(repository, approvedApply(args, plan)));
      expect(mustRun("git", ["branch", "--show-current"], plan.result.workspacePath).stdout.trim())
        .toBe("change/existing");
    });

    test("rejects path collisions and renders complete Git text plans", () => {
      const repository = gitRepository();
      const root = `${repository}--workspaces`;
      mkdirSync(join(root, "issue-42"), { recursive: true });

      const collision = invoke(repository, [
        "--vcs",
        "git",
        "--branch",
        "change/issue-42",
      ]);
      expect(collision.status).toBe(3);
      expect(collision.stderr).toContain("exists");

      const result = invoke(repository, [
        "--vcs",
        "git",
        "--branch",
        "change/text-plan",
        "--format",
        "text",
      ]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("Plan ID:");
      expect(result.stdout).toContain("Action: create");
      expect(result.stdout).toContain("Branch/bookmark: change/text-plan");
      expect(result.stdout).toContain("Workspace:");
      expect(result.stdout).toContain("- command: git worktree add");
      expect(result.stdout).toContain(`(cwd: ${repository})`);
    });
  });

  describe.skipIf(!AVAILABLE.jj)("jj", () => {
    test("plans, creates, reuses, and repairs a Jujutsu workspace and bookmark", () => {
      const repository = jjRepository();
      const workspace = `${repository}--workspaces/issue-42`;
      const args = ["--vcs", "jj", "--branch", "change/issue-42"];

      const textPlan = invoke(repository, [...args, "--format", "text"]);
      expect(textPlan.status).toBe(0);
      expect(textPlan.stdout).toContain("- command: jj describe -m change/issue-42");
      expect(textPlan.stdout).toContain(`(cwd: ${workspace})`);

      const plan = output(invoke(repository, args));
      expect(plan.result.vcs).toBe("jj");
      expect(plan.result.action).toBe("create");
      expect(existsSync(workspace)).toBe(false);

      output(invoke(repository, approvedApply(args, plan)));
      expect(existsSync(workspace)).toBe(true);

      const reused = output(invoke(repository, args));
      expect(reused.result.action).toBe("reuse");
      expect(mustRun("jj", ["bookmark", "list", "change/issue-42"], repository).stdout)
        .toContain("change/issue-42");

      mustRun("jj", ["bookmark", "forget", "change/issue-42"], repository);
      const repair = output(invoke(repository, args));
      expect(repair.result.action).toBe("repair-bookmark");
      output(invoke(repository, approvedApply(args, repair)));
      expect(mustRun("jj", ["bookmark", "list", "change/issue-42"], repository).stdout)
        .toContain("change/issue-42");
    });

    test("does not repurpose an unrelated Jujutsu workspace with the same leaf name", () => {
      const repository = jjRepository();
      const root = `${repository}--workspaces`;
      const workspace = join(root, "collision");
      mkdirSync(root);
      mustRun("jj", [
        "workspace",
        "add",
        "--name",
        "collision",
        "-r",
        "trunk()",
        workspace,
      ], repository);

      const result = invoke(repository, [
        "--vcs",
        "jj",
        "--branch",
        "change/collision",
      ]);
      expect(result.status).toBe(3);
      expect(result.stderr).toContain("no matching bookmark or description");
    });

    test("does not treat a secondary Jujutsu workspace as the default root", () => {
      const repository = jjRepository();
      const root = `${repository}--workspaces`;
      const secondary = join(root, "secondary");
      mkdirSync(root);
      mustRun("jj", [
        "workspace",
        "add",
        "--name",
        "secondary",
        "-r",
        "trunk()",
        secondary,
      ], repository);
      mustRun("jj", ["workspace", "forget", "default"], secondary);

      const result = invoke(secondary, [
        "--vcs",
        "jj",
        "--branch",
        "change/unsafe-root",
      ]);
      expect(result.status).toBe(4);
      expect(result.stderr).toContain("default workspace root");
    });
  });

  describe.skipIf(!HAS_JJ_GIT)("jj+git", () => {
    test("honors explicit VCS selection in a colocated repository and exports bookmarks to Git", () => {
      const repository = colocatedRepository();

      const gitPlan = output(invoke(repository, [
        "--vcs",
        "git",
        "--branch",
        "change/git-choice",
      ]));
      const jjPlan = output(invoke(repository, [
        "--vcs",
        "jj",
        "--branch",
        "change/jj-choice",
      ]));
      const colocatedArgs = ["--vcs", "jj+git", "--branch", "change/colocated-choice"];
      const colocatedPlan = output(invoke(repository, colocatedArgs));

      expect(gitPlan.result.vcs).toBe("git");
      expect(jjPlan.result.vcs).toBe("jj");
      expect(colocatedPlan.result.vcs).toBe("jj+git");

      const applied = output(invoke(repository, approvedApply(colocatedArgs, colocatedPlan)));
      expect(applied.result.vcs).toBe("jj+git");
      expect(existsSync(colocatedPlan.result.workspacePath)).toBe(true);
      expect(
        run(
          "git",
          ["show-ref", "--verify", "--quiet", "refs/heads/change/colocated-choice"],
          repository,
        ).status,
      ).toBe(0);

      const reused = output(invoke(repository, colocatedArgs));
      expect(reused.result.vcs).toBe("jj+git");
      expect(reused.result.action).toBe("reuse");
    });

    test("rejects non-colocated Jujutsu repositories for --vcs jj+git", () => {
      const repository = temporaryRepository("workspace-create-jj-nocolocate-");
      mustRun("jj", ["git", "init", "--no-colocate", "."], repository);
      const result = invoke(repository, ["--vcs", "jj+git", "--branch", "change/not-colocated"]);
      expect(result.status).toBe(3);
      expect(result.stderr).toContain("not colocated");
    });

    test("rejects colocated repositories with active Git operations or staged index entries", () => {
      const repository = colocatedRepository();
      const head = mustRun("git", ["rev-parse", "HEAD"], repository).stdout.trim();
      writeFileSync(join(repository, ".git", "MERGE_HEAD"), `${head}\n`);

      const activeMerge = invoke(repository, ["--vcs", "jj+git", "--branch", "change/blocked"]);
      expect(activeMerge.status).toBe(3);
      expect(activeMerge.stderr).toContain("active operation");

      rmSync(join(repository, ".git", "MERGE_HEAD"));
      writeFileSync(join(repository, "staged.txt"), "staged\n");
      mustRun("git", ["add", "staged.txt"], repository);

      const staged = invoke(repository, ["--vcs", "jj+git", "--branch", "change/staged"]);
      expect(staged.status).toBe(3);
      expect(staged.stderr).toContain("staged or unmerged");

      mustRun("git", ["rm", "-qf", "staged.txt"], repository);
      const invalidGitRef = invoke(repository, ["--vcs", "jj+git", "--branch", "change/bad.lock"]);
      expect(invalidGitRef.status).toBe(2);
      expect(invalidGitRef.stderr).toContain("Invalid Git branch name");
    });
  });

  describe.skipIf(!AVAILABLE.hg)("hg", () => {
    test("plans, creates, and reuses a Mercurial shared workspace", () => {
      const repository = hgRepository();
      const workspace = `${repository}--workspaces/issue-42`;
      const args = ["--vcs", "hg", "--branch", "change/issue-42"];

      const plan = output(invoke(repository, args));
      expect(plan.result.vcs).toBe("hg");
      expect(plan.result.action).toBe("create");
      expect(plan.result.workspacePath).toBe(workspace);
      expect(existsSync(workspace)).toBe(false);

      const applied = output(invoke(repository, approvedApply(args, plan)));
      expect(applied.mode).toBe("apply");
      expect(existsSync(workspace)).toBe(true);
      expect(existsSync(join(workspace, ".hg", "sharedpath"))).toBe(true);

      const reused = output(invoke(repository, args));
      expect(reused.result.action).toBe("reuse");
      expect(mustRun("hg", ["bookmarks"], workspace).stdout).toContain("* change/issue-42");
    });

    test("attaches an existing Mercurial bookmark and rejects one active elsewhere", () => {
      const repository = hgRepository();
      mustRun("hg", ["bookmarks", "-r", ".", "change/existing"], repository);
      const args = ["--vcs", "hg", "--branch", "change/existing"];

      const plan = output(invoke(repository, args));
      expect(plan.result.action).toBe("attach");
      output(invoke(repository, approvedApply(args, plan)));
      expect(mustRun("hg", ["bookmarks"], plan.result.workspacePath).stdout)
        .toContain("* change/existing");

      mustRun("hg", ["bookmarks", "change/in-primary"], repository);
      const activePrimary = invoke(repository, ["--vcs", "hg", "--branch", "change/in-primary"]);
      expect(activePrimary.status).toBe(3);
      expect(activePrimary.stderr).toContain("already active");
    });

    test("creates a Mercurial temporary lane from an explicit canonical bookmark", () => {
      const repository = hgRepository();
      const canonicalArgs = ["--vcs", "hg", "--branch", "change/canonical"];
      const canonicalPlan = output(invoke(repository, canonicalArgs));
      output(invoke(repository, approvedApply(canonicalArgs, canonicalPlan)));
      writeFileSync(join(canonicalPlan.result.workspacePath, "canonical.txt"), "canonical\n");
      mustRun("hg", ["add", "canonical.txt"], canonicalPlan.result.workspacePath);
      mustRun("hg", ["commit", "-m", "canonical change"], canonicalPlan.result.workspacePath);

      const laneArgs = [
        "--vcs",
        "hg",
        "--branch",
        "change/canonical--lane-worker-a",
        "--base",
        "change/canonical",
      ];
      const lanePlan = output(invoke(canonicalPlan.result.workspacePath, laneArgs));
      output(invoke(canonicalPlan.result.workspacePath, approvedApply(laneArgs, lanePlan)));

      expect(lanePlan.result.workspacePath).toBe(
        `${repository}--workspaces/canonical--lane-worker-a`,
      );
      expect(mustRun("hg", ["log", "-r", ".", "-T", "{node}"], lanePlan.result.workspacePath).stdout)
        .toBe(
          mustRun("hg", ["log", "-r", ".", "-T", "{node}"], canonicalPlan.result.workspacePath)
            .stdout,
        );
    });

    test("rejects Mercurial path collisions and state changes after planning", () => {
      const repository = hgRepository();
      mkdirSync(join(`${repository}--workspaces`, "collision"), { recursive: true });
      const collision = invoke(repository, ["--vcs", "hg", "--branch", "change/collision"]);
      expect(collision.status).toBe(3);

      const args = ["--vcs", "hg", "--branch", "change/drift"];
      const plan = output(invoke(repository, args));
      writeFileSync(join(repository, "after-plan.txt"), "drift\n");
      mustRun("hg", ["add", "after-plan.txt"], repository);
      mustRun("hg", ["commit", "-m", "advance default"], repository);

      const drifted = invoke(repository, approvedApply(args, plan));
      expect(drifted.status).toBe(3);
      expect(drifted.stderr).toContain("does not match");
    });
  });
});
