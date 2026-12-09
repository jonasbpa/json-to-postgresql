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
		...config
	}).exec();
}

export const readQuery = (
	action: "create" | "alter" | "insert",
	name: string
) =>
	Bun.file(
		path.join(
			root,
			`queries/${action}/${name}${action === "insert" ? "_1" : ""}.sql`
		)
	).text();

export async function removeTestFiles() {
	for (const directory of directories) {
		for (const file of await readdir(path.join(root, directory))) {
			if (file.toLowerCase().startsWith(PREFIX))
				await rm(path.join(root, directory, file));
		}
	}
}
