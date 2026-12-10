import { afterAll, beforeAll, expect, test } from "bun:test";
import {
	chmod,
	link,
	lstat,
	mkdir,
	mkdtemp,
	readdir,
	rm,
	symlink
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import manifest from "../package.json";

const packageName = "json-to-postgresql";
const repo = path.resolve(__dirname, "..");
let temp: string;
let caller: string;
let archive: string;

function run(cmd: string[], cwd: string, exitCode = 0) {
	const result = Bun.spawnSync({ cmd, cwd, stdout: "pipe", stderr: "pipe" });
	const stdout = result.stdout.toString();
	const stderr = result.stderr.toString();
	if (result.exitCode !== exitCode)
		throw new Error(
			`${path.basename(cmd[0])} exited ${result.exitCode}\n${stdout}${stderr}`
		);
	return { stdout, stderr };
}

const bunx = (args: string[], exitCode = 0) =>
	run(
		[process.execPath, "x", "--package", archive, packageName, ...args],
		caller,
		exitCode
	);

function expectFailure(args: string[], diagnostic: string) {
	const { stdout, stderr } = bunx(args, 1);
	expect(stdout).toBe("");
	expect(stderr).toContain(diagnostic);
	expect(stderr).not.toContain("Success!");
}

beforeAll(async () => {
	temp = await mkdtemp(path.join(tmpdir(), "jtp-pack-"));
	caller = path.join(temp, "pasta de execução");
	archive = path.join(temp, `${packageName}-${manifest.version}.tgz`);
	await mkdir(caller);
	run([process.execPath, "pm", "pack", "--destination", temp], repo);
});

afterAll(async () => {
	if (temp && path.dirname(temp) === path.resolve(tmpdir()))
		await rm(temp, { recursive: true, force: true });
});

test("the tarball contains only runtime files, a README and the MIT license", () => {
	const { stdout } = run(["tar", "-tf", path.basename(archive)], temp);
	expect(stdout.trim().split(/\r?\n/).sort()).toEqual([
		"package/LICENSE",
		"package/README.md",
		"package/package.json",
		"package/src/cli.cjs",
		"package/src/index.ts",
		"package/src/services/DatabaseService.ts",
		"package/src/services/ImportService.ts",
		"package/src/services/insertFiles.ts",
		"package/src/services/output.ts",
		"package/src/services/sql.ts",
		"package/src/types/Column.ts",
		"package/src/types/ImportConfig.ts"
	]);
});

test("the packed launcher gives Node users a Bun diagnostic", async () => {
	const node = Bun.which("node");
	if (!node)
		throw new Error("Node.js is required for the launcher diagnostic test");
	run(["tar", "-xf", path.basename(archive)], temp);
	const bin = path.join(temp, "package", "src", "cli.cjs");
	expect(await Bun.file(bin).text()).toStartWith("#!/usr/bin/env bun\n");
	expect(run([node, bin], caller, 1).stderr.trim()).toBe(
		"json-to-postgresql requires Bun. Run it with bunx or bun."
	);
});

test("bunx rejects an invalid action before writing any SQL", async () => {
	await Bun.write(path.join(caller, "invalid_action.json"), '[{"id":1}]');
	const { stdout, stderr } = bunx(
		["invalid_action.json", "-a", "createInsert"],
		1
	);
	expect(stderr).toContain(
		"Allowed choices are create, alter, insert, createAndInsert, alterAndInsert"
	);
	expect(stdout).not.toContain("Success!");
	expect(stdout).toBe("");
	expect(
		await Bun.file(
			path.join(caller, "queries/create/invalid_action.sql")
		).exists()
	).toBe(false);
}, 60_000);

test("release review: blank positional inputs fail before SQL is written", async () => {
	const input = "blank_release_input.json";
	await Bun.write(path.join(caller, input), '[{"id":1}]');
	for (const blank of ["", " \t"])
		expectFailure(
			["-a", "create", input, blank],
			"Input paths must be non-blank"
		);
}, 60_000);

test("release review: blank primary and ignore options fail", async () => {
	const input = "blank_column_options.json";
	await Bun.write(path.join(caller, input), '[{"id":1,"label":"keep"}]');
	for (const option of ["-p", "-i"])
		for (const blank of ["", " \t"])
			expectFailure(
				[input, option, blank],
				`${option} requires a non-blank value`
			);
}, 60_000);

test("release review: exports preserve existing JSON5 and source maps", async () => {
	const input = "other_formats.json";
	const original = '[{"id":1}]';
	await Bun.write(path.join(caller, input), original);
	for (const target of ["preserve.json5", "preserve.map"]) {
		const file = Bun.file(path.join(caller, target));
		await Bun.write(file, original);
		expectFailure([input, "-o", target], "existing JSON file");
		expect(await file.text()).toBe(original);
	}
}, 60_000);

test.skipIf(process.platform !== "win32")(
	"release review: Windows short names cannot bypass JSON protection",
	async () => {
		const input = "short_alias_input.json";
		const originalName = "Long Windows Fixture.json";
		const contents = '[{"id":2}]';
		await Bun.write(path.join(caller, input), '[{"id":1}]');
		await Bun.write(path.join(caller, originalName), contents);
		await Bun.write(
			path.join(caller, "get-short-path.cmd"),
			'@echo off\r\nfor %%I in ("Long Windows Fixture.json") do @echo %%~sI\r\n'
		);
		const { stdout } = run(
			["cmd.exe", "/d", "/c", "get-short-path.cmd"],
			caller
		);
		const alias = path.basename(stdout.trim());
		if (alias.toLowerCase() === originalName.toLowerCase())
			console.warn(
				"Windows test volume did not allocate a short alias; checking the long path."
			);
		expectFailure([input, "-o", alias], "existing JSON file");
		expect(await Bun.file(path.join(caller, originalName)).text()).toBe(
			contents
		);
	},
	60_000
);

test.skipIf(process.platform !== "win32")(
	"release review: Windows output components cannot end in a dot or space",
	async () => {
		const input = "trailing_output_input.json";
		await Bun.write(path.join(caller, input), '[{"id":1}]');
		for (const destination of ["new.sql.", "new.sql "]) {
			expectFailure(
				[input, "-o", destination],
				"must not end in a dot or space"
			);
			expectFailure(
				[input, "-d", destination],
				"must not end in a dot or space"
			);
		}
		expect(await readdir(caller)).not.toContain("new.sql");
	},
	60_000
);

test("review: blank connection and output options fail without emitting SQL", async () => {
	const file = "blank_options.json";
	await Bun.write(path.join(caller, file), '[{"id":1}]');
	for (const option of ["-c", "-o", "-d"])
		for (const value of ["", " \t"])
			expectFailure(
				[file, option, value],
				`${option} requires a non-blank value`
			);
}, 60_000);

test("review: export cannot overwrite input paths, aliases or existing JSON", async () => {
	const name = "protected_input.json";
	const source = path.join(caller, name);
	const original = '[{"id":1,"label":"keep"}]';
	const alias = path.join(caller, "input-hardlink.sql");
	await Bun.write(source, original);
	await link(source, alias);
	expectFailure([name, "-o", name], "input file");
	expectFailure([source, "-o", `./${name}`], "input file");
	expectFailure(["protected_*.json", "-o", alias], "input file");
	if (process.platform === "win32")
		expectFailure([name, "-o", name.toUpperCase()], "input file");
	else {
		const symbolic = path.join(caller, "input-symlink.sql");
		await symlink(source, symbolic);
		expectFailure([name, "-o", symbolic], "regular file");
		expect((await lstat(symbolic)).isSymbolicLink()).toBe(true);
		const realInput = path.join(caller, "symbolic-target.data");
		const linkedInput = path.join(caller, "symbolic-input.json");
		await Bun.write(realInput, original);
		await symlink(realInput, linkedInput);
		expectFailure([linkedInput, "-o", realInput], "input file");
		expect(await Bun.file(realInput).text()).toBe(original);
	}

	await Bun.write(path.join(caller, "other_input.json"), '[{"id":2}]');
	// A shell-expanded glob can assign its first match to -o instead of the inputs.
	expectFailure(["-o", name, "other_input.json"], "existing JSON file");
	expect(await Bun.file(source).text()).toBe(original);
	expect(await Bun.file(alias).text()).toBe(original);

	const batch = path.join(caller, "protected-batch");
	const target = path.join(batch, "insert", "other_input_1.sql");
	await mkdir(path.dirname(target), { recursive: true });
	await link(source, target);
	expectFailure([name, "other_input.json", "-d", batch], "input file");
	expect(await readdir(batch)).toEqual(["insert"]);
	expect(await Bun.file(source).text()).toBe(original);
	if (process.platform !== "win32") {
		await rm(target);
		await symlink(source, target);
		expectFailure([name, "other_input.json", "-d", batch], "regular file");
		expect(await readdir(batch)).toEqual(["insert"]);
		expect(await Bun.file(source).text()).toBe(original);
	}
}, 60_000);

test("review: non-regular destinations cannot be replaced", async () => {
	const name = "special_target.json";
	await Bun.write(path.join(caller, name), '[{"id":1}]');
	if (process.platform !== "win32") {
		const fifo = path.join(caller, "export-pipe");
		run(["mkfifo", fifo], caller);
		expectFailure([name, "-o", fifo], "regular file");
		expect((await lstat(fifo)).isFIFO()).toBe(true);
		const device = path.join(caller, "device-link");
		await symlink("/dev/null", device);
		expectFailure([name, "-o", device], "regular file");
		expect((await lstat(device)).isSymbolicLink()).toBe(true);
	}
	const directory = path.join(caller, "directory-target");
	await mkdir(directory);
	expectFailure([name, "-o", directory], "regular file");
}, 60_000);

test.skipIf(process.platform !== "win32")(
	"reserved Windows devices cannot be file outputs",
	async () => {
		const name = "device_target.json";
		await Bun.write(path.join(caller, name), '[{"id":1}]');
		for (const device of [
			"NUL",
			"nUl.txt",
			"CONOUT$",
			"COM¹.sql",
			"\\\\.\\NUL"
		])
			expectFailure([name, "-o", device], "Windows device path");
	},
	60_000
);

test("review: duplicate batch names fail before writing while scripts retain both inputs", async () => {
	const first = "first/shared.json";
	const second = "second/shared.json";
	await Bun.write(path.join(caller, first), '[{"id":1}]');
	await Bun.write(path.join(caller, second), '[{"id":2}]');
	for (const duplicate of [second, "third/SHARED.json"]) {
		await Bun.write(path.join(caller, duplicate), '[{"id":2}]');
		expectFailure(
			[first, duplicate, "-d", "duplicates"],
			"same batch output name"
		);
		expect(await readdir(caller)).not.toContain("duplicates");
	}
	const script = bunx([first, second]).stdout;
	expect(script).toContain('INSERT INTO "shared"("id") VALUES (1)');
	expect(script).toContain('INSERT INTO "shared"("id") VALUES (2)');
	const combined = path.join(caller, "combined.sql");
	bunx([first, second, "-o", combined]);
	expect(await Bun.file(combined).text()).toBe(script);
	if (process.platform !== "win32")
		expect((await lstat(combined)).mode & 0o077).toBe(0);
}, 60_000);

test("explicit input paths cannot be silently skipped", async () => {
	await Bun.write(path.join(caller, "recognised.json"), '[{"id":1}]');
	await Bun.write(path.join(caller, "unrecognised.jsonl"), '{"id":2}\n');
	expectFailure(
		["recognised.json", "unrecognised.jsonl"],
		"Input must be a JSON file"
	);
	expectFailure(
		["recognised.json", "nothing-*.json"],
		"No JSON files matched"
	);
}, 60_000);

test("bunx imports relative and absolute files, directories and globs from the caller's folder", async () => {
	const inputs = [
		["relative.json", "relative.json"],
		[path.join(temp, "absolute.json"), path.join(temp, "absolute.json")],
		["input folder/nested.json", "input folder"],
		[
			path.join(temp, "input", "absolute_dir.json"),
			path.join(temp, "input")
		],
		["relative_glob.json", "relative_gl*.json"],
		[
			path.join(temp, "absolute_glob.json"),
			path.join(temp, "absolute_gl*.json")
		]
	];
	for (const [file] of inputs)
		await Bun.write(path.resolve(caller, file), '[{"id":1}]');

	const args = inputs.map(([, arg]) => arg);
	const { stdout, stderr } = bunx(args);
	expect(stderr).toContain("Success!");
	expect(stdout).toStartWith("SET client_encoding = 'UTF8';\nBEGIN;\n");
	expect(stdout).toEndWith("COMMIT;\n");
	expect(stdout).not.toContain("Success!");
	expect(await readdir(caller)).not.toContain("queries");
	const singleFile = path.join(caller, "all.sql");
	await Bun.write(singleFile, "old contents\n");
	if (process.platform !== "win32") await chmod(singleFile, 0o640);
	expect(bunx([...args, "-o", "all.sql"]).stdout).toBe("");
	expect(await Bun.file(singleFile).text()).toBe(stdout);
	if (process.platform !== "win32")
		expect((await lstat(singleFile)).mode & 0o777).toBe(0o640);
	expect(bunx([...args, "-d", "batch sql"]).stdout).toBe("");
	for (const [file] of inputs) {
		const { name } = path.parse(file);
		const create = Bun.file(
			path.join(caller, "batch sql", "create", `${name}.sql`)
		);
		const insert = Bun.file(
			path.join(caller, "batch sql", "insert", `${name}_1.sql`)
		);
		expect(await create.text()).toContain(
			`CREATE TABLE IF NOT EXISTS "${name}"`
		);
		expect(await insert.text()).toContain(
			`INSERT INTO "${name}"("id") VALUES (1)`
		);
	}
}, 60_000);

test("preflight rejects invalid later SQL without stdout or replacing a file", async () => {
	const first = "preflight_ok.json";
	const last = "preflight_bad.json";
	const output = "previous.sql";
	await Bun.write(path.join(caller, first), '[{"id":1}]');
	await Bun.write(path.join(caller, last), '[{"id":1,"text":"\\u0000"}]');
	await Bun.write(path.join(caller, output), "previous contents\n");
	const stream = bunx([first, last], 1);
	expect(stream.stdout).toBe("");
	expect(stream.stderr).toContain("cannot be stored");
	expect(bunx([first, last, "-o", output], 1).stdout).toBe("");
	expect(await Bun.file(path.join(caller, output)).text()).toBe(
		"previous contents\n"
	);
	const conflict = bunx([first, "-o", output, "-d", "conflict"], 1);
	expect(conflict.stdout).toBe("");
	expect(conflict.stderr).toContain("cannot be used with option");
}, 60_000);

test("the installed CLI stops quietly when its downstream reader closes", async () => {
	bunx(["--help"]);
	const input = "short_reader.json";
	const rows = Array.from({ length: 30_000 }, (_, index) => ({
		id: index + 1,
		text: "sample".repeat(24)
	}));
	await Bun.write(path.join(caller, input), JSON.stringify(rows));
	const child = Bun.spawn(
		[process.execPath, "x", "--package", archive, packageName, input],
		{
			cwd: caller,
			stdout: "pipe",
			stderr: "pipe"
		}
	);
	const reader = child.stdout.getReader();
	const stderr = Bun.readableStreamToText(child.stderr);
	try {
		expect((await reader.read()).done).toBe(false);
		await reader.cancel();
		expect(await child.exited).toBe(0);
		expect(await stderr).toBe("");
	} finally {
		child.kill();
	}
}, 15_000);

const serverUrl = process.env.TEST_DATABASE_URL;

test.skipIf(!serverUrl)(
	"a direct import sends same-name inputs to one table",
	async () => {
		const table = `jtp_packed_shared_${process.pid}_${Date.now()}`;
		const first = `direct-first/${table}.json`;
		const second = `direct-second/${table}.json`;
		await Bun.write(path.join(caller, first), '[{"id":1}]');
		await Bun.write(path.join(caller, second), '[{"id":2}]');
		const db = new Client({ connectionString: serverUrl });
		await db.connect();
		try {
			await mkdir(path.join(caller, "not-an-output-file"));
			expectFailure(
				[first, "-c", serverUrl!, "-o", "not-an-output-file"],
				"regular file"
			);
			expect(
				(await db.query("SELECT to_regclass($1) AS name", [table])).rows
			).toEqual([{ name: null }]);
			expect(bunx([first, second, "-c", serverUrl!]).stdout).toBe("");
			expect(
				(await db.query(`SELECT id FROM "${table}" ORDER BY id`)).rows
			).toEqual([{ id: 1 }, { id: 2 }]);
		} finally {
			try {
				await db.query(`DROP TABLE IF EXISTS "${table}"`);
			} finally {
				await db.end();
			}
		}
	},
	60_000
);

test.skipIf(!serverUrl)(
	"the installed binary imports into PostgreSQL with -c",
	async () => {
		const table = `jtp_packed_${process.pid}_${Date.now()}`;
		const file = `${table}.json`;
		await Bun.write(path.join(caller, file), '[{"id":1,"label":"edição"}]');
		const db = new Client({ connectionString: serverUrl });
		await db.connect();
		try {
			const imported = bunx([file, "-c", serverUrl!]);
			expect(imported.stdout).toBe("");
			expect(imported.stderr).toContain("Success!");
			expect(
				bunx([file, "-c", serverUrl!, "-o", "connected.sql"]).stdout
			).toBe("");
			expect(
				await Bun.file(path.join(caller, "connected.sql")).text()
			).toEndWith("COMMIT;\n");
			expect(
				bunx([file, "-c", serverUrl!, "-d", "connected batch"]).stdout
			).toBe("");
			expect(
				await Bun.file(
					path.join(
						caller,
						"connected batch",
						"insert",
						`${table}_1.sql`
					)
				).exists()
			).toBe(true);
			expect((await db.query(`SELECT * FROM "${table}"`)).rows).toEqual([
				{ id: 1, label: "edição" }
			]);
		} finally {
			try {
				await db.query(`DROP TABLE IF EXISTS "${table}"`);
			} finally {
				await db.end();
			}
		}
	},
	60_000
);
