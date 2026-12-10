import { Command, Option } from "commander";
import { ImportConfig } from "./types/ImportConfig";
import { ImportService } from "./services/ImportService";

const program = new Command()
	.name("json-to-postgresql")
	.option("-r, --replace")
	.addOption(
		new Option("-a, --action <action>")
			.choices([
				"create",
				"alter",
				"insert",
				"createAndInsert",
				"alterAndInsert"
			])
			.default("createAndInsert")
	)
	.option("-i, --ignore <string>")
	.option("-p, --primary <string>")
	.option("-c, --connection <string>")
	.addOption(
		new Option("-o, --output <file>", "write one SQL script").conflicts(
			"outDir"
		)
	)
	.option(
		"-d, --out-dir <folder>",
		"write separate SQL files by action and table"
	)
	.argument("<string...>")
	.parse();
const options = program.opts<{
	action: ImportConfig["action"];
	replace?: boolean;
	ignore?: string;
	primary?: string;
	connection?: string;
	output?: string;
	outDir?: string;
}>();
for (const [flag, value] of [
	["-c", options.connection],
	["-o", options.output],
	["-d", options.outDir],
	["-p", options.primary],
	["-i", options.ignore]
]) {
	if (value !== undefined && value.trim() === "")
		program.error(`error: ${flag} requires a non-blank value`);
}

const config: ImportConfig = {
	filePath: program.args,
	ignoreColumns: listToArray(options.ignore),
	action: options.action,
	shouldReplace: options.replace,
	primaryKey: options.primary || "id",
	connString: options.connection,
	outputFile: options.output,
	outDir: options.outDir
};

const stdout = !config.connString && !config.outputFile && !config.outDir;
// Stream errors also emit an event. The write callback handles the outcome.
if (stdout) process.stdout.on("error", () => {});
const importService = new ImportService(config);
importService.exec().then(
	() => console.error("Success!"),
	(error: unknown) => {
		if (stdout && (error as NodeJS.ErrnoException)?.code === "EPIPE")
			return;
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
);

function listToArray(list?: string): string[] | undefined {
	return list?.split(",")?.map((x) => x.trim());
}
