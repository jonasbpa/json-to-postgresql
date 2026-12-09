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

	async getTableColumns(tableName: string): Promise<string[]> {
		const client = await this.connection.connect();
		try {
			const result = await client.query(
				`SELECT column_name FROM information_schema.columns WHERE table_name = $1 AND table_schema = 'public'`,
				[tableName]
			);
			return result.rows.map(
				(row: { column_name: string }) => row.column_name
			);
		} finally {
			client.release();
		}
	}

	close() {
		return this.connection.end();
	}
}
