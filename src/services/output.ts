import { lstat, open, realpath, rename, rm, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { FILE_HEADER } from "./sql";

type WriteSql = (sql: string) => Promise<void>;
export type ValidateOutput = (filePath: string) => Promise<number | undefined>;

async function existingPath(filePath: string) {
	try {
		return await lstat(filePath, { bigint: true });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		return undefined;
	}
}

function validateWindowsPath(filePath: string) {
	if (process.platform !== "win32") return;
	// Windows can reserve names even when lstat reports ENOENT.
	const reserved =
		/^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])$/i;
	const parts = filePath
		.slice(path.parse(filePath).root.length)
		.split(path.sep);
	if (parts.some((part) => /[. ]$/.test(part)))
		throw new Error(
			`Windows SQL output names must not end in a dot or space: ${JSON.stringify(filePath)}.`
		);
	if (
		filePath.startsWith("\\\\.\\") ||
		filePath.startsWith("\\\\?\\") ||
		parts.some(
			(part) =>
				part.includes(":") ||
				reserved.test(part.split(".")[0].trimEnd())
		)
	)
		throw new Error(
			`Cannot save SQL to a Windows device path: ${JSON.stringify(filePath)}.`
		);
}

export async function validateOutputDirectory(directory: string) {
	validateWindowsPath(directory);
	const entry = await existingPath(directory);
	if (entry && !entry.isDirectory())
		throw new Error(
			`Batch output must use a directory without a symbolic link: ${JSON.stringify(directory)}.`
		);
}

export async function protectInputs(inputs: string[]): Promise<ValidateOutput> {
	const names = new Set<string>();
	const identities = new Set<string>();
	for (const input of inputs) {
		const canonical = await realpath(input);
		const { dev, ino } = await stat(canonical, { bigint: true });
		names.add(canonical);
		if (ino) identities.add(`${dev}:${ino}`);
	}

	return async (filePath) => {
		validateWindowsPath(filePath);
		const entry = await existingPath(filePath);
		if (!entry) return;
		if (!entry.isFile())
			throw new Error(
				`SQL output must be a new or existing regular file: ${JSON.stringify(filePath)}.`
			);
		const canonical = await realpath(filePath);
		validateWindowsPath(canonical);
		if (identities.has(`${entry.dev}:${entry.ino}`) || names.has(canonical))
			throw new Error(
				`SQL output would overwrite an input file: ${JSON.stringify(filePath)}.`
			);
		const jsonExtensions = [".json", ".json5", ".map"];
		if (
			[filePath, canonical].some((name) =>
				jsonExtensions.includes(path.extname(name).toLowerCase())
			)
		)
			throw new Error(
				`SQL output would overwrite an existing JSON file: ${JSON.stringify(filePath)}.`
			);
		return Number(entry.mode) & 0o777;
	};
}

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
	validate: ValidateOutput,
	run: (write: WriteSql) => Promise<void>
) {
	await writeFileAtomically(filePath, validate, (write) =>
		writeScript(write, run)
	);
}

export async function writeFileAtomically(
	filePath: string,
	validate: ValidateOutput,
	run: (write: WriteSql) => Promise<void>
) {
	await validate(filePath);
	const temporary = path.join(
		path.dirname(filePath),
		`.json-to-postgresql-${randomUUID()}.tmp`
	);
	const file = await open(temporary, "wx", 0o600);
	try {
		try {
			await run((sql) => file.writeFile(sql));
			const mode = await validate(filePath);
			if (mode !== undefined && process.platform !== "win32")
				await file.chmod(mode);
		} finally {
			await file.close();
		}
		await rename(temporary, filePath);
	} finally {
		await rm(temporary, { force: true });
	}
}
