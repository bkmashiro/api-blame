import { Project } from 'ts-morph';
import * as path from 'path';
import type { ExportedSymbol } from './extract-exports.js';

export type ImportStyle = 'named' | 'default' | 'namespace' | 'dynamic';

export type Callsite = {
  readonly symbolName: string;
  readonly importedFrom: string;
  readonly usedInFile: string;
  readonly lineNumber: number;
  readonly columnNumber: number;
  readonly importStyle: ImportStyle;
  readonly isTestFile: boolean;
};

export type CallsiteMap = Map<string, readonly Callsite[]>;

const TEST_FILE_PATTERN = /\.(test|spec)\.[jt]sx?$/;

const isTestFile = (filePath: string): boolean => TEST_FILE_PATTERN.test(filePath);

export const callsiteKey = (exportFilePath: string, symbolName: string): string =>
  `${exportFilePath}/${symbolName}`;

export const getBlastRadius = (
  symbol: ExportedSymbol,
  callsites: CallsiteMap,
): number => {
  const key = callsiteKey(symbol.filePath, symbol.name);
  const sites = callsites.get(key) ?? [];
  return sites.filter(site => !site.isTestFile).length;
};

export const resolveCallsites = async (
  exports: readonly ExportedSymbol[],
  projectRoot: string,
  tsConfigPath?: string,
): Promise<CallsiteMap> => {
  const resolvedRoot = path.resolve(projectRoot);
  const tsconfig = tsConfigPath
    ? path.resolve(tsConfigPath)
    : path.join(resolvedRoot, 'tsconfig.json');

  const project = new Project({ tsConfigFilePath: tsconfig });
  const result: CallsiteMap = new Map();

  for (const symbol of exports) {
    const key = callsiteKey(symbol.filePath, symbol.name);
    const callsites: Callsite[] = [];

    for (const sourceFile of project.getSourceFiles()) {
      const filePath = sourceFile.getFilePath();
      if (filePath.includes('node_modules')) continue;

      for (const importDecl of sourceFile.getImportDeclarations()) {
        const moduleSpecifier = importDecl.getModuleSpecifierSourceFile();
        if (!moduleSpecifier || moduleSpecifier.getFilePath() !== symbol.filePath) continue;

        const namedImports = importDecl.getNamedImports();
        for (const namedImport of namedImports) {
          if (namedImport.getName() !== symbol.name) continue;

          const pos = namedImport.getStart();
          const lineAndCol = sourceFile.getLineAndColumnAtPos(pos);

          callsites.push({
            symbolName: symbol.name,
            importedFrom: symbol.filePath,
            usedInFile: filePath,
            lineNumber: lineAndCol.line,
            columnNumber: lineAndCol.column,
            importStyle: 'named',
            isTestFile: isTestFile(filePath),
          });
        }
      }
    }

    result.set(key, callsites);
  }

  return result;
};
