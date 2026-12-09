import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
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
	const { stdout } = run(["tar", "-tf", archive], temp);
	expect(stdout.trim().split(/\r?\n/).sort()).toEqual([
		"package/LICENSE",
		"package/README.md",
		"package/package.json",
		"package/src/cli.cjs",
		"package/src/index.ts",
		"package/src/services/DatabaseService.ts",
		"package/src/services/ImportService.ts",
		"package/src/services/insertFiles.ts",
		"package/src/services/sql.ts",
		"package/src/types/Column.ts",
		"package/src/types/ImportConfig.ts"
	]);
});

test("the packed launcher gives Node users a Bun diagnostic", async () => {
	const node = Bun.which("node");
	if (!node)
		throw new Error("Node.js is required for the launcher diagnostic test");
	run(["tar", "-xf", archive], temp);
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
	expect(
		await Bun.file(
			path.join(caller, "queries/create/invalid_action.sql")
		).exists()
	).toBe(false);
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

	const { stdout } = bunx(inputs.map(([, arg]) => arg));
	expect(stdout).toContain("Success!");
	for (const [file] of inputs) {
		const { name } = path.parse(file);
		const create = Bun.file(
			path.join(caller, "queries", "create", `${name}.sql`)
		);
		const insert = Bun.file(
			path.join(caller, "queries", "insert", `${name}_1.sql`)
		);
		expect(await create.text()).toContain(
			`CREATE TABLE IF NOT EXISTS "${name}"`
		);
		expect(await insert.text()).toContain(
			`INSERT INTO "${name}"("id") VALUES (1)`
		);
	}
}, 60_000);

const serverUrl = process.env.TEST_DATABASE_URL;
test.skipIf(!serverUrl)(
	"the installed binary imports into PostgreSQL with -c",
	async () => {
		const table = `jtp_packed_${process.pid}_${Date.now()}`;
		const file = `${table}.json`;
		await Bun.write(path.join(caller, file), '[{"id":1,"label":"edição"}]');
		const db = new Client({ connectionString: serverUrl });
		await db.connect();
		try {
			expect(bunx([file, "-c", serverUrl!]).stdout).toContain("Success!");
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
