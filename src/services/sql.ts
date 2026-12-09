import { Client } from "pg";

/**
 * The first line of every saved file. The quoting below is only right when the file is read as
 * UTF-8, and psql takes its encoding from the environment unless the file declares one.
 * It needs its own line: psql applies it to the lines that come after.
 */
export const FILE_HEADER = "SET client_encoding = 'UTF8';\n";

/**
 * Line breaks and other control characters are written as escapes, because editors, Git and
 * Windows tools can change them in a saved file.
 */
const CONTROL_CHARACTERS = /[\u0001-\u001f\u007f]/g;
const toHex = (character: string) =>
	character.charCodeAt(0).toString(16).padStart(4, "0");

/** Quotes a table or column name, so that nothing in it can be read as SQL. */
export const quoteIdentifier = (name: string): string => {
	const quoted = Client.prototype.escapeIdentifier(assertStorable(name));
	if (name.search(CONTROL_CHARACTERS) < 0) return quoted;
	return (
		"U&" +
		quoted
			.replace(/\\/g, "\\\\")
			.replace(CONTROL_CHARACTERS, (x) => `\\${toHex(x)}`)
	);
};

/** Quotes a text value. The result is the same with any `standard_conforming_strings` setting. */
export const quoteLiteral = (value: string): string => {
	const quoted = Client.prototype
		.escapeLiteral(assertStorable(value))
		.trimStart();
	if (value.search(CONTROL_CHARACTERS) < 0) return quoted;
	return (
		(quoted.startsWith("E") ? "" : "E") +
		quoted.replace(CONTROL_CHARACTERS, (x) =>
			x === "\n" ? "\\n" : `\\u${toHex(x)}`
		)
	);
};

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
