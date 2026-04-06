# api-blame

CLI tool that traces TypeScript/JavaScript exported symbols to their consumer callsites, commits, and authors — enabling safe API removal with blast-radius analysis and usage trend reporting.

## Installation

```bash
npm install -g api-blame
```

## Usage

### Trace API usage

```bash
api-blame trace ./src
```

Scans `./src` for all exported symbols and traces their callsites across the repository, annotating each with the commit and author that introduced the usage.

### Generate a report

```bash
api-blame report --format html
api-blame report --format json
api-blame report --format table
```

Produces a usage report showing which symbols are used, by whom, and how usage has trended over time.

### Options

```
-h, --help        Show help
-v, --version     Show version number
--cwd <path>      Set working directory (default: current directory)
--out <path>      Output file for report (default: stdout)
```

## Features

- **Symbol tracing** — Uses TypeScript AST analysis (ts-morph) to find all exported symbols and their import callsites across the codebase
- **Git blame integration** — Annotates each callsite with the commit hash, author, and date that introduced it
- **Blast-radius analysis** — Before removing an API, see exactly how many callsites exist and who owns them
- **Usage trend reporting** — Track how symbol usage grows or shrinks over time via git history
- **Multiple output formats** — HTML, JSON, and terminal table outputs for different workflows
- **Strict TypeScript** — Fully typed with no implicit any; safe to integrate into typed pipelines
