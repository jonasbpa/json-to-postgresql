# Security policy

Use GitHub's private vulnerability reporting to report a security issue. In the repository, open **Security → Advisories → Report a vulnerability**. If that option is not shown, open an issue that only asks for a private contact and leave the details out.

Include the affected commit, a short description of the impact, and reproduction steps using synthetic JSON and a disposable database. Keep credentials, connection strings and real data out of the report. Please coordinate public disclosure with the maintainer so a fix can be prepared.

File names and JSON keys become part of the generated SQL. Until that is hardened, import only files you trust. See the [known limits](README.md#known-limits).
