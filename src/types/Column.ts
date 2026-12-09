import { quoteIdentifier } from "@src/services/sql";

export type ColumnType =
	| "INTEGER"
	| "BIGINT"
	| "NUMERIC"
	| "TEXT"
	| "BOOLEAN"
	| "JSONB"
	| "TIMESTAMPTZ";

export interface IColumn {
	key: string;
	type: ColumnType;
	primary?: boolean;
	/** Every value is null, false, 0 or "", so the type is a guess. */
	onlyEmpty?: boolean;
}

export class Column {
	constructor(column: IColumn) {
		this.key = column.key;
		this.type = column.type;
		this.primary = column.primary;
		this.onlyEmpty = column.onlyEmpty;
	}

	key: string;
	type: ColumnType;
	primary?: boolean;
	/** Every value is null, false, 0 or "", so the type is a guess. */
	onlyEmpty?: boolean;

	get quotedKey(): string {
		return quoteIdentifier(this.key);
	}

	get getCreateString(): string {
		return `${this.quotedKey} ${this.type}${this.getPrimary}`;
	}

	get getReplaceString(): string {
		return `ALTER COLUMN ${this.quotedKey} TYPE ${this.type}`;
	}

	get getPrimary(): string {
		return this.primary ? ` PRIMARY KEY` : "";
	}
}
