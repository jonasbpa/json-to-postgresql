import { Client } from "pg";

/** Quotes a table or column name, so that nothing in it can be read as SQL. */
export const quoteIdentifier = (name: string): string =>
	Client.prototype.escapeIdentifier(assertStorable(name));

/** Quotes a text value. The result is the same with any `standard_conforming_strings` setting. */
export const quoteLiteral = (value: string): string =>
	Client.prototype.escapeLiteral(assertStorable(value)).trimStart();

/**
 * PostgreSQL text has no NUL character, and UTF-8 has no unpaired surrogates.
 * Sending them would fail with an unclear error or replace the character.
 */
function assertStorable(text: string): string {
	if (text.includes("\0") || /\p{Surrogate}/u.test(text))
		throw new Error(
			`Text with a NUL character or an unpaired surrogate cannot be stored: ${JSON.stringify(text)}`
		);
	return text;
}
