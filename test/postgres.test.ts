import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test
} from "bun:test";
import { Client } from "pg";
import { ImportConfig } from "@src/types/ImportConfig";
import {
	importRows,
	PREFIX,
	queryPath,
	readQuery,
	removeTestFiles
} from "@test/helpers";

// Not DATABASE_URL: a developer may have that one set to a database they care about.
const serverUrl = process.env.TEST_DATABASE_URL;
if (!serverUrl && process.env.CI)
	throw new Error("TEST_DATABASE_URL is required in CI");
const psqlPath = Bun.which("psql");
if (!psqlPath && process.env.CI) throw new Error("psql is required in CI");

describe.skipIf(!serverUrl)("PostgreSQL", () => {
	const database = `jtp_test_${process.pid}_${Date.now()}`;
	let server: Client;
	let db: Client;
	let connString: string;

	beforeAll(async () => {
		server = new Client({ connectionString: serverUrl });
		await server.connect();
		await server.query(`CREATE DATABASE ${database}`);
		const url = new URL(serverUrl!);
		url.pathname = `/${database}`;
		connString = url.toString();
		db = new Client({ connectionString: connString });
		await db.connect();
	});

	afterAll(async () => {
		await db?.end();
		await server?.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
		await server?.end();
	});

	afterEach(async () => {
		await removeTestFiles();
		await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
	});

	const run = (
		name: string,
		rows: Array<object> | string,
		config: Partial<ImportConfig> = {}
	) => importRows(name, rows, { connString, ...config });

	const tables = async () =>
		(
			await db.query(
				"SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1"
			)
		).rows.map((x) => x.table_name);

	const types = async (table: string) =>
		Object.fromEntries(
			(
				await db.query(
					"SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1",
					[table]
				)
			).rows.map((x) => [x.column_name, x.data_type])
		);

	// PostgreSQL returns the rows as JSON text, so no driver conversion hides a difference.
	const rows = async (table: string) =>
		(
			await db.query(
				`SELECT to_jsonb(t)::text AS row FROM ${db.escapeIdentifier(table)} t ORDER BY id`
			)
		).rows.map((x) => JSON.parse(x.row));

	// Each name is written to end one generated query early. If any part of it ran as SQL,
	// it would leave an empty table called "marker".
	describe("names are never run as SQL", () => {
		const cases = [
			{
				query: "create",
				key: 'x" TEXT); CREATE TABLE marker(); CREATE TABLE t2("y',
				action: "create"
			},
			{
				query: "alter, new column",
				key: 'x" TEXT; CREATE TABLE marker(); ALTER TABLE t ADD "y',
				action: "alter"
			},
			{
				query: "alter, existing column",
				key: 'a" TYPE TEXT; CREATE TABLE marker(); ALTER TABLE t ALTER "a',
				action: "alter",
				exists: true
			},
			{
				query: "insert",
				key: `a") VALUES ('x'); CREATE TABLE marker(); INSERT INTO t("a`,
				action: "insert",
				exists: true
			}
		] as const;

		for (const { query, key, action, ...rest } of cases) {
			test(`JSON key, ${query}`, async () => {
				await db.query("CREATE TABLE t(id int UNIQUE, a text)");
				if (action !== "create")
					await db.query(
						"CREATE TABLE jtp_test(id int UNIQUE, a text)"
					);
				if ("exists" in rest)
					await db.query(
						`ALTER TABLE jtp_test ADD ${db.escapeIdentifier(key)} text`
					);
				await run("jtp_test", [{ [key]: "x", id: 1 }], { action });
				expect(await tables()).toEqual(["jtp_test", "t"]);
				expect(await types("jtp_test")).toHaveProperty([key], "text");
			});
		}

		test("file name", async () => {
			const name =
				"jtp_test(id int); create table marker(); create table t2";
			await run(name, [{ id: 1 }], { action: "create" });
			expect(await tables()).toEqual([name]);
			await run(name, [{ id: 1 }], { action: "alterAndInsert" });
			await run(name, [{ id: 2 }], { action: "insert" });
			expect(await tables()).toEqual([name]);
			expect(await rows(name)).toEqual([{ id: 1 }, { id: 2 }]);
		});

		test("the same keys work as columns and primary key in every action", async () => {
			for (const { key } of cases) {
				const config = { primaryKey: key, shouldReplace: true };
				const other = 'other "key"';
				for (const [i, action] of (
					["createAndInsert", "alterAndInsert", "insert"] as const
				).entries())
					await run(
						"jtp_test",
						[{ id: i, [key]: "k", [other]: key }],
						{
							...config,
							action
						}
					);
				expect(await tables()).toEqual(["jtp_test"]);
				expect(await rows("jtp_test")).toEqual([
					{ id: 2, [key]: "k", [other]: key }
				]);
				await db.query("DROP TABLE jtp_test");
			}
		});
	});

	const strings = [
		'say "hi"',
		"it's",
		"''",
		'"',
		"\\",
		"\\'",
		'\\"',
		"C:\\new\\table",
		"\\u0041",
		"line\nbreak\r\nand\ttab",
		"\b\f\u0001\u001a1\u007f",
		"\\'); CREATE TABLE marker(); --",
		"$1 $$ :name %s ; -- /* */",
		"ação 日本語 😀 \u2028",
		" padded ",
		"null",
		"2026-01-15",
		""
	];
	const numbers = [
		1.5, 2.4, 0.1, 19.99, -0.005, 1e-7, 1.7976931348623157, 3000000000.25,
		0, -7
	];
	const integers = [
		2147483648,
		Number.MAX_SAFE_INTEGER,
		-9007199254740991,
		0
	];
	const tricky = strings.map((text, i) => ({
		id: i + 1,
		text,
		json: { [text]: [text, { n: 1.5, f: false, z: null }] },
		dec: numbers[i] ?? null,
		big: integers[i] ?? null,
		bool: [true, false, null][i % 3],
		"ke\"y \\ 'ç": text,
		'line\r\nbreak \\ " ç': text,
		onlyNull: null,
		onlyFalse: false,
		onlyZero: 0,
		onlyEmpty: ""
	}));

	test("tricky values come back unchanged", async () => {
		await run("jtp_test", tricky);
		expect(await rows("jtp_test")).toEqual(tricky);
		expect(await tables()).toEqual(["jtp_test"]);
		expect(await types("jtp_test")).toMatchObject({
			dec: "numeric",
			big: "bigint",
			onlyNull: "text",
			onlyFalse: "boolean",
			onlyZero: "integer",
			onlyEmpty: "text"
		});
	});

	for (const setting of ["on", "off"]) {
		test(`the saved files give the same rows with standard_conforming_strings ${setting}`, async () => {
			await importRows("jtp_test", tricky);
			const client = new Client({ connectionString: connString });
			await client.connect();
			try {
				await client.query(
					`SET standard_conforming_strings = ${setting}`
				);
				await client.query(await readQuery("create", "jtp_test"));
				await client.query(await readQuery("insert", "jtp_test"));
			} finally {
				await client.end();
			}
			expect(await rows("jtp_test")).toEqual(tricky);
		});
	}

	// The pg driver always uses UTF-8, but psql takes its encoding from the environment.
	describe.skipIf(!psqlPath)("saved files in psql", () => {
		const runFile = async (encoding: string, file: string) => {
			// Only the content matters here, and psql on Windows cannot open every file name
			const copy = queryPath("create", `${PREFIX}_copy`);
			await Bun.write(copy, await Bun.file(file).text());
			const psql = Bun.spawn(
				[psqlPath!, "-X", "-q", "-d", connString, "-f", copy],
				{
					env: { ...process.env, PGCLIENTENCODING: encoding },
					stdout: "pipe",
					stderr: "pipe"
				}
			);
			const [stdout, stderr, exitCode] = await Promise.all([
				Bun.readableStreamToText(psql.stdout),
				Bun.readableStreamToText(psql.stderr),
				psql.exited
			]);
			expect({ stdout, stderr, exitCode }).toEqual({
				stdout: "",
				stderr: "",
				exitCode: 0
			});
		};

		const name = "jtp_test_中";
		const texts = ["中", "い", "é", "ação", "😀"].flatMap((x) =>
			["", "'", '"', "\\", "\\'", "1'", "\n"].map((y) => x + y)
		);
		const data = texts.map((text, i) => ({
			id: i + 1,
			text,
			json: { [text]: text },
			...Object.fromEntries(texts.map((key) => [key, text]))
		}));

		for (const encoding of [
			"UTF8",
			"GBK",
			"BIG5",
			"UHC",
			"GB18030",
			"SJIS",
			"SHIFT_JIS_2004",
			"JOHAB",
			"WIN1252"
		]) {
			test(`names and values are unchanged with client encoding ${encoding}`, async () => {
				await importRows(name, data);
				await importRows(name, data, { action: "alter" });
				// One process per file, so each file has to work on its own
				await runFile(encoding, queryPath("create", name));
				await runFile(encoding, queryPath("alter", name));
				await runFile(encoding, queryPath("insert", name));
				expect(await tables()).toEqual([name]);
				expect(await rows(name)).toEqual(data);
			});
		}

		test("a later insert file works on its own", async () => {
			const many = Array.from({ length: 10_001 }, (_, i) => ({
				id: i + 1,
				text: "中"
			}));
			await importRows(name, many);
			await runFile("GBK", queryPath("create", name));
			await runFile("GBK", queryPath("insert", name, 2));
			expect(await rows(name)).toEqual([{ id: 10_001, text: "中" }]);
		});
	});

	describe("tables outside the public schema", () => {
		const withSearchPath = (searchPath: string) => {
			const url = new URL(connString);
			url.searchParams.set("options", `-csearch_path=${searchPath}`);
			return { connString: url.toString() };
		};
		const appRows = async () =>
			(await db.query("SELECT id, v::text FROM app.jtp_test ORDER BY id"))
				.rows;

		beforeEach(async () => {
			await db.query("CREATE SCHEMA app");
		});
		afterEach(async () => {
			await db.query("DROP SCHEMA app CASCADE");
		});

		test("alter keeps the decimals already in the table", async () => {
			const config = withSearchPath("app");
			await run("jtp_test", [{ id: 1, v: 1.5 }], config);
			await run("jtp_test", [{ id: 2, v: 3 }], {
				...config,
				action: "alterAndInsert"
			});
			expect(await appRows()).toEqual([
				{ id: 1, v: "1.5" },
				{ id: 2, v: "3" }
			]);
		});

		test("the first table in the search path is the one that is read", async () => {
			await db.query(
				`CREATE TABLE public.jtp_test(id int PRIMARY KEY, v int, other text);
				CREATE TABLE app.jtp_test(id int PRIMARY KEY, v numeric);
				INSERT INTO app.jtp_test VALUES (1, 1.5);`
			);
			const config = withSearchPath("app,public");
			await run("jtp_test", [{ id: 2, v: 3 }], {
				...config,
				action: "alterAndInsert"
			});
			await run("jtp_test", [{ id: 3, v: 4, other: "x" }], {
				...config,
				action: "insert"
			});
			expect(await appRows()).toEqual([
				{ id: 1, v: "1.5" },
				{ id: 2, v: "3" },
				{ id: 3, v: "4" }
			]);
			expect(await rows("jtp_test")).toEqual([]);
		});

		test("a table outside the search path is not read", async () => {
			await db.query(
				`CREATE TABLE app.jtp_test(id int PRIMARY KEY, v numeric);
				CREATE TABLE public.jtp_test(id int PRIMARY KEY);`
			);
			await run("jtp_test", [{ id: 1, v: 3 }], {
				action: "alterAndInsert"
			});
			expect(await appRows()).toEqual([]);
			expect(await rows("jtp_test")).toEqual([{ id: 1, v: 3 }]);
		});
	});

	test("the connections are closed after an import, also when it fails", async () => {
		await run("jtp_test", [{ id: 1 }]);
		await expect(run("jtp_test", [{ id: "x" }])).rejects.toThrow();
		const countOpen = async () =>
			(
				await db.query(
					"SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()"
				)
			).rows[0].n;
		// The server needs a moment to end them. An idle pool would keep them for 10 seconds.
		const deadline = Date.now() + 2000;
		while ((await countOpen()) > 0 && Date.now() < deadline)
			await Bun.sleep(20);
		expect(await countOpen()).toBe(0);
	});

	test("a missing key is stored as NULL", async () => {
		await run("jtp_test", [{ id: 1, a: "x" }, { id: 2 }]);
		expect(await rows("jtp_test")).toEqual([
			{ id: 1, a: "x" },
			{ id: 2, a: null }
		]);
	});

	test("a mixed-case file keeps using the lower-case table", async () => {
		await db.query(
			"CREATE TABLE jtp_test_users(id int PRIMARY KEY, name text)"
		);
		for (const [i, action] of (
			["createAndInsert", "insert", "alterAndInsert"] as const
		).entries())
			await run("JTP_Test_Users", [{ id: i + 1, name: action }], {
				action
			});
		expect(await tables()).toEqual(["jtp_test_users"]);
		expect(await rows("jtp_test_users")).toHaveLength(3);
	});

	test("names that need quotes work", async () => {
		for (const name of ["jtp_test-dash", "jtp_test.dot", "jtp_test space"])
			await run(name, [{ id: 1 }]);
		expect((await tables()).sort()).toEqual([
			"jtp_test space",
			"jtp_test-dash",
			"jtp_test.dot"
		]);
	});

	describe("tables made by an earlier version", () => {
		const data = [{ id: 1, price: 1.5, done: false }];

		test("an INTEGER column refuses decimals instead of rounding them", async () => {
			await db.query(
				"CREATE TABLE jtp_test(id int PRIMARY KEY, price int)"
			);
			await expect(
				run("jtp_test", data, { action: "insert" })
			).rejects.toThrow("invalid input syntax for type integer");
			expect(await rows("jtp_test")).toEqual([]);
		});

		test("alterAndInsert widens and adds the columns", async () => {
			await db.query(
				"CREATE TABLE jtp_test(id int PRIMARY KEY, price int)"
			);
			await run("jtp_test", data, { action: "alterAndInsert" });
			expect(await rows("jtp_test")).toEqual(data);
		});
	});

	test("alter does not narrow a number column or retype one from empty values", async () => {
		await db.query(
			`CREATE TABLE jtp_test(id bigint PRIMARY KEY, price numeric, ratio float8, at timestamptz, zero numeric);
			INSERT INTO jtp_test VALUES (1, 1.5, 0.25, NULL, 2.5);`
		);
		const before = await types("jtp_test");
		await run(
			"jtp_test",
			[{ id: 2, price: 3, ratio: 4, at: null, zero: 0 }],
			{ action: "alterAndInsert" }
		);
		expect(await types("jtp_test")).toEqual(before);
		expect(await rows("jtp_test")).toEqual([
			{ id: 1, price: 1.5, ratio: 0.25, at: null, zero: 2.5 },
			{ id: 2, price: 3, ratio: 4, at: null, zero: 0 }
		]);
	});
});
