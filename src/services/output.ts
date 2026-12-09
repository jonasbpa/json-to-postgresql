import { open, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { FILE_HEADER } from "./sql";

type WriteSql = (sql: string) => Promise<void>;

export const writeStdout: WriteSql = (sql) =>
	new Promise((resolve, reject) => {
		// The callback waits for the write, keeping at most one chunk in flight.
		process.stdout.write(sql, (error) =>
			error ? reject(error) : resolve()
		);
	});

export async function writeScript(
	write: WriteSql,
	run: (write: WriteSql) => Promise<void>
) {
	await write(`${FILE_HEADER}BEGIN;\n`);
	try {
		await run(write);
		await write("COMMIT;\n");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EPIPE")
			await write("ROLLBACK;\n").catch(() => {});
		throw error;
	}
}

export async function writeScriptFile(
	filePath: string,
	run: (write: WriteSql) => Promise<void>
) {
	const temporary = path.join(
		path.dirname(filePath),
		`.json-to-postgresql-${randomUUID()}.tmp`
	);
	const file = await open(temporary, "wx");
	try {
		try {
			await writeScript((sql) => file.writeFile(sql), run);
		} finally {
			await file.close();
		}
		await rename(temporary, filePath);
	} finally {
		await rm(temporary, { force: true });
	}
}
