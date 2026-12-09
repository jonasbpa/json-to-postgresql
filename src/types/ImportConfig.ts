export type ImportConfig = {
	/**
	 * Absolute paths or paths relative to the current working directory.
	 * You can use files (i.e., `collections/table.json`), globs (i.e., `collections/*.json`) or directories (i.e., `collections/`)
	 * This is populated by the CLI arguments (which are separated by spaces).
	 */
	filePath: Array<string>;

	/**
	 * Columns to be ignored from the JSON objects while auto-detecting.
	 * This will stop any listed columns from being listed upon any of the actions executed.
	 * Separated by commas.
	 * Usage: -i or --ignore
	 */
	ignoreColumns?: Array<string>;

	/**
	 * Defines the action that will be executed in the database.
	 * IMPORTANT: When using `alter`, the alterations can only be made to the auto-detected columns.
	 * With a connection, detected columns that the table does not have are added. Columns are never removed.
	 * Usage: -a or --action
	 * Default: createAndInsert
	 */
	action?:
		| "create"
		| "alter"
		| "insert"
		| "createAndInsert"
		| "alterAndInsert";

	/**
	 * If set to true, will replace all occurrences of data that already exist in the table.
	 * Used by every action that inserts rows.
	 * Whenever the flag is set, this value is true. Otherwise, it defaults to false.
	 * Usage: -r or --replace
	 * Default: false
	 */
	shouldReplace?: boolean;

	/**
	 * Defines the column supposed to be set as the primary key in the table.
	 * Actions that insert rows also use it to find the rows that already exist.
	 * Usage: -p or --primary
	 * Default: id
	 */
	primaryKey: string;

	/**
	 * Defines the connection to use to execute the queries after generating them.
	 * Should only use this if you want to execute the queries automatically into the database you wish.
	 * Without a connection, the application generates SQL without executing it.
	 * Usage: -c or --connection
	 * Example: postgresql://username:password@host:port/database
	 */
	connString?: string;

	/** Writes one complete SQL script to this file. */
	outputFile?: string;

	/** Saves individual SQL files under create/, alter/ and insert/. */
	outDir?: string;
};
