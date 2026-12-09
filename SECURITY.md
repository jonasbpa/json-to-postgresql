# Security policy

Use GitHub's private vulnerability reporting to report a security issue. In the repository, open **Security → Advisories → Report a vulnerability**. If that option is not shown, open an issue that only asks for a private contact and leave the details out.

Include the affected commit, a short description of the impact, and reproduction steps using synthetic JSON and a disposable database. Keep credentials, connection strings and real data out of the report. Please coordinate public disclosure with the maintainer so a fix can be prepared.

File names, JSON keys and JSON values are quoted using ASCII SQL escapes in direct imports and [generated scripts](README.md#running-the-saved-files). They should never run as SQL or as `psql` commands, regardless of client encoding or `ON_ERROR_STOP`. A file that gets around this is a vulnerability. Please report it.
