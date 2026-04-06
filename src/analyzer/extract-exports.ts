import { Project, SyntaxKind } from 'ts-morph';
import * as path from 'path';

export type SymbolKind = 'function' | 'class' | 'type' | 'const' | 'interface' | 'enum';

export type ExportedSymbol = {
  readonly name: string;
  readonly filePath: string;
  readonly kind: SymbolKind;
  readonly lineNumber: number;
  readonly isReExport: boolean;
};

const SYNTAX_KIND_TO_SYMBOL_KIND: Partial<Record<SyntaxKind, SymbolKind>> = {
  [SyntaxKind.FunctionDeclaration]: 'function',
  [SyntaxKind.ArrowFunction]: 'function',
  [SyntaxKind.ClassDeclaration]: 'class',
  [SyntaxKind.InterfaceDeclaration]: 'interface',
  [SyntaxKind.TypeAliasDeclaration]: 'type',
  [SyntaxKind.EnumDeclaration]: 'enum',
};

const resolveSymbolKind = (node: { getKind(): SyntaxKind }): SymbolKind =>
  SYNTAX_KIND_TO_SYMBOL_KIND[node.getKind()] ?? 'const';

export const extractExports = async (
  projectRoot: string,
  tsConfigPath?: string,
): Promise<readonly ExportedSymbol[]> => {
  const resolvedRoot = path.resolve(projectRoot);
  const tsconfig = tsConfigPath
    ? path.resolve(tsConfigPath)
    : path.join(resolvedRoot, 'tsconfig.json');

  const project = new Project({ tsConfigFilePath: tsconfig });
  const results: ExportedSymbol[] = [];

  for (const sourceFile of project.getSourceFiles()) {
    const filePath = sourceFile.getFilePath();
    if (filePath.includes('node_modules')) continue;

    for (const [name, declarations] of sourceFile.getExportedDeclarations()) {
      const declaration = declarations[0];
      if (!declaration) continue;

      const isReExport = declaration.getSourceFile().getFilePath() !== filePath;

      results.push({
        name,
        filePath,
        kind: resolveSymbolKind(declaration),
        lineNumber: declaration.getStartLineNumber(),
        isReExport,
      });
    }
  }

  return results;
};
