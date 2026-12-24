import { execFile } from "node:child_process";
import { watch, writeFileSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import type { DebugLogList } from "../src/debug-logs/debug-log-status.js";
import { addDebugLog, listDebugLogs, removeDebugLogs } from "../src/debug-logs/debug-logs.js";
import { debugLogId, markerComment } from "../src/debug-logs/marker.js";
import { editText } from "../src/debug-logs/text-file.js";
import { parseTag } from "../src/tag.js";
import { tempFolder } from "./helpers/fake-tools.js";
import { project } from "./helpers/project.js";

const tag = parseTag("TASK-123");
const SWIFT_VIEW = 'struct CartView: View {\n    var body: some View {\n        Text("Cart")\n    }\n}\n';

const inCode = ({ statuses }: DebugLogList) => statuses.filter(({ state }) => state.kind !== "gone");
const run = promisify(execFile);
/** A debug log line exactly as Replay writes it for this statement. */
const writtenDebugLog = (statement: string) =>
  `${statement} ${markerComment(debugLogId(statement, new Set()))}`;
const read = (folder: string, name: string) => readFile(path.join(folder, name), "utf8");
const lineOf = async (folder: string, name: string, line: number) =>
  (await read(folder, name)).split(/\r?\n/)[line - 1];

describe("adding a debug log", () => {
  it.each([
    ["Cart.swift", '    let _ = print("[TASK-123] total: \\(cart.total)")'],
    ["Cart.kt", `    println("[TASK-123] total: \${cart.total}")`],
    ["Cart.java", '    System.out.println("[TASK-123] total: " + (cart.total));'],
    ["Cart.tsx", '    console.log("[TASK-123] total:", cart.total);'],
  ])(
    "writes %s's own log statement above the line, with its indentation and marker",
    async (name, expected) => {
      const folder = await project({ [name]: "fun pay() {\n    charge()\n}\n" });
      const { debugLog } = await addDebugLog(folder, {
        tag,
        file: name,
        line: 2,
        message: "total",
        expression: "cart.total",
      });
      expect(await read(folder, name)).toBe(
        `fun pay() {\n${expected} // replay-log:${debugLog.id}\n    charge()\n}\n`,
      );
      await rm(path.join(folder, ".replay"), { recursive: true });
      expect((await removeDebugLogs(folder)).statuses.map(({ state }) => state)).toEqual([
        { kind: "placed", line: 2 },
      ]);
      expect(await read(folder, name)).toBe("fun pay() {\n    charge()\n}\n");
    },
  );

  it("takes tabs from a tab-indented line, and logs the file and line when there is no message", async () => {
    const folder = await project({ "App.swift": "func pay() {\n\t\tcharge()\n}\n" });
    await addDebugLog(folder, { tag, file: "App.swift", line: 2 });
    expect(await lineOf(folder, "App.swift", 2)).toMatch(
      /^\t\tlet _ = print\("\[TASK-123\] App.swift:2"\) \/\//,
    );
  });

  it("escapes the message so it can't end the string or interpolate", async () => {
    const folder = await project({ "App.kt": "fun pay() {\n}\n", "App.swift": "func pay() {\n}\n" });
    await addDebugLog(folder, { tag, file: "App.kt", line: 2, message: 'a "b" \\ $c' });
    await addDebugLog(folder, { tag, file: "App.swift", line: 2, message: "\\(secret)" });
    expect(await lineOf(folder, "App.kt", 2)).toContain('println("[TASK-123] a \\"b\\" \\\\ \\$c")');
    expect(await lineOf(folder, "App.swift", 2)).toContain('print("[TASK-123] \\\\(secret)")');
  });

  it("lists the debug log in .replay/debug-logs.json with its id, tag, file and line hash", async () => {
    const folder = await project({ "Sources/Cart.swift": SWIFT_VIEW });
    const { debugLog } = await addDebugLog(folder, { tag, file: "Sources/Cart.swift", line: 3 });
    expect(debugLog.id).toMatch(/^[0-9a-f]{16}$/);
    expect(JSON.parse(await read(folder, ".replay/debug-logs.json"))).toEqual({
      debugLogs: [{ id: debugLog.id, tag: "TASK-123", file: "Sources/Cart.swift", hash: expect.any(String) }],
    });
    expect((await listDebugLogs(folder)).statuses).toEqual([
      { debugLog, state: { kind: "placed", line: 3 } },
    ]);
  });

  it("keeps CRLF line endings and a byte order mark", async () => {
    const original = "﻿func pay() {\r\n    charge()\r\n}";
    const folder = await project({ "App.swift": original });
    await addDebugLog(folder, { tag, file: "App.swift", line: 2 });
    const text = await read(folder, "App.swift");
    expect(text.startsWith("﻿func pay() {\r\n    let _ = print(")).toBe(true);
    expect(text.split("\r\n")).toHaveLength(4);
    await removeDebugLogs(folder);
    expect(await read(folder, "App.swift")).toBe(original);
  });

  it("keeps the byte order mark first when the debug log goes on line 1", async () => {
    const original = "\uFEFFimport SwiftUI\n";
    const folder = await project({ "App.swift": original });
    await addDebugLog(folder, { tag, file: "App.swift", line: 1 });
    expect(
      (await read(folder, "App.swift")).startsWith('\uFEFFlet _ = print("[TASK-123] App.swift:1")'),
    ).toBe(true);
    await removeDebugLogs(folder);
    expect(await read(folder, "App.swift")).toBe(original);
  });

  it("logs only the line when the file's name can't go in a message", async () => {
    const folder = await project({ "bad\nname.swift": "func pay() {\n}\n" });
    await addDebugLog(folder, { tag, file: "bad\nname.swift", line: 2 });
    expect(await read(folder, "bad\nname.swift")).toMatch(
      /^func pay\(\) \{\nlet _ = print\("\[TASK-123\] line 2"\) \/\/ [^\n]+\n\}\n$/,
    );
  });

  it("gives each of several debug logs added at once its own entry, however the folder is written", async () => {
    const folder = await project({ "App.swift": SWIFT_VIEW });
    await Promise.all(
      [1, 2, 3, 4, 5].map((line) =>
        addDebugLog(line % 2 === 0 ? `${folder}/.` : folder, { tag, file: "App.swift", line }),
      ),
    );
    expect(inCode(await listDebugLogs(folder))).toHaveLength(5);
  });

  it.each([
    ["a block comment", "/* notes\n   more notes\n*/\nfunc pay() {}\n", 2, "comment"],
    ["a nested Swift block comment", "/* a /* b */\n still */\nfunc pay() {}\n", 2, "comment"],
    ["a multi-line string", 'let text = """\n  hello\n  """\n', 2, "string"],
    ["a raw multi-line string holding quotes", 'let text = #"""\n"""\nstill text\n"""#\n', 3, "string"],
    ["a raw multi-line string", 'let text = #"""\nhello\nstill text\n"""#\n', 3, "string"],
  ])("refuses a line inside %s", async (_, text, line, kind) => {
    const folder = await project({ "App.swift": text });
    await expect(addDebugLog(folder, { tag, file: "App.swift", line })).rejects.toThrow(
      `Line ${line} of App.swift is inside a ${kind}; pick line`,
    );
    expect(await read(folder, "App.swift")).toBe(text);
  });

  it("refuses a line inside a JavaScript template literal, but not after quotes and comments that hold openers", async () => {
    const folder = await project({
      "a.ts": "const a = `one\ntwo`;\n",
      "b.ts": 'const a = "/* `";\n// /* `\nconst b = 1;\n',
    });
    await expect(addDebugLog(folder, { tag, file: "a.ts", line: 2 })).rejects.toThrow("inside a string");
    await expect(addDebugLog(folder, { tag, file: "b.ts", line: 3 })).resolves.toBeDefined();
  });

  it.each([
    ['"""', false],
    ["'''", false],
    ['"""', true],
    ["'''", true],
  ])("refuses a line inside a Dart %s multiline string (raw: %s)", async (quote, raw) => {
    const opener = raw ? `r${quote}` : quote;
    const ending = raw ? "\\" : "";
    const text = `void pay() {\n  final text = ${opener}\ninside the literal\n${ending}${quote};\n  print(text);\n}\n`;
    const folder = await project({ "cart.dart": text });
    await expect(addDebugLog(folder, { tag, file: "cart.dart", line: 3 })).rejects.toThrow(
      "Line 3 of cart.dart is inside a string",
    );
    expect(await read(folder, "cart.dart")).toBe(text);
    await expect(addDebugLog(folder, { tag, file: "cart.dart", line: 5 })).resolves.toBeDefined();
  });

  it("refuses a Dart line still inside the outer block comment after the inner one closes", async () => {
    const text = "void pay() {\n  /* outer /* inner */\n    outer content\n  */\n  charge();\n}\n";
    const folder = await project({ "cart.dart": text });
    await expect(addDebugLog(folder, { tag, file: "cart.dart", line: 3 })).rejects.toThrow(
      "Line 3 of cart.dart is inside a comment",
    );
    expect(await read(folder, "cart.dart")).toBe(text);
    await expect(addDebugLog(folder, { tag, file: "cart.dart", line: 5 })).resolves.toBeDefined();
  });

  it.each([
    ["a SwiftUI modifier", "Text(title)\n    .padding()\n", 2, 1],
    ["an else", "if ready {\n    go()\n}\nelse {\n    wait()\n}\n", 4, 5],
    ["a call's arguments", "let view = Card(\n    title: title,\n    detail: detail\n)\n", 3, 1],
    ["an assignment", "let total =\n    price * count\n", 2, 1],
    ["an operator", "let total = price +\n    tax\n", 2, 1],
  ])(
    "refuses a line that would split %s, and names the nearest that won't",
    async (_, text, line, nearest) => {
      const folder = await project({ "App.swift": text });
      await expect(addDebugLog(folder, { tag, file: "App.swift", line })).rejects.toThrow(
        `Line ${line} of App.swift would split the expression around it; pick line ${nearest}, the nearest.`,
      );
    },
  );

  it.each([
    ["if", "if (ready)\n  charge();\n", 2],
    ["else", "if (ready) {\n  charge();\n} else\n  wait();\n", 4],
    ["for", "for (const item of items)\n  show(item);\n", 2],
    ["while", "while (busy)\n  wait();\n", 2],
  ])("refuses the body of an unbraced %s", async (_, text, line) => {
    const folder = await project({ "loop.ts": text });
    await expect(addDebugLog(folder, { tag, file: "loop.ts", line })).rejects.toThrow(
      `Line ${line} of loop.ts is the body of the control statement above; pick line`,
    );
  });

  it("refuses between a Swift guard and its braces", async () => {
    const folder = await project({ "App.swift": "guard let cart else\n{\n    return\n}\n" });
    await expect(addDebugLog(folder, { tag, file: "App.swift", line: 2 })).rejects.toThrow(
      "Line 2 of App.swift is the body of the control statement above; pick line 3, the nearest.",
    );
  });

  it("refuses JSX children, but not the lines after a lambda's arrow or an increment", async () => {
    const folder = await project({
      "Cart.tsx": "return (\n  <View>\n    <Text>{total}</Text>\n  </View>\n);\n",
      "Cart.kt": "items.forEach { item ->\n    show(item)\n}\n",
      "Cart.java": "count++\nshow(count);\n",
    });
    await expect(addDebugLog(folder, { tag, file: "Cart.tsx", line: 3 })).rejects.toThrow(
      "would split the expression",
    );
    await expect(addDebugLog(folder, { tag, file: "Cart.kt", line: 2 })).resolves.toBeDefined();
    await expect(addDebugLog(folder, { tag, file: "Cart.java", line: 2 })).resolves.toBeDefined();
  });

  it("says where the debug log's line stays when it can't be listed", async () => {
    const folder = await project({ "App.swift": SWIFT_VIEW, "ledger.json": '{ "debugLogs": [] }' });
    await mkdir(path.join(folder, ".replay"));
    await symlink(path.join(folder, "ledger.json"), path.join(folder, ".replay/debug-logs.json"));
    await expect(addDebugLog(folder, { tag, file: "App.swift", line: 3 })).rejects.toThrow(
      /^\.replay\/debug-logs\.json isn't a plain file\. The debug log's line stays in App\.swift:3: let _ = print/,
    );
  });

  it("refuses a line the file doesn't have", async () => {
    const folder = await project({ "App.swift": SWIFT_VIEW });
    await expect(addDebugLog(folder, { tag, file: "App.swift", line: 6 })).rejects.toThrow(
      "App.swift has no line 6.",
    );
  });
});

describe("where debug logs may go", () => {
  it("refuses files outside the project, through a symlink, in .git, dependencies or build output", async () => {
    const outside = await project({ "Secret.swift": SWIFT_VIEW });
    const folder = await project({
      ".git/hooks/Hook.swift": SWIFT_VIEW,
      "node_modules/lib/index.js": "run();\n",
      "Pods/Lib/Lib.swift": SWIFT_VIEW,
      "build/Out.swift": SWIFT_VIEW,
    });
    await symlink(path.join(outside, "Secret.swift"), path.join(folder, "Linked.swift"));
    const attempts: [string, string][] = [
      [path.join("..", path.basename(outside), "Secret.swift"), "is outside the project."],
      [path.join(outside, "Secret.swift"), "is outside the project."],
      ["Linked.swift", "is outside the project."],
      [".git/hooks/Hook.swift", "is in .git, which Replay doesn't edit."],
      ["node_modules/lib/index.js", "is in node_modules"],
      ["Pods/Lib/Lib.swift", "is in Pods"],
      ["build/Out.swift", "is in build"],
      ["Missing.swift", "There is no file Missing.swift in the project."],
    ];
    for (const [file, message] of attempts)
      await expect(addDebugLog(folder, { tag, file, line: 1 })).rejects.toThrow(message);
    expect(await read(outside, "Secret.swift")).toBe(SWIFT_VIEW);
  });

  it("refuses to keep its list in a .replay folder linked out of the project", async () => {
    const outside = await tempFolder();
    const folder = await project({ "App.swift": SWIFT_VIEW });
    await symlink(outside, path.join(folder, ".replay"));
    await expect(addDebugLog(folder, { tag, file: "App.swift", line: 2 })).rejects.toThrow(
      ".replay is a link out of the project.",
    );
    await expect(readFile(path.join(outside, "debug-logs.json"))).rejects.toThrow();
    expect(await read(folder, "App.swift")).toBe(SWIFT_VIEW);
  });

  it("follows a symlink that stays inside the project, and lists the real file", async () => {
    const folder = await project({ "Sources/App.swift": SWIFT_VIEW });
    await symlink(path.join(folder, "Sources"), path.join(folder, "Linked"));
    const { debugLog } = await addDebugLog(folder, { tag, file: "Linked/App.swift", line: 2 });
    expect(debugLog.file).toBe("Sources/App.swift");
  });

  it("refuses binary files and languages it can't write", async () => {
    const folder = await project({
      "Icon.swift": Buffer.from([0x89, 0x50, 0x00, 0x0a]),
      "Nul.swift": "let a = 1\u0000\n",
      "notes.md": "# Notes\n",
    });
    await expect(addDebugLog(folder, { tag, file: "Icon.swift", line: 1 })).rejects.toThrow(
      "Icon.swift isn't a text file.",
    );
    await expect(addDebugLog(folder, { tag, file: "Nul.swift", line: 1 })).rejects.toThrow(
      "Nul.swift isn't a text file.",
    );
    await expect(addDebugLog(folder, { tag, file: "notes.md", line: 1 })).rejects.toThrow(
      "notes.md isn't Swift, Kotlin, Java, JavaScript, TypeScript or Dart.",
    );
  });
});

describe("removing debug logs", () => {
  it("deletes exactly the debug logs' lines and leaves the file as it was", async () => {
    const folder = await project({ "App.swift": SWIFT_VIEW, "Pay.kt": "fun pay() {\n}\n" });
    await addDebugLog(folder, { tag, file: "App.swift", line: 3 });
    await addDebugLog(folder, { tag: parseTag("OTHER-1"), file: "App.swift", line: 2 });
    await addDebugLog(folder, { tag, file: "Pay.kt", line: 2, expression: "total" });
    const { statuses: removed } = await removeDebugLogs(folder, tag);
    expect(removed.map(({ state }) => state.kind)).toEqual(["placed", "placed"]);
    expect(await read(folder, "Pay.kt")).toBe("fun pay() {\n}\n");
    expect((await read(folder, "App.swift")).match(/replay-log/g)).toHaveLength(1);
    await removeDebugLogs(folder);
    expect(await read(folder, "App.swift")).toBe(SWIFT_VIEW);
    expect((await listDebugLogs(folder)).statuses).toEqual([]);
  });

  it("leaves a debug log line edited since in place, keeps listing it, and says so", async () => {
    const folder = await project({ "App.swift": SWIFT_VIEW });
    await addDebugLog(folder, { tag, file: "App.swift", line: 3 });
    const edited = (await read(folder, "App.swift")).replace("App.swift:3", "my own note");
    await writeFile(path.join(folder, "App.swift"), edited);
    const { statuses } = await removeDebugLogs(folder);
    expect(statuses.map(({ state }) => state)).toEqual([{ kind: "edited", lines: [3] }]);
    expect(await read(folder, "App.swift")).toBe(edited);
    expect(inCode(await listDebugLogs(folder))).toHaveLength(1);
  });

  it("leaves a debug log line someone copied in place, both copies", async () => {
    const folder = await project({ "App.swift": SWIFT_VIEW });
    await addDebugLog(folder, { tag, file: "App.swift", line: 3 });
    const lines = (await read(folder, "App.swift")).split("\n");
    const copied = [...lines.slice(0, 3), lines[2], ...lines.slice(3)].join("\n");
    await writeFile(path.join(folder, "App.swift"), copied);
    expect((await removeDebugLogs(folder)).statuses.map(({ state }) => state)).toEqual([
      { kind: "edited", lines: [3, 4] },
    ]);
    expect(await read(folder, "App.swift")).toBe(copied);
  });

  it("still removes a reindented debug log, and forgets one whose line is already gone", async () => {
    const folder = await project({ "App.swift": SWIFT_VIEW, "Gone.swift": SWIFT_VIEW });
    await addDebugLog(folder, { tag, file: "App.swift", line: 3 });
    await addDebugLog(folder, { tag, file: "Gone.swift", line: 3 });
    const text = await read(folder, "App.swift");
    await writeFile(path.join(folder, "App.swift"), text.replace("        let _", "  let _"));
    await writeFile(path.join(folder, "Gone.swift"), SWIFT_VIEW);
    const states = (await removeDebugLogs(folder)).statuses.map(({ state }) => state.kind);
    expect(states).toEqual(["placed", "gone"]);
    expect(await read(folder, "App.swift")).toBe(SWIFT_VIEW);
    expect((await listDebugLogs(folder)).statuses).toEqual([]);
  });

  it("finds debug log lines missing from the list by their marker, and removes only those still as written", async () => {
    const folder = await project({ "App.swift": SWIFT_VIEW, "node_modules/lib/index.js": "run();\n" });
    await addDebugLog(folder, { tag, file: "App.swift", line: 3 });
    await addDebugLog(folder, { tag: parseTag("OTHER-1"), file: "App.swift", line: 2 });
    await writeFile(path.join(folder, ".replay/debug-logs.json"), '{ "debugLogs": [] }');
    const vendored = `${writtenDebugLog('console.log("[TASK-123] x");')}\n`;
    await writeFile(path.join(folder, "node_modules/lib/index.js"), vendored);
    expect(inCode(await listDebugLogs(folder)).map(({ debugLog }) => debugLog.tag)).toEqual([
      "OTHER-1",
      "TASK-123",
    ]);
    expect((await removeDebugLogs(folder, tag)).statuses.map(({ state }) => state.kind)).toEqual(["placed"]);
    const edited = (await read(folder, "App.swift")).replace(") // replay", "); count += 1 // replay");
    await writeFile(path.join(folder, "App.swift"), edited);
    expect((await removeDebugLogs(folder)).statuses.map(({ state }) => state)).toEqual([
      { kind: "edited", lines: [2] },
    ]);
    expect(await read(folder, "App.swift")).toBe(edited);
    expect(await read(folder, "node_modules/lib/index.js")).toBe(vendored);
  });

  it("still finds a debug log whose file was renamed or copied, and removes it", async () => {
    const folder = await project({ "Old.swift": SWIFT_VIEW });
    await addDebugLog(folder, { tag, file: "Old.swift", line: 3 });
    await rename(path.join(folder, "Old.swift"), path.join(folder, "New.swift"));
    await copyFile(path.join(folder, "New.swift"), path.join(folder, "Copy.swift"));
    expect(
      inCode(await listDebugLogs(folder))
        .map(({ debugLog }) => debugLog.file)
        .sort(),
    ).toEqual(["Copy.swift", "New.swift"]);
    await removeDebugLogs(folder);
    expect([await read(folder, "New.swift"), await read(folder, "Copy.swift")]).toEqual([
      SWIFT_VIEW,
      SWIFT_VIEW,
    ]);
    expect((await listDebugLogs(folder)).statuses).toEqual([]);
  });

  it("counts the marker only as a line's trailing comment, not in a string or someone's own comment", async () => {
    const source = [
      'let marker = "// replay-log:deadbeef"',
      "// see replay-log:deadbeef",
      'expect(line).toContain("replay-log:deadbeef");',
      "",
    ].join("\n");
    const folder = await project({ "marker.test.ts": source });
    expect((await listDebugLogs(folder)).statuses).toEqual([]);
    await removeDebugLogs(folder);
    expect(await read(folder, "marker.test.ts")).toBe(source);
  });

  it("in a git repository, looks through untracked files but not ignored ones", async () => {
    const line = `${writtenDebugLog('let _ = print("[TASK-123] x")')}\n`;
    const folder = await project({
      "App.swift": line,
      "Generated/Out.swift": line,
      ".gitignore": "Generated/\n",
    });
    await run("git", ["init", "-q"], { cwd: folder });
    expect(inCode(await listDebugLogs(folder)).map(({ debugLog }) => debugLog.file)).toEqual(["App.swift"]);
  });

  it("passes over files too big for Replay to have edited, without failing", async () => {
    const line = `${writtenDebugLog('let _ = print("[TASK-123] x")')}\n`;
    const folder = await project({ "Big.swift": line.repeat(100_000) });
    expect(await listDebugLogs(folder)).toEqual({ statuses: [], unchecked: [], notes: [] });
  });

  it("leaves a marked line holding more than the debug log's statement in place, and reports it", async () => {
    const folder = await project({ "Cart.ts": "function pay() {\n  charge();\n}\n" });
    const { debugLog } = await addDebugLog(folder, { tag, file: "Cart.ts", line: 2 });
    await rm(path.join(folder, ".replay"), { recursive: true });
    const marker = markerComment(debugLog.id);
    const extended = (await read(folder, "Cart.ts")).replace(` ${marker}`, ` saveCart(); ${marker}`);
    await writeFile(path.join(folder, "Cart.ts"), extended);
    expect((await removeDebugLogs(folder)).statuses.map(({ state }) => state)).toEqual([
      { kind: "edited", lines: [2] },
    ]);
    expect(await read(folder, "Cart.ts")).toBe(extended);
  });

  it("ignores debug log lines inside a multi-line string or a block comment", async () => {
    const written = writtenDebugLog('console.log("[TASK-123] x");');
    const source = `const fixture = \`\n${written}\n\`;\n/*\n${written}\n*/\n`;
    const folder = await project({ "fixture.ts": source });
    expect((await listDebugLogs(folder)).statuses).toEqual([]);
    await removeDebugLogs(folder);
    expect(await read(folder, "fixture.ts")).toBe(source);
  });

  it("can't pass a check when a file holding the marker can't be read", async () => {
    const bytes = Buffer.concat([
      Buffer.from([0xff]),
      Buffer.from(`\n${writtenDebugLog('console.log("[TASK-123] x");')}\n`),
    ]);
    const folder = await project({ "broken.ts": bytes });
    expect((await listDebugLogs(folder)).unchecked).toEqual([
      "Couldn't check broken.ts: broken.ts isn't a text file.",
    ]);
    expect((await removeDebugLogs(folder)).unchecked).toHaveLength(1);
  });

  it("refuses a ledger it can't read instead of treating it as empty", async () => {
    const folder = await project({ ".replay/debug-logs.json": "{ not json" });
    await expect(listDebugLogs(folder)).rejects.toThrow(".replay/debug-logs.json can't be read");
  });
});

describe("editing a file", () => {
  it("refuses, leaving the file as saved, when it changes between Replay's read and write", async () => {
    const folder = await project({ "App.swift": "one\n", ".replay/keep": "" });
    const file = path.join(folder, "App.swift");
    const editing = editText(file, "App.swift", path.join(folder, ".replay"), (text) => {
      // Lands between Replay's read and its check, as another editor's save would.
      writeFileSync(file, "two\n");
      return `${text}added\n`;
    });
    await expect(editing).rejects.toThrow("App.swift changed while Replay edited it. Try again.");
    expect(await readFile(file, "utf8")).toBe("two\n");
  });

  it("drafts in .replay, so no draft is ever left beside the app's source", async () => {
    const folder = await project({ "Sources/App.swift": SWIFT_VIEW });
    const seen = new Set<string>();
    const watcher = watch(path.join(folder, "Sources"), (_, name) => seen.add(String(name)));
    try {
      await addDebugLog(folder, { tag, file: "Sources/App.swift", line: 2 });
      await removeDebugLogs(folder);
      await delay(200);
    } finally {
      watcher.close();
    }
    // macOS may report the folder itself when events pile up; a draft would show by its own name.
    expect([...seen].filter((name) => name !== "App.swift" && name !== "Sources")).toEqual([]);
  });
});

describe("debug logs added by several processes at once", () => {
  const ADDER = path.join(import.meta.dirname, "helpers", "add-debug-logs.mjs");

  it("lists every debug log each process added", async () => {
    const lines = Array.from({ length: 20 }, (_, index) => `line ${index}\n`).join("");
    const folder = await project({ "App.swift": lines });
    const flags = [
      "--experimental-strip-types",
      "--conditions=codual-replay-source",
      "--no-warnings",
      ADDER,
      folder,
      "App.swift",
    ];
    await Promise.all(
      [0, 1, 2, 3].map((worker) =>
        run(process.execPath, [...flags, ...[1, 2, 3, 4, 5].map((step) => String(worker * 5 + step))]),
      ),
    );
    expect(inCode(await listDebugLogs(folder))).toHaveLength(20);
    expect(JSON.parse(await read(folder, ".replay/debug-logs.json")).debugLogs).toHaveLength(20);
    await removeDebugLogs(folder);
    expect(await read(folder, "App.swift")).toBe(lines);
  });

  it("takes over a debug log lock a dead process left", async () => {
    const folder = await project({ "App.swift": SWIFT_VIEW, ".replay/debug-logs.lock": "2147483646" });
    await expect(addDebugLog(folder, { tag, file: "App.swift", line: 2 })).resolves.toBeDefined();
    await expect(readFile(path.join(folder, ".replay/debug-logs.lock"))).rejects.toThrow();
  });
});
