import path from "path";
import { readdir } from "node:fs/promises";
import { Column, ColumnType } from "@src/types/Column";
import { ImportConfig } from "@src/types/ImportConfig";
import { DatabaseService } from "@src/services/DatabaseService";
import {
	markInsertFile,
	removeStaleInsertFiles
} from "@src/services/insertFiles";
import { FILE_HEADER, quoteIdentifier, quoteLiteral } from "@src/services/sql";
import { BunFile, Glob } from "bun";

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

export class ImportService {
	private readonly databaseService?: DatabaseService;
	private readonly cwd = process.cwd();
	private readonly queriesPath = path.join(this.cwd, "queries");

	constructor(private readonly config: ImportConfig) {
		if (config.connString)
			this.databaseService = new DatabaseService(config.connString);
	}

	async exec() {
		try {
			await this.importFiles();
		} finally {
			await this.databaseService?.close();
		}
	}

	private async importFiles() {
		for (const file of await this.getAllFiles()) {
			const fileName = path.parse(file.name!).name;
			const tableName = ImportService.getTableName(fileName);
			const content = await file.json();
			const columns = this.generateColumns(content);

			if (this.config.action?.startsWith("create")) {
				await this.createTable(fileName, tableName, columns);
			}

			if (this.config.action?.startsWith("alter")) {
				await this.alterTable(fileName, tableName, columns);
			}

			if (
				this.config.action === "insert" ||
				this.config.action?.endsWith("Insert")
			) {
				// For pure insert (no create/alter), filter to only columns that exist in the DB
				const insertColumns =
					this.config.action === "insert"
						? await this.filterToExistingColumns(tableName, columns)
						: columns;

				const chunkSize = 10_000;
				for (let i = 0; i < content.length; i += chunkSize) {
					const chunk = content.slice(i, i + chunkSize);
					const chunkIndex = Math.floor(i / chunkSize) + 1;
					await this.insertRows(
						fileName,
						tableName,
						insertColumns,
						chunk,
						chunkIndex
					);
				}
				await removeStaleInsertFiles(
					this.queriesPath,
					fileName,
					Math.ceil(content.length / chunkSize)
				);
			}
		}
	}

	private filterToExistingColumns = async (
		tableName: string,
		columns: Array<Column>
	): Promise<Array<Column>> => {
		if (!this.databaseService) {
			console.warn(
				`Warning: No connection string provided. Cannot detect existing columns for table "${tableName}". Using all detected columns.`
			);
			return columns;
		}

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
			console.log(
				`Ignoring columns not found in table "${tableName}": ${ignored.map((c) => c.key).join(", ")}`
			);
		}

		return filtered;
	};

	private async getAllFiles(): Promise<BunFile[]> {
		const files: BunFile[] = [];

		for (const filePath of this.config.filePath) {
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
				continue;
			}
			if (
				!(await file.exists()) ||
				!stat.isFile() ||
				!file.type.includes("application/json")
			) {
				continue;
			}
			files.push(file);
		}

		return files;
	}

	/** Saves a query under `queries/` and runs it when there is a connection. */
	private saveAndRun = async (filePath: string, query: string) => {
		const sql = `${FILE_HEADER}${query}\n`;
		await Bun.write(
			path.join(this.queriesPath, filePath),
			filePath.startsWith("insert/")
				? markInsertFile(path.basename(filePath), sql)
				: sql
		);
		// The driver always uses UTF-8, so the query does not need the header
		if (this.databaseService) await this.databaseService.query(query);
	};

	private createTable = async (
		fileName: string,
		tableName: string,
		columns: Array<Column>
	) => {
		const query = ImportService.createTableQuery(tableName, columns);
		await this.saveAndRun(`create/${fileName}.sql`, query);
	};

	private alterTable = async (
		fileName: string,
		tableName: string,
		columns: Array<Column>
	) => {
		const existingColumns =
			await this.databaseService?.getTableColumns(tableName);
		const query = ImportService.alterTableQuery(
			tableName,
			columns,
			existingColumns
		);
		await this.saveAndRun(`alter/${fileName}.sql`, query);
	};

	private insertRows = async (
		fileName: string,
		tableName: string,
		columns: Array<Column>,
		content: Array<object>,
		chunkIndex: number
	) => {
		const query =
			`INSERT INTO ${quoteIdentifier(tableName)}(${columns.map((x) => x.quotedKey).join(", ")}) ` +
			`VALUES ${this.getInsertsFromContent(content, columns)}\n` +
			`ON CONFLICT (${ImportService.getPrimaryKeysNames(columns)}) ` +
			(this.config.shouldReplace
				? `DO UPDATE SET ` + ImportService.getReplacers(columns)
				: "DO NOTHING") +
			`;`;
		await this.saveAndRun(`insert/${fileName}_${chunkIndex}.sql`, query);
	};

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
		if (column.type === "JSONB") return quoteLiteral(JSON.stringify(value));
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
