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

	/** Maps the column names of the table to their types. */
	async getTableColumns(tableName: string): Promise<Map<string, string>> {
		const client = await this.connection.connect();
		try {
			const result = await client.query(
				`SELECT column_name, data_type FROM information_schema.columns WHERE table_name = $1 AND table_schema = 'public'`,
				[tableName]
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
