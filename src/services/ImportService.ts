import path from "path";
import { mkdir, readdir } from "node:fs/promises";
import { BunFile, Glob } from "bun";
import { Column, ColumnType } from "../types/Column";
import { ImportConfig } from "../types/ImportConfig";
import { DatabaseService } from "./DatabaseService";
import { markInsertFile, removeStaleInsertFiles } from "./insertFiles";
import {
	protectInputs,
	validateOutputDirectory,
	writeFileAtomically,
	writeScript,
	writeScriptFile,
	writeStdout,
	type ValidateOutput
} from "./output";
import { FILE_HEADER, quoteIdentifier, quoteJson, quoteLiteral } from "./sql";

/** Number types from narrow to wide. A column is only ever changed to a wider one. */
const NUMBER_TYPES = [
	"smallint",
	"integer",
	"bigint",
	"numeric",
	"real",
	"double precision"
];
const numberRank = (type: string) => NUMBER_TYPES.indexOf(type.toLowerCase());
const CHUNK_SIZE = 10_000;
const insertPath = (fileName: string, chunk: number) =>
	`insert/${fileName}_${chunk}.sql`;

type Input = {
	sourcePath: string;
	fileName: string;
	tableName: string;
	content: object[];
	columns: Column[];
	createPath?: string;
	alterPath?: string;
	insertCount: number;
};

export class ImportService {
	private readonly databaseService?: DatabaseService;
	private readonly cwd = process.cwd();

	constructor(private readonly config: ImportConfig) {
		if (config.connString)
			this.databaseService = new DatabaseService(config.connString);
	}

	async exec() {
		try {
			const inputs = await this.prepareInputs();
			const { outDir, outputFile } = this.config;
			if (this.config.action === "insert" && !this.databaseService)
				console.warn(
					"Warning: No connection string provided. Using all detected columns for inserts."
				);

			if (outDir) {
				const directory = path.resolve(this.cwd, outDir);
				const validate = await protectInputs(
					inputs.map((input) => input.sourcePath)
				);
				await this.validateBatch(directory, inputs, validate);
				if (!this.databaseService) await this.preflightQueries(inputs);
				await this.importFiles(inputs, undefined, {
					directory,
					validate
				});
			} else if (outputFile) {
				const destination = path.resolve(this.cwd, outputFile);
				const validate = await protectInputs(
					inputs.map((input) => input.sourcePath)
				);
				await validate(destination);
				if (!this.databaseService) await this.preflightQueries(inputs);
				await writeScriptFile(destination, validate, (write) =>
					this.importFiles(inputs, write)
				);
			} else if (this.databaseService) {
				await this.importFiles(inputs);
			} else {
				await this.preflightQueries(inputs);
				await writeScript(writeStdout, (write) =>
					this.importFiles(inputs, write)
				);
			}
		} finally {
			await this.databaseService?.close();
		}
	}

	private async prepareInputs(): Promise<Input[]> {
		const inputs: Input[] = [];
		for (const file of await this.getAllFiles()) {
			const sourcePath = file.name!;
			const fileName = path.parse(sourcePath).name;
			const tableName = ImportService.getTableName(fileName);
			const content: unknown = await file.json();
			if (
				!Array.isArray(content) ||
				content.some(
					(row) =>
						!row || typeof row !== "object" || Array.isArray(row)
				)
			)
				throw new Error(
					`${JSON.stringify(fileName)}: expected an array of objects.`
				);
			inputs.push({
				sourcePath,
				fileName,
				tableName,
				content,
				columns: this.generateColumns(content),
				createPath: this.config.action?.startsWith("create")
					? `create/${fileName}.sql`
					: undefined,
				alterPath: this.config.action?.startsWith("alter")
					? `alter/${fileName}.sql`
					: undefined,
				insertCount: this.shouldInsert
					? Math.ceil(content.length / CHUNK_SIZE)
					: 0
			});
		}
		if (inputs.length === 0)
			throw new Error("No JSON files matched the input paths.");
		return inputs;
	}

	private get shouldInsert() {
		return (
			this.config.action === "insert" ||
			this.config.action?.endsWith("Insert")
		);
	}

	private async preflightQueries(inputs: Input[]) {
		// Reuse the parsed inputs and discard each query; the whole output never accumulates.
		for (const input of inputs)
			for await (const query of this.queries(input)) void query;
	}

	private async validateBatch(
		directory: string,
		inputs: Input[],
		validate: ValidateOutput
	) {
		const names = new Map<string, string>();
		for (const { fileName, sourcePath } of inputs) {
			const key = fileName.normalize("NFC").toUpperCase();
			const other = names.get(key);
			if (other)
				throw new Error(
					`Inputs ${JSON.stringify(other)} and ${JSON.stringify(sourcePath)} use the same batch output name.`
				);
			names.set(key, sourcePath);
		}

		await validateOutputDirectory(directory);
		if (this.shouldInsert)
			await validateOutputDirectory(path.join(directory, "insert"));
		for (const { fileName, createPath, alterPath, insertCount } of inputs) {
			for (const filePath of [createPath, alterPath]) {
				if (!filePath) continue;
				const destination = path.join(directory, filePath);
				await validateOutputDirectory(path.dirname(destination));
				await validate(destination);
			}
			for (let chunk = 1; chunk <= insertCount; chunk++)
				await validate(
					path.join(directory, insertPath(fileName, chunk))
				);
		}
	}

	private async importFiles(
		inputs: Input[],
		write?: (sql: string) => Promise<void>,
		batch?: { directory: string; validate: ValidateOutput }
	) {
		for (const input of inputs) {
			for await (const { filePath, query } of this.queries(input)) {
				if (batch) {
					const sql = `${FILE_HEADER}${query}\n`;
					const contents = filePath.startsWith("insert/")
						? markInsertFile(path.basename(filePath), sql)
						: sql;
					const destination = path.join(batch.directory, filePath);
					const directory = path.dirname(destination);
					await validateOutputDirectory(directory);
					await mkdir(directory, { recursive: true });
					await writeFileAtomically(
						destination,
						batch.validate,
						(save) => save(contents)
					);
				}
				if (write) await write(`${query}\n`);
				if (this.databaseService)
					await this.databaseService.query(query);
			}
			if (batch && this.shouldInsert)
				await removeStaleInsertFiles(
					batch.directory,
					input.fileName,
					input.insertCount
				);
		}
	}

	private async *queries({
		fileName,
		tableName,
		columns,
		content,
		createPath,
		alterPath,
		insertCount
	}: Input) {
		if (createPath)
			yield {
				filePath: createPath,
				query: ImportService.createTableQuery(tableName, columns)
			};
		if (alterPath) {
			const existingColumns =
				await this.databaseService?.getTableColumns(tableName);
			yield {
				filePath: alterPath,
				query: ImportService.alterTableQuery(
					tableName,
					columns,
					existingColumns
				)
			};
		}
		if (insertCount === 0) return;

		// For pure insert (no create/alter), filter to only columns that exist in the DB.
		const insertColumns =
			this.config.action === "insert"
				? await this.filterToExistingColumns(tableName, columns)
				: columns;
		const keys = ImportService.getPrimaryKeysNames(insertColumns);
		if (!keys)
			throw new Error(
				`${JSON.stringify(fileName)}: cannot insert without primary key column ${JSON.stringify(this.config.primaryKey)}.`
			);
		const replacements =
			this.config.shouldReplace &&
			ImportService.getReplacers(insertColumns);
		for (let chunkIndex = 1; chunkIndex <= insertCount; chunkIndex++) {
			const offset = (chunkIndex - 1) * CHUNK_SIZE;
			const chunk = content.slice(offset, offset + CHUNK_SIZE);
			yield {
				filePath: insertPath(fileName, chunkIndex),
				query:
					`INSERT INTO ${quoteIdentifier(tableName)}(${insertColumns.map((x) => x.quotedKey).join(", ")}) ` +
					`VALUES ${this.getInsertsFromContent(chunk, insertColumns)}\n` +
					`ON CONFLICT (${keys}) ${replacements ? `DO UPDATE SET ${replacements}` : "DO NOTHING"};`
			};
		}
	}

	private filterToExistingColumns = async (
		tableName: string,
		columns: Array<Column>
	): Promise<Array<Column>> => {
		if (!this.databaseService) return columns;

		const existingColumns =
			await this.databaseService.getTableColumns(tableName);
		if (existingColumns.size === 0) {
			console.warn(
				`Warning: Table "${tableName}" has no columns or does not exist. Using all detected columns.`
			);
			return columns;
		}

		const filtered = columns.filter((col) => existingColumns.has(col.key));
		const ignored = columns.filter((col) => !existingColumns.has(col.key));

		if (ignored.length > 0) {
			console.warn(
				`Ignoring columns not found in table "${tableName}": ${ignored.map((c) => c.key).join(", ")}`
			);
		}

		return filtered;
	};

	private async getAllFiles(): Promise<BunFile[]> {
		const files: BunFile[] = [];

		for (const filePath of this.config.filePath) {
			if (filePath.trim() === "")
				throw new Error("Input paths must be non-blank.");
			const before = files.length;
			if (filePath.includes("*")) {
				const pattern =
					path.sep === "\\" ? filePath.replace(/\\/g, "/") : filePath;
				for await (const found of new Glob(pattern).scan({
					cwd: this.cwd,
					absolute: true
				})) {
					const file = Bun.file(found);
					if (
						!(await file.exists()) ||
						!file.type.includes("application/json")
					)
						continue;
					files.push(file);
				}
				if (files.length === before)
					throw new Error(
						`No JSON files matched ${JSON.stringify(filePath)}.`
					);
				continue;
			}

			const fullPath = path.resolve(this.cwd, filePath);
			const file = Bun.file(fullPath);
			const stat = await file.stat();
			if (stat.isDirectory()) {
				for (const found of await readdir(fullPath)) {
					const file = Bun.file(path.join(fullPath, found));
					if (
						!(await file.exists()) ||
						!file.type.includes("application/json")
					) {
						continue;
					}
					files.push(file);
				}
				if (files.length === before)
					throw new Error(
						`No JSON files found in ${JSON.stringify(filePath)}.`
					);
				continue;
			}
			if (!stat.isFile() || !file.type.includes("application/json"))
				throw new Error(
					`Input must be a JSON file: ${JSON.stringify(filePath)}.`
				);
			files.push(file);
		}

		return files;
	}

	/**
	 * Table names are quoted, but stay lower case like the unquoted names PostgreSQL folds:
	 * `Users.json` is the table `users`.
	 */
	static getTableName = (fileName: string) =>
		fileName.replace(/[A-Z]/g, (x) => x.toLowerCase());

	static createTableQuery = (tableName: string, columns: Array<Column>) => {
		return `CREATE TABLE IF NOT EXISTS ${quoteIdentifier(tableName)}
				(
					${columns.map((x) => x.getCreateString).join(",\n")}
				) USING HEAP;`;
	};

	/** `existingColumns` maps the column names of the table to their types. */
	static alterTableQuery = (
		tableName: string,
		columns: Array<Column>,
		existingColumns: Map<string, string> = new Map()
	) => {
		const toAdd =
			existingColumns.size > 0
				? columns.filter((col) => !existingColumns.has(col.key))
				: [];
		const toChange = columns.filter(
			(col) =>
				!toAdd.includes(col) &&
				// null, false, 0 and "" say too little to change a type
				!col.onlyEmpty &&
				!ImportService.wouldNarrow(
					existingColumns.get(col.key),
					col.type
				)
		);
		const parts = [
			...toChange.map((col) => col.getReplaceString),
			...toAdd.map((col) => `ADD COLUMN ${col.quotedKey} ${col.type}`)
		];
		if (parts.length === 0) return "-- No columns to change";

		return `ALTER TABLE IF EXISTS ${quoteIdentifier(tableName)}\n\t${parts.join(",\n\t")};`;
	};

	/** Whole numbers in one file must not round the decimals that the table already has. */
	private static wouldNarrow = (
		existingType: string | undefined,
		type: ColumnType
	) =>
		existingType !== undefined &&
		numberRank(type) >= 0 &&
		numberRank(existingType) > numberRank(type);

	private generateColumns = (content: Array<object>): Array<Column> => {
		const keys = new Set<string>();
		for (const row of content)
			for (const key of Object.keys(row || {}))
				if (!this.config.ignoreColumns?.includes(key)) keys.add(key);

		// false, 0 and "" only decide the type of a column that has nothing else
		const types = this.findTypes(content, keys, (value) => !!value);
		const emptyKeys = new Set([...keys].filter((key) => !types.has(key)));
		const emptyTypes = this.findTypes(
			content,
			emptyKeys,
			(value) => value !== null
		);

		return [...keys].map(
			(key) =>
				new Column({
					key,
					// Only null: TEXT, because it accepts any value a later import brings
					type: types.get(key) ?? emptyTypes.get(key) ?? "TEXT",
					primary: this.checkColumnPrimary(key),
					onlyEmpty: emptyKeys.has(key)
				})
		);
	};

	/** Finds one type for each of the keys, from the values in ALL elements that pass the filter. */
	private findTypes = (
		content: Array<object>,
		keys: Set<string>,
		filter: (value: unknown) => boolean
	): Map<string, ColumnType> => {
		const types = new Map<string, ColumnType>();
		if (keys.size === 0) return types;

		for (const row of content) {
			for (const [key, value] of Object.entries(row || {})) {
				if (!keys.has(key) || !filter(value)) continue;

				const type = ImportService.detectType(key, value);
				const merged = ImportService.mergeTypes(types.get(key), type);
				if (!merged)
					throw new Error(
						`DIFFERING TYPES FROM KEY ${key}: ${types.get(key)} & ${type} -> ${JSON.stringify(row)}`
					);
				types.set(key, merged);
			}
		}

		return types;
	};

	private static detectType = (key: string, value: unknown): ColumnType => {
		if (typeof value === "boolean") return "BOOLEAN";
		if (typeof value === "string")
			return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?$/.test(value)
				? "TIMESTAMPTZ"
				: "TEXT";
		if (typeof value !== "number") return "JSONB";

		if (
			!Number.isFinite(value) ||
			Math.abs(value) > Number.MAX_SAFE_INTEGER
		)
			throw new Error(
				`The number in key ${key} is too large and cannot be read exactly (about ${value}). Write it as a string in the JSON file.`
			);
		if (!Number.isInteger(value)) return "NUMERIC";
		return value === (value | 0) ? "INTEGER" : "BIGINT";
	};

	/** The type that holds the values of both, or undefined when there is none. */
	private static mergeTypes = (
		a: ColumnType | undefined,
		b: ColumnType
	): ColumnType | undefined => {
		if (!a || a === b) return b;
		if (numberRank(a) < 0 || numberRank(b) < 0) return undefined;
		return numberRank(a) > numberRank(b) ? a : b;
	};

	private getInsertsFromContent = (content: any, columns: Array<Column>) => {
		return `${content
			.map(
				(row: any) =>
					`(${columns.map((x) => ImportService.getRowColumnValue(row, x)).join(", ")})`
			)
			.join(",\n")}`;
	};

	static getReplacers = (columns: Array<Column>) =>
		columns
			.filter((x) => !x.primary)
			.map((x) => `${x.quotedKey} = EXCLUDED.${x.quotedKey}`)
			.join(", ");

	static getPrimaryKeysNames = (columns: Array<Column>) =>
		columns
			.filter((x) => x.primary)
			.map((x) => x.quotedKey)
			.join(", ");

	static getRowColumnValue = (row: any, column: Column): string => {
		// A key such as "constructor" must not be read from the prototype
		const value = Object.prototype.hasOwnProperty.call(row, column.key)
			? row[column.key]
			: null;
		if (value === null) return "NULL";
		if (column.type === "JSONB") return quoteJson(value);
		if (typeof value === "string") return quoteLiteral(value);
		// PostgreSQL would convert it to text without an error
		if (column.type === "TEXT")
			throw new Error(
				`DIFFERING TYPES FROM KEY ${column.key}: ${column.type} & ${typeof value} -> ${JSON.stringify(row)}`
			);
		// PostgreSQL rounds an unquoted 1.5 to fit an INTEGER column, and refuses a quoted one
		return typeof value === "number" && !Number.isInteger(value)
			? quoteLiteral(String(value))
			: String(value);
	};

	private checkColumnPrimary = (columnName: string): boolean =>
		this.config.primaryKey === columnName;
}
