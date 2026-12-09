import { Pool } from "pg";

export class DatabaseService {
	private readonly connection: Pool;

	constructor(connString: string) {
		this.connection = new Pool({
			connectionString: connString
		});
	}

	async query(query: string) {
		const client = await this.connection.connect();
		try {
			return await client.query(query);
		} finally {
			client.release();
		}
	}

	/**
	 * Maps the column names of the table to their types.
	 * `to_regclass` finds the table through the search path, like the queries that use it.
	 */
	async getTableColumns(tableName: string): Promise<Map<string, string>> {
		const client = await this.connection.connect();
		try {
			const result = await client.query(
				`SELECT c.column_name, c.data_type
				FROM information_schema.columns c
				JOIN pg_catalog.pg_namespace n ON n.nspname = c.table_schema
				JOIN pg_catalog.pg_class t ON t.relnamespace = n.oid AND t.relname = c.table_name
				WHERE t.oid = to_regclass($1)`,
				[client.escapeIdentifier(tableName)]
			);
			return new Map(
				result.rows.map(
					(row: { column_name: string; data_type: string }) => [
						row.column_name,
						row.data_type
					]
				)
			);
		} finally {
			client.release();
		}
	}

	close() {
		return this.connection.end();
	}
}
