import path from "path";
import { readdir, rm } from "node:fs/promises";
import { ImportService } from "@src/services/ImportService";
import { ImportConfig } from "@src/types/ImportConfig";

const root = path.join(__dirname, "..");
const directories = [
	"collections",
	"queries/create",
	"queries/alter",
	"queries/insert"
];

/** Every file the tests write starts with this, so cleanup leaves other files alone. */
export const PREFIX = "jtp_test";

/** Saves the rows as a collection and imports it. Pass a string to control the exact JSON text. */
export async function importRows(
	name: string,
	rows: Array<object> | string,
	config: Partial<ImportConfig> = {}
) {
	if (!name.toLowerCase().startsWith(PREFIX))
		throw new Error(`Test files must start with ${PREFIX}: ${name}`);

	await Bun.write(
		path.join(root, `collections/${name}.json`),
		typeof rows === "string" ? rows : JSON.stringify(rows)
	);
	await new ImportService({
		filePath: [`collections/${name}.json`],
		action: "createAndInsert",
		primaryKey: "id",
		outDir: path.join(root, "queries"),
		...config
	}).exec();
}

/** Where the import saves a query. Inserts are numbered, one file per 10,000 rows. */
export const queryPath = (
	action: "create" | "alter" | "insert",
	name: string,
	chunk = 1
) =>
	path.join(
		root,
		`queries/${action}/${name}${action === "insert" ? `_${chunk}` : ""}.sql`
	);

export const readQuery = (...args: Parameters<typeof queryPath>) =>
	Bun.file(queryPath(...args)).text();

export async function removeTestFiles() {
	for (const directory of directories) {
		for (const file of await readdir(path.join(root, directory))) {
			if (file.toLowerCase().startsWith(PREFIX))
				await rm(path.join(root, directory, file));
		}
	}
}
