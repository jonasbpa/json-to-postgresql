export type ImportConfig = {
	/**
	 * Path(s) of the file(s) to be imported, relative to __dirname.
	 * You can use absolute paths (i.e., `collections/table.json`), globs (i.e., `collections/*.json`) or directories (i.e., `collections/`)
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
	 * This will not remove nor create any other columns, only update the existing ones.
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
	 * Only used when `action` is set to either insert or alterAndInsert.
	 * Whenever the flag is set, this value is true. Otherwise, it defaults to false.
	 * Usage: -r or --replace
	 * Default: false
	 */
	shouldReplace?: boolean;

	/**
	 * Defines the column supposed to be set as the primary key in the table.
	 * Only used when `action` is set to either create or createAndInsert.
	 * Usage: -p or --primary
	 * Default: id
	 */
	primaryKey: string;

	/**
	 * Defines the connection to use to execute the queries after generating them.
	 * Should only use this if you want to execute the queries automatically into the database you wish.
	 * When this is left empty, the application will only create the queries and store them inside the queries/ folder
	 * Usage: -c or --connection
	 * Example: postgresql://username:password@host:port/database
	 */
	connString?: string;
};
