import path from "path";
import { readdir } from "node:fs/promises";
import { Column } from "@src/types/Column";
import { ImportConfig } from "@src/types/ImportConfig";
import { DatabaseService } from "@src/services/DatabaseService";
import { quoteIdentifier, quoteLiteral } from "@src/services/sql";
import { BunFile, Glob } from "bun";

export class ImportService {
	private readonly databaseService?: DatabaseService;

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
		if (existingColumns.length === 0) {
			console.warn(
				`Warning: Table "${tableName}" has no columns or does not exist. Using all detected columns.`
			);
			return columns;
		}

		const filtered = columns.filter((col) =>
			existingColumns.includes(col.key)
		);
		const ignored = columns.filter(
			(col) => !existingColumns.includes(col.key)
		);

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
			const rootPath = path.join(__dirname, "../../");

			if (filePath.includes("*")) {
				const glob = new Glob(filePath);
				for await (const found of glob.scan(rootPath)) {
					const file = Bun.file(path.join(rootPath, found));
					if (
						!(await file.exists()) ||
						!file.type.includes("application/json")
					)
						continue;
					files.push(file);
				}
				continue;
			}

			const fullPath = path.join(rootPath, filePath);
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

	private createTable = async (
		fileName: string,
		tableName: string,
		columns: Array<Column>
	) => {
		const query = ImportService.createTableQuery(tableName, columns);
		await Bun.write(
			path.join(__dirname, `../../queries/create/${fileName}.sql`),
			query
		);
		if (this.databaseService) await this.databaseService.query(query);
	};

	private alterTable = async (
		fileName: string,
		tableName: string,
		columns: Array<Column>
	) => {
		const existingColumnNames = this.databaseService
			? await this.databaseService.getTableColumns(tableName)
			: [];
		const query = ImportService.alterTableQuery(
			tableName,
			columns,
			existingColumnNames
		);
		await Bun.write(
			path.join(__dirname, `../../queries/alter/${fileName}.sql`),
			query
		);
		if (this.databaseService) await this.databaseService.query(query);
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
		await Bun.write(
			path.join(
				__dirname,
				`../../queries/insert/${fileName}_${chunkIndex}.sql`
			),
			query
		);
		if (this.databaseService) await this.databaseService.query(query);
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

	static alterTableQuery = (
		tableName: string,
		columns: Array<Column>,
		existingColumnNames: string[] = []
	) => {
		const parts: string[] =
			existingColumnNames.length > 0
				? [
						...columns
							.filter((col) =>
								existingColumnNames.includes(col.key)
							)
							.map((col) => col.getReplaceString),
						...columns
							.filter(
								(col) => !existingColumnNames.includes(col.key)
							)
							.map(
								(col) =>
									`ADD COLUMN ${col.quotedKey} ${col.type}`
							)
					]
				: columns.map((col) => col.getReplaceString);

		return `ALTER TABLE IF EXISTS ${quoteIdentifier(tableName)}\n\t${parts.join(",\n\t")};`;
	};

	private generateColumns = (content: Array<object>): Array<Column> => {
		const columns: Array<Column> = [];

		// searches for types in ALL elements
		for (let i = 0; i < content.length; i++) {
			if (!content[i]) continue;

			for (const [key, value] of Object.entries(content[i])) {
				const column = new Column({
					key,
					primary: this.checkColumnPrimary(key),
					type: "NULL"
				});
				if (value === null || !value) continue;

				if (this.config.ignoreColumns?.includes(column.key)) continue;

				if (typeof value === "number") {
					column.type = "INTEGER";
				} else if (typeof value === "string") {
					if (
						!new RegExp(
							/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?$/
						).test(value)
					) {
						column.type = "TEXT";
						column.size = value.length;
					} else {
						column.type = "TIMESTAMPTZ";
					}
				} else if (typeof value === "boolean") {
					column.type = "BOOLEAN";
				} else if (typeof value === "object") {
					column.type = "JSONB";
				}
				if (column.type === "NULL")
					throw new Error(`NULL TYPE: ${JSON.stringify(content[i])}`);
				const foundColumn = columns.find((x) => x.key == key);
				if (foundColumn) {
					if (
						foundColumn.type === "TEXT" &&
						column.size! > foundColumn.size!
					) {
						foundColumn.size = column.size;
					} else if (foundColumn.type !== column.type) {
						throw new Error(
							`DIFFERING TYPES FROM KEY ${key}: ${foundColumn.type} & ${column.type} -> ${JSON.stringify(content[i])}`
						);
					}
				} else {
					columns.push(column);
				}
			}
		}

		return columns;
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
		return String(value);
	};

	private checkColumnPrimary = (columnName: string): boolean =>
		this.config.primaryKey === columnName;
}
