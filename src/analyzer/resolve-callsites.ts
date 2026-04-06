import { resolve, dirname } from 'path';
import {
  Project,
  SourceFile,
  ImportDeclaration,
  ImportSpecifier,
  CallExpression,
  SyntaxKind,
} from 'ts-morph';
import { ExportedSymbol } from './extract-exports.js';

export type Callsite = {
  readonly symbolName: string;
  readonly importedFrom: string;
  readonly usedInFile: string;
  readonly lineNumber: number;
  readonly columnNumber: number;
  readonly importStyle: 'named' | 'default' | 'namespace' | 'dynamic';
  readonly isTestFile: boolean;
};

export type CallsiteMap = ReadonlyMap<string, readonly Callsite[]>;

const isTestFile = (filePath: string): boolean =>
  /\.(test|spec)\.(ts|tsx|js|jsx)$/.test(filePath);

const buildProject = (projectRoot: string, tsConfigPath?: string): Project => {
  if (tsConfigPath !== undefined) {
    return new Project({ tsConfigFilePath: tsConfigPath });
  }
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    compilerOptions: { allowJs: true },
  });
  project.addSourceFilesAtPaths(`${projectRoot}/**/*.ts`);
  project.addSourceFilesAtPaths(`${projectRoot}/**/*.tsx`);
  project.addSourceFilesAtPaths(`${projectRoot}/**/*.js`);
  project.addSourceFilesAtPaths(`${projectRoot}/**/*.jsx`);
  return project;
};

const isAnalyzable = (file: SourceFile): boolean =>
  !file.isDeclarationFile() &&
  !file.getFilePath().includes('node_modules');

export const callsiteKey = (exportFilePath: string, symbolName: string): string =>
  `${exportFilePath}/${symbolName}`;

const makeCallsite = (
  symbolName: string,
  importedFrom: string,
  usedInFile: SourceFile,
  pos: number,
  importStyle: Callsite['importStyle'],
): Callsite => {
  const { line, column } = usedInFile.getLineAndColumnAtPos(pos);
  return {
    symbolName,
    importedFrom,
    usedInFile: usedInFile.getFilePath(),
    lineNumber: line,
    columnNumber: column,
    importStyle,
    isTestFile: isTestFile(usedInFile.getFilePath()),
  };
};

const callesitesFromNamedImport = (
  importDecl: ImportDeclaration,
  symbolNames: ReadonlySet<string>,
  importedFrom: string,
): readonly Callsite[] => {
  const sf = importDecl.getSourceFile();
  return importDecl.getNamedImports()
    .filter((named: ImportSpecifier) => symbolNames.has(named.getName()))
    .map((named: ImportSpecifier) =>
      makeCallsite(named.getName(), importedFrom, sf, named.getNameNode().getStart(), 'named'),
    );
};

const callsitesFromDefaultImport = (
  importDecl: ImportDeclaration,
  symbolNames: ReadonlySet<string>,
  importedFrom: string,
): readonly Callsite[] => {
  if (!symbolNames.has('default')) return [];
  const defaultImport = importDecl.getDefaultImport();
  if (defaultImport === undefined) return [];

  const sf = importDecl.getSourceFile();
  return [makeCallsite('default', importedFrom, sf, defaultImport.getStart(), 'default')];
};

const callsitesFromNamespaceImport = (
  importDecl: ImportDeclaration,
  symbolNames: ReadonlySet<string>,
  importedFrom: string,
): readonly Callsite[] => {
  const namespaceImport = importDecl.getNamespaceImport();
  if (namespaceImport === undefined) return [];

  const sf = importDecl.getSourceFile();
  const pos = namespaceImport.getStart();
  return Array.from(symbolNames).map(symbolName =>
    makeCallsite(symbolName, importedFrom, sf, pos, 'namespace'),
  );
};

const callsitesFromStaticImports = (
  file: SourceFile,
  exportFilePath: string,
  symbolNames: ReadonlySet<string>,
  importedFrom: string,
): readonly Callsite[] => {
  const results: Callsite[] = [];
  for (const importDecl of file.getImportDeclarations()) {
    const resolved = importDecl.getModuleSpecifierSourceFile();
    if (resolved?.getFilePath() !== exportFilePath) continue;

    results.push(
      ...callesitesFromNamedImport(importDecl, symbolNames, importedFrom),
      ...callsitesFromDefaultImport(importDecl, symbolNames, importedFrom),
      ...callsitesFromNamespaceImport(importDecl, symbolNames, importedFrom),
    );
  }
  return results;
};

const isDynamicImportCall = (call: CallExpression): boolean =>
  call.getExpression().getKind() === SyntaxKind.ImportKeyword;

const dynamicImportResolvedPath = (
  call: CallExpression,
  file: SourceFile,
  project: Project,
): string | undefined => {
  const arg = call.getArguments()[0];
  if (arg === undefined) return undefined;
  const specifier = arg.getText().replace(/^['"`]|['"`]$/g, '');
  if (!specifier.startsWith('.')) return undefined;

  const fileDir = dirname(file.getFilePath());
  // Try .js -> .ts first (ESM import convention), then direct
  const candidates = [
    resolve(fileDir, specifier.replace(/\.js$/, '.ts')),
    resolve(fileDir, specifier),
  ];
  for (const candidate of candidates) {
    const sf = project.getSourceFile(candidate);
    if (sf !== undefined) return sf.getFilePath();
  }
  return undefined;
};

const callsitesFromDynamicImports = (
  file: SourceFile,
  exportFilePath: string,
  symbolNames: ReadonlySet<string>,
  importedFrom: string,
  project: Project,
): readonly Callsite[] => {
  const results: Callsite[] = [];
  for (const call of file.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (!isDynamicImportCall(call)) continue;
    const resolved = dynamicImportResolvedPath(call, file, project);
    if (resolved !== exportFilePath) continue;

    const pos = call.getStart();
    for (const symbolName of symbolNames) {
      results.push(makeCallsite(symbolName, importedFrom, file, pos, 'dynamic'));
    }
  }
  return results;
};

const callesitesFromFile = (
  file: SourceFile,
  exportFilePath: string,
  symbolNames: ReadonlySet<string>,
  importedFrom: string,
  project: Project,
): readonly Callsite[] => [
  ...callsitesFromStaticImports(file, exportFilePath, symbolNames, importedFrom),
  ...callsitesFromDynamicImports(file, exportFilePath, symbolNames, importedFrom, project),
];

const groupExportsByFile = (
  exports: readonly ExportedSymbol[],
): ReadonlyMap<string, readonly ExportedSymbol[]> => {
  const map = new Map<string, ExportedSymbol[]>();
  for (const sym of exports) {
    const existing = map.get(sym.filePath) ?? [];
    map.set(sym.filePath, [...existing, sym]);
  }
  return map;
};

export const resolveCallsites = async (
  exports: readonly ExportedSymbol[],
  projectRoot: string,
  tsConfigPath?: string,
): Promise<CallsiteMap> => {
  if (exports.length === 0) return new Map();

  const project = buildProject(projectRoot, tsConfigPath);
  const sourceFiles = project.getSourceFiles().filter(isAnalyzable);
  const byFile = groupExportsByFile(exports);
  const result = new Map<string, Callsite[]>();

  for (const [exportFilePath, fileExports] of byFile) {
    const symbolNames = new Set(fileExports.map(e => e.name));

    for (const file of sourceFiles) {
      if (file.getFilePath() === exportFilePath) continue;
      const callsites = callesitesFromFile(file, exportFilePath, symbolNames, exportFilePath, project);
      for (const callsite of callsites) {
        const key = callsiteKey(exportFilePath, callsite.symbolName);
        const existing = result.get(key) ?? [];
        result.set(key, [...existing, callsite]);
      }
    }
  }

  return result;
};

export const getBlastRadius = (
  symbol: ExportedSymbol,
  callsites: CallsiteMap,
): number => {
  const key = callsiteKey(symbol.filePath, symbol.name);
  const sites = callsites.get(key) ?? [];
  return sites.filter(s => !s.isTestFile).length;
};
