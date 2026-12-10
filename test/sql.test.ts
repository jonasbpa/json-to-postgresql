import { afterEach, describe, expect, test } from "bun:test";
import { ImportService } from "@src/services/ImportService";
import { writeScript } from "@src/services/output";
import { Column } from "@src/types/Column";
import {
	importRows,
	queryPath,
	readQuery,
	removeTestFiles
} from "@test/helpers";

afterEach(removeTestFiles);

const NAME = "jtp_test_unit";

/** The first line of every saved file. */
const HEADER = "SET client_encoding = 'UTF8';\n";

/** The column definitions of the generated CREATE TABLE, such as `"id" INTEGER PRIMARY KEY`. */
async function createdColumns(rows: Array<object> | string) {
	await importRows(NAME, rows, { action: "create" });
	const query = await readQuery("create", NAME);
	return query
		.slice(query.indexOf("(") + 1, query.lastIndexOf(")"))
		.split(",\n")
		.map((x) => x.trim());
}

describe("identifiers", () => {
	const key = 'a"b';
	const columns = [
		new Column({ key: 'i"d', type: "INTEGER", primary: true }),
		new Column({ key, type: "TEXT" })
	];

	test("quotes in column names are escaped in every query part", () => {
		expect(ImportService.createTableQuery("t", columns)).toContain(
			'"i""d" INTEGER PRIMARY KEY'
		);
		expect(ImportService.createTableQuery("t", columns)).toContain(
			'"a""b" TEXT'
		);
		expect(ImportService.alterTableQuery("t", columns)).toContain(
			'ALTER COLUMN "a""b" TYPE TEXT'
		);
		expect(ImportService.getPrimaryKeysNames(columns)).toBe('"i""d"');
		expect(ImportService.getReplacers(columns)).toBe(
			'"a""b" = EXCLUDED."a""b"'
		);
	});

	test("quotes in column names are escaped in the insert query", async () => {
		await importRows(NAME, [{ 'i"d': 1, [key]: "x" }], {
			primaryKey: 'i"d',
			shouldReplace: true
		});
		const query = await readQuery("insert", NAME);
		expect(query).toContain('("i""d", "a""b")');
		expect(query).toContain(
			'ON CONFLICT ("i""d") DO UPDATE SET "a""b" = EXCLUDED."a""b";'
		);
	});

	test("table names are quoted in every query", async () => {
		const name = "jtp_test-unit; x";
		await importRows(name, [{ id: 1 }], { action: "createAndInsert" });
		await importRows(name, [{ id: 1 }], { action: "alter" });
		expect(await readQuery("create", name)).toStartWith(
			`${HEADER}CREATE TABLE IF NOT EXISTS "${name}"`
		);
		expect(await readQuery("insert", name)).toStartWith(
			`${HEADER}INSERT INTO "${name}"(`
		);
		expect(await readQuery("alter", name)).toStartWith(
			`${HEADER}ALTER TABLE IF EXISTS "${name}"`
		);
	});

	test("quotes in table names are escaped", () => {
		expect(ImportService.createTableQuery('t"t', columns)).toContain(
			'"t""t"'
		);
		expect(ImportService.alterTableQuery('t"t', columns)).toContain(
			'"t""t"'
		);
	});

	test("table names are lower case, and the saved files keep the file name", async () => {
		await importRows("JTP_Test_Mixed", [{ id: 1, camelCase: 1 }]);
		const query = await readQuery("create", "JTP_Test_Mixed");
		expect(query).toContain('"jtp_test_mixed"');
		expect(query).toContain('"camelCase"');
	});

	test("names PostgreSQL cannot store are refused", async () => {
		for (const bad of ["a\u0000b", "a\ud800b"])
			await expect(
				importRows(NAME, [{ id: 1, [bad]: 1 }])
			).rejects.toThrow("cannot be stored");
	});
});

describe("values", () => {
	const literal = (value: unknown, type: Column["type"]) =>
		ImportService.getRowColumnValue(
			{ key: value },
			new Column({ key: "key", type })
		)?.trim();

	test("text keeps its quotes and backslashes", () => {
		expect(literal('say "hi"', "TEXT")).toBe(`'say "hi"'`);
		expect(literal("it's", "TEXT")).toBe("'it''s'");
		expect(literal("a\\'b", "TEXT")).toBe("E'a\\\\''b'");
	});

	test("JSON is escaped whether or not backslashes are special", () => {
		expect(literal({ a: `"'\\` }, "JSONB")).toBe(
			`E'{"a":"\\\\"''\\\\\\\\"}'`
		);
	});

	test("decimals are quoted, so an INTEGER column refuses them instead of rounding", () => {
		expect(literal(1.5, "NUMERIC")).toBe("'1.5'");
		expect(literal(2, "NUMERIC")).toBe("2");
	});

	test("null and a missing key become NULL", () => {
		const column = new Column({ key: "constructor", type: "JSONB" });
		expect(literal(null, "TEXT")?.toUpperCase()).toBe("NULL");
		expect(ImportService.getRowColumnValue({}, column)?.toUpperCase()).toBe(
			"NULL"
		);
	});

	test("text PostgreSQL cannot store is refused", () => {
		for (const bad of ["a\u0000b", "a\ud800b"])
			expect(() => literal(bad, "TEXT")).toThrow("cannot be stored");
		expect(literal("😀", "TEXT")).toBe("E'\\U0001f600'");
		expect(() => literal({ child: ["\u0000"] }, "JSONB")).toThrow(
			"cannot be stored"
		);
		expect(() => literal({ "\ud800": 1 }, "JSONB")).toThrow(
			"cannot be stored"
		);
	});

	test("a number or boolean in a text column is refused", () => {
		expect(() => literal(0, "TEXT")).toThrow("DIFFERING TYPES");
		expect(() => literal(false, "TEXT")).toThrow("DIFFERING TYPES");
	});
});

describe("detected types", () => {
	test("numbers get the smallest type that holds every value", async () => {
		expect(
			await createdColumns([
				{ int: 1, big: 1, dec: 1, mix: 3000000000 },
				{ int: -2147483648, big: 2147483648, dec: 0.1, mix: 1.5 },
				{ int: 2147483647, big: 0, dec: 2, mix: 1 }
			])
		).toEqual([
			'"int" INTEGER',
			'"big" BIGINT',
			'"dec" NUMERIC',
			'"mix" NUMERIC'
		]);
	});

	test("numbers that JavaScript cannot read exactly are refused", async () => {
		for (const bad of ["9007199254740993", "-9007199254740993", "1e999"])
			await expect(
				importRows(NAME, `[{"id":1,"n":${bad}}]`)
			).rejects.toThrow("cannot be read exactly");
	});

	test("columns with only empty values are kept", async () => {
		expect(
			await createdColumns([
				{
					id: 0,
					no: false,
					zero: 0,
					empty: "",
					none: null,
					some: null
				},
				{ id: 1, no: null, zero: 0, empty: "", none: null, some: 0 }
			])
		).toEqual([
			'"id" INTEGER PRIMARY KEY',
			'"no" BOOLEAN',
			'"zero" INTEGER',
			'"empty" TEXT',
			'"none" TEXT',
			'"some" INTEGER'
		]);
	});

	test("empty values do not change the type given by the other rows", async () => {
		expect(
			await createdColumns([
				{ json: "", date: null, text: "" },
				{ json: false, date: "2026-01-15T09:30:00Z", text: "x" },
				{ json: { a: 1 }, date: null, text: null }
			])
		).toEqual(['"json" JSONB', '"date" TIMESTAMPTZ', '"text" TEXT']);
	});

	test("different types in one column are refused", async () => {
		for (const [a, b] of [
			[1, "x"],
			[0, ""],
			[{}, 1]
		])
			await expect(importRows(NAME, [{ a }, { a: b }])).rejects.toThrow(
				"DIFFERING TYPES"
			);
	});

	test("ignored columns stay out", async () => {
		await importRows(NAME, [{ id: 1, none: null, x: 1.5 }], {
			ignoreColumns: ["none", "x"]
		});
		expect(await readQuery("create", NAME)).not.toMatch(/none|"x"/);
		expect(await readQuery("insert", NAME)).not.toMatch(/none|"x"/);
	});

	test("alter without a connection leaves columns with only empty values alone", async () => {
		await importRows(NAME, [{ id: 1, none: null, zero: 0 }], {
			action: "alter"
		});
		expect(await readQuery("alter", NAME)).toBe(
			`${HEADER}ALTER TABLE IF EXISTS "${NAME}"\n\tALTER COLUMN "id" TYPE INTEGER;
`
		);
	});
});

describe("saved files", () => {
	test("a handled error writes ROLLBACK after the last successful statement", async () => {
		const chunks: string[] = [];
		await expect(
			writeScript(
				async (chunk) => {
					chunks.push(chunk);
				},
				async (write) => {
					await write("SELECT 1;\n");
					throw new Error("write failed");
				}
			)
		).rejects.toThrow("write failed");
		expect(chunks.join("")).toBe(`${HEADER}BEGIN;\nSELECT 1;\nROLLBACK;\n`);
	});

	test("smaller imports remove only unchanged generated chunks of the same table", async () => {
		const rows = Array.from({ length: 20_001 }, (_, index) => ({
			id: index + 1
		}));
		const otherTable = `${NAME}_2`;
		await importRows(NAME, rows);
		await importRows(otherTable, rows.slice(0, 1));

		const edited = `${await readQuery("insert", NAME, 3)}-- local edit\n`;
		const renamed = await readQuery("insert", NAME, 2);
		const manual = `${HEADER}SELECT 1;\n`;
		const other = await readQuery("insert", otherTable);
		await Bun.write(queryPath("insert", NAME, 3), edited);
		await Bun.write(queryPath("insert", NAME, 4), renamed);
		await Bun.write(queryPath("insert", NAME, 5), manual);

		await importRows(NAME, [{ id: 2 }], { action: "create" });
		expect(await Bun.file(queryPath("insert", NAME, 2)).exists()).toBe(
			true
		);
		await importRows(NAME, [{ id: 2 }]);
		expect(await readQuery("insert", NAME)).toContain("VALUES (2)");
		expect(await Bun.file(queryPath("insert", NAME, 2)).exists()).toBe(
			false
		);
		expect(await readQuery("insert", NAME, 3)).toBe(edited);
		expect(await readQuery("insert", NAME, 4)).toBe(renamed);
		expect(await readQuery("insert", NAME, 5)).toBe(manual);
		expect(await readQuery("insert", otherTable)).toBe(other);

		await importRows(NAME, [], { action: "insert" });
		expect(await Bun.file(queryPath("insert", NAME)).exists()).toBe(false);
	});

	test("every file declares its encoding on the first line", async () => {
		const rows = Array.from({ length: 10_001 }, (_, i) => ({ id: i + 1 }));
		await importRows(NAME, rows);
		await importRows(NAME, rows, { action: "alter" });
		for (const query of [
			await readQuery("create", NAME),
			await readQuery("alter", NAME),
			await readQuery("insert", NAME, 1),
			await readQuery("insert", NAME, 2)
		])
			expect(query).toStartWith(HEADER);

		// an alter with nothing to change
		await importRows(NAME, [{ none: null }], { action: "alter" });
		expect(await readQuery("alter", NAME)).toStartWith(HEADER);
	});

	test("control characters in names and values are written as escapes", async () => {
		const text = "a\r\nb\tc\u001ad\u007fe\rf";
		const rows = [{ id: 1, [text]: text, json: { [text]: text } }];
		await importRows(NAME, rows);
		await importRows(NAME, rows, { action: "alter" });
		for (const query of [
			await readQuery("create", NAME),
			await readQuery("alter", NAME),
			await readQuery("insert", NAME)
		]) {
			expect(query).not.toMatch(/[\r\u001a\u007f]/);
			expect(query).not.toContain("\nb");
		}
	});
});
