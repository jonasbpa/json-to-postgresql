#!/usr/bin/env bun

if (!process.versions.bun) {
	console.error("json-to-postgresql requires Bun. Run it with bunx or bun.");
	process.exit(1);
}

require("./index.ts");
