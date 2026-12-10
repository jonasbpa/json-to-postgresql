import { Client } from "pg";

/**
 * The first line of every script. Escapes keep SQL ASCII even if this setting is rolled back.
 */
export const FILE_HEADER = "SET client_encoding = 'UTF8';\n";

/**
 * Escape control characters and non-ASCII code points so a different client encoding cannot
 * change SQL token boundaries.
 */
const NON_PRINTABLE_ASCII = /[^\x20-\x7e]/gu;
const hex = (codePoint: number, width: number) =>
	codePoint.toString(16).padStart(width, "0");

/** Quotes a table or column name, so that nothing in it can be read as SQL. */
export const quoteIdentifier = (name: string): string => {
	const quoted = Client.prototype.escapeIdentifier(assertStorable(name));
	if (name.search(NON_PRINTABLE_ASCII) < 0) return quoted;
	return (
		"U&" +
		quoted
			.replace(/\\/g, "\\\\")
			.replace(NON_PRINTABLE_ASCII, (character) => {
				const codePoint = character.codePointAt(0)!;
				return codePoint <= 0xffff
					? `\\${hex(codePoint, 4)}`
					: `\\+${hex(codePoint, 6)}`;
			})
	);
};

/** Quotes a text value. The result is the same with any `standard_conforming_strings` setting. */
export const quoteLiteral = (value: string): string => {
	const quoted = Client.prototype
		.escapeLiteral(assertStorable(value))
		.trimStart();
	if (value.search(NON_PRINTABLE_ASCII) < 0) return quoted;
	return (
		(quoted.startsWith("E") ? "" : "E") +
		quoted.replace(NON_PRINTABLE_ASCII, (character) => {
			if (character === "\n") return "\\n";
			const codePoint = character.codePointAt(0)!;
			return codePoint <= 0xffff
				? `\\u${hex(codePoint, 4)}`
				: `\\U${hex(codePoint, 8)}`;
		})
	);
};

export function quoteJson(value: unknown): string {
	return quoteLiteral(
		JSON.stringify(value, (key, member) => {
			assertStorable(key);
			return typeof member === "string" ? assertStorable(member) : member;
		})
	);
}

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
