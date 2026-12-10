import { lstat, readdir, readFile, unlink } from "node:fs/promises";
import path from "node:path";

const INSERT_MARKER = "-- json-to-postgresql insert sha256:";

/** Bind the marker to the file name and contents so cleanup leaves renamed or edited files alone. */
export function markInsertFile(fileName: string, sql: string): string {
	const digest = Bun.CryptoHasher.hash(
		"sha256",
		`${fileName}\0${sql}`,
		"hex"
	);
	return `${sql}${INSERT_MARKER}${digest}\n`;
}

export async function removeStaleInsertFiles(
	queriesPath: string,
	tableFileName: string,
	chunkCount: number
) {
	const directory = path.join(queriesPath, "insert");
	const prefix = `${tableFileName}_`;
	try {
		// Never clean up through a linked output directory or remove a linked file.
		if (
			!(await lstat(queriesPath)).isDirectory() ||
			!(await lstat(directory)).isDirectory()
		)
			return;

		for (const entry of await readdir(directory, { withFileTypes: true })) {
			if (!entry.isFile() || !entry.name.startsWith(prefix)) continue;
			const suffix = entry.name.slice(prefix.length);
			const chunk = /^([1-9]\d*)\.sql$/.exec(suffix);
			if (!chunk || Number(chunk[1]) <= chunkCount) continue;

			const filePath = path.join(directory, entry.name);
			const bytes = await readFile(filePath);
			const contents = bytes.toString("utf8");
			const markerStart =
				contents.lastIndexOf("\n", contents.length - 2) + 1;
			if (!contents.startsWith(INSERT_MARKER, markerStart)) continue;
			const marked = markInsertFile(
				entry.name,
				contents.slice(0, markerStart)
			);
			if (bytes.equals(Buffer.from(marked))) await unlink(filePath);
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
}
