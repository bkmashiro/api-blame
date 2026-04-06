import { Project, SourceFile, ExportedDeclarations, Node, SyntaxKind } from 'ts-morph';
import { logger } from '../logger.js';

export type ExportedSymbol = {
  readonly name: string;
  readonly filePath: string;
  readonly kind: 'function' | 'class' | 'type' | 'const' | 'interface' | 'enum';
  readonly lineNumber: number;
  readonly isReExport: boolean;
  readonly sourceFile: string;
};

const nodeKind = (node: Node): ExportedSymbol['kind'] => {
  switch (node.getKind()) {
    case SyntaxKind.FunctionDeclaration:
    case SyntaxKind.FunctionExpression:
    case SyntaxKind.ArrowFunction:
    case SyntaxKind.MethodDeclaration:
      return 'function';
    case SyntaxKind.ClassDeclaration:
    case SyntaxKind.ClassExpression:
      return 'class';
    case SyntaxKind.InterfaceDeclaration:
      return 'interface';
    case SyntaxKind.TypeAliasDeclaration:
      return 'type';
    case SyntaxKind.EnumDeclaration:
      return 'enum';
    default:
      return 'const';
  }
};

const symbolsFromDeclarations = (
  name: string,
  declarations: ReadonlyArray<Node>,
  containingFile: SourceFile,
): ReadonlyArray<ExportedSymbol> => {
  if (declarations.length === 0) return [];

  const decl = declarations[0];
  const declSourceFile = decl.getSourceFile();
  const isReExport = declSourceFile.getFilePath() !== containingFile.getFilePath();

  return [{
    name,
    filePath: declSourceFile.getFilePath(),
    kind: nodeKind(decl),
    lineNumber: decl.getStartLineNumber(),
    isReExport,
    sourceFile: containingFile.getFilePath(),
  }];
};

const symbolsFromFile = (file: SourceFile): ReadonlyArray<ExportedSymbol> => {
  const exportMap: ReadonlyMap<string, ExportedDeclarations[]> = file.getExportedDeclarations();
  return Array.from(exportMap.entries()).flatMap(([name, declarations]) =>
    symbolsFromDeclarations(name, declarations, file),
  );
};

const isAnalyzable = (file: SourceFile): boolean =>
  !file.isDeclarationFile() &&
  !file.getFilePath().includes('node_modules');

const buildProject = (projectRoot: string, tsConfigPath?: string): Project => {
  if (tsConfigPath !== undefined) {
    return new Project({ tsConfigFilePath: tsConfigPath });
  }
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    compilerOptions: { allowJs: true },
  });
  project.addSourceFilesAtPaths(`${projectRoot}/**/*.ts`);
  project.addSourceFilesAtPaths(`${projectRoot}/**/*.js`);
  return project;
};

export const extractExports = async (
  projectRoot: string,
  tsConfigPath?: string,
): Promise<readonly ExportedSymbol[]> => {
  const project = buildProject(projectRoot, tsConfigPath);
  const sourceFiles = project.getSourceFiles().filter(isAnalyzable);

  if (sourceFiles.length === 0) {
    logger.warn('No source files found', { projectRoot, tsConfigPath });
    return [];
  }

  return sourceFiles.flatMap(symbolsFromFile);
};
