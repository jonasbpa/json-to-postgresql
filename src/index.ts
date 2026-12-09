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
	.argument("<string...>")
	.parse();
const options = program.opts<{
	action: ImportConfig["action"];
	replace?: boolean;
	ignore?: string;
	primary?: string;
	connection?: string;
}>();

const config: ImportConfig = {
	filePath: program.args,
	ignoreColumns: listToArray(options.ignore),
	action: options.action,
	shouldReplace: options.replace,
	primaryKey: options.primary || "id",
	connString: options.connection
};

const importService = new ImportService(config);
importService.exec().then(() => console.log("Success!"));

function listToArray(list?: string): string[] | undefined {
	return list?.split(",")?.map((x) => x.trim());
}
