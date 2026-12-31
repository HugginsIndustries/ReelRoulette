import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as ts from "typescript";
import { describe, expect, it } from "vitest";
import { LOG_LEVELS } from "../logging/logSchema";

// The WebUI logs only typed entries, through the one log `state/appApi.ts` creates. A line of text sent with a level, a
// message taken apart to build an entry, or a second way to the server's client log would bring back entries nothing
// can filter and text nothing checks for the user's names.

const SOURCE_ROOT = fileURLToPath(new URL("..", import.meta.url));
const LEVELS: ReadonlySet<string> = new Set(LOG_LEVELS);
const LOG_CREATOR = "state/appApi.ts";
const LOG_MODULE = "logging/log.ts";
const MESSAGE_RULES = "logging/logRules.ts";
/** Adds the fields every playback entry has to one its own type has checked. */
const ENTRY_COMPLETER = "logging/playbackLog.ts";
const RETIRED_VALUES = new Set(["legacy", "unmigrated"]);
const TEXT_METHODS = new Set(["split", "match", "matchAll", "startsWith", "endsWith", "includes", "indexOf", "search", "slice", "substring", "replace", "replaceAll"]);
const PATTERN_METHODS = new Set(["test", "exec"]);

/** Each place the code logs other than with a typed entry, or takes a message apart, as "file:line: code". */
function untypedLogging(fileName: string, text: string): string[] {
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind);
  const found: string[] = [];

  /** Whether `node` is a log: `log`, or a `log` member, such as `api.log`, cast or not. */
  const isLog = (node: ts.Expression): boolean => {
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) return isLog(node.expression);
    return (ts.isIdentifier(node) && node.text === "log") || (ts.isPropertyAccessExpression(node) && node.name.text === "log");
  };
  const isCast = (node: ts.Expression): boolean =>
    ts.isAsExpression(node) || (ts.isParenthesizedExpression(node) && isCast(node.expression)) || (ts.isPropertyAccessExpression(node) && isCast(node.expression));
  /** Whether a call's method is one of a log's levels: `log.warn`, or `log[failed ? "warn" : "info"]`. */
  const isLogCall = (callee: ts.Expression): callee is ts.PropertyAccessExpression | ts.ElementAccessExpression =>
    (ts.isPropertyAccessExpression(callee) && LEVELS.has(callee.name.text) && isLog(callee.expression)) ||
    (ts.isElementAccessExpression(callee) && isLog(callee.expression));
  const readsMessage = (node: ts.Expression): boolean => {
    let reads = false;
    const look = (part: ts.Node): void => {
      reads ||= (ts.isIdentifier(part) && part.text === "msg") || (ts.isIdentifier(part) && part.text === "message");
      ts.forEachChild(part, look);
    };
    look(node);
    return reads;
  };

  const breaksRule = (node: ts.Node): boolean => {
    if (ts.isStringLiteralLike(node) && !ts.isImportDeclaration(node.parent)) {
      if (node.text.includes("/api/logs/client") && fileName !== LOG_CREATOR) return true;
      if (fileName.startsWith("logging/") && RETIRED_VALUES.has(node.text)) return true;
    }
    if (ts.isPropertyAssignment(node) && (node.name.getText() === "comp" || node.name.getText() === "op")) {
      return ts.isStringLiteralLike(node.initializer) && RETIRED_VALUES.has(node.initializer.text);
    }
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "console") return true;
    if (!ts.isCallExpression(node)) return false;
    const { expression: callee, arguments: args } = node;
    if (ts.isIdentifier(callee) && callee.text === "createLog" && fileName !== LOG_CREATOR) return true;
    // A line of text with its level, as in relay("warn", "library=read-failed").
    const [first, second] = args;
    if (first && second && ts.isStringLiteralLike(first) && LEVELS.has(first.text) && (ts.isStringLiteralLike(second) || ts.isTemplateExpression(second))) return true;
    if (isLogCall(callee) && (!first || !ts.isObjectLiteralExpression(first) || isCast(callee.expression))) return true;
    // A message taken apart, by a text method on it or a pattern run over it.
    if (fileName.startsWith("logging/") && fileName !== MESSAGE_RULES && ts.isPropertyAccessExpression(callee)) {
      const name = callee.name.text;
      if (TEXT_METHODS.has(name) && readsMessage(callee.expression)) return true;
      if (PATTERN_METHODS.has(name) && first && readsMessage(first)) return true;
    }
    return false;
  };

  const visit = (node: ts.Node): void => {
    // A log method taken off its log takes any entry once it's cast, as only the playback log needs.
    const castMethod = ts.isAsExpression(node) && isLogCall(node.expression) && fileName !== ENTRY_COMPLETER;
    if (castMethod || breaksRule(node)) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      found.push(`${fileName}:${line + 1}: ${node.getText().split("\n")[0]}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The WebUI's source files, leaving out its tests and the types generated from the contract. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return relative(SOURCE_ROOT, path) === "test" ? [] : sourceFiles(path);
    }
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".generated.ts") ? [path] : [];
  });
}

const linesOf = (fileName: string, lines: readonly string[]) => untypedLogging(fileName, lines.join("\n")).map((use) => Number(use.split(":")[1]));

describe("typed logging", () => {
  it.each([
    ["a line of text with its level", "library/a.ts", 'relay("warn", "library=read-failed");'],
    ["a built line of text with its level", "library/a.ts", "void send(\"info\", `status=${text}`);"],
    ["text in place of an entry", "library/a.ts", 'void api.log.info("Library refreshed.");'],
    ["an entry built elsewhere", "library/a.ts", "void log.warn(entry);"],
    ["a cast log", "library/a.ts", '(log as any).info({ msg: text });'],
    ["a cast log method", "library/a.ts", "const send = log.info as (entry: unknown) => void;"],
    ["a second log", "library/a.ts", "const log = createLog(post);"],
    ["the client log's route", "library/a.ts", 'fetch("/api/logs/client", init);'],
    ["the browser's console", "library/a.ts", "console.warn(error);"],
    ["the retired component", "library/a.ts", 'const entry = { comp: "legacy" };'],
    ["the retired operation", "library/a.ts", 'const entry = { op: "unmigrated" };'],
    ["a message taken apart", "logging/a.ts", 'const parts = message.split(" ");'],
    ["a message tested for its start", "logging/a.ts", 'if (entry.msg.startsWith("status=")) {}'],
    ["a pattern run over a message", "logging/a.ts", "const found = /^status=/.exec(message);"]
  ])("finds %s", (_name, fileName, line) => {
    expect(new Set(linesOf(fileName, ["", line]))).toEqual(new Set([2]));
  });

  it("leaves typed entries alone, at a level chosen as they're logged too", () => {
    expect(
      linesOf("library/a.ts", [
        'void log.info({ comp: "web.library", op: "Refresh", msg: "Library refreshed." });',
        'void api.log[failed ? "warn" : "info"]({ comp: "web.library", op: "Refresh", msg: "Library refreshed." });',
        "const opened = dialog.open;",
        'const first = message.split(" ")[0];'
      ])
    ).toEqual([]);
  });

  it("the WebUI logs only typed entries, through one log, and takes no message apart", () => {
    const files = sourceFiles(SOURCE_ROOT).map((path) => relative(SOURCE_ROOT, path).replaceAll("\\", "/"));
    expect(files).toEqual(expect.arrayContaining([LOG_CREATOR, LOG_MODULE, MESSAGE_RULES, ENTRY_COMPLETER]));
    expect(files.flatMap((file) => untypedLogging(file, readFileSync(join(SOURCE_ROOT, file), "utf8")))).toEqual([]);
  });
});
