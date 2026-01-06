import * as ts from 'typescript';
import * as path from 'path';
import * as fs from 'fs';
import { CrawlerOptions } from '../types';
import { ImportResolver } from './import-resolver';
import { RouterResolver } from './router-resolver';

export interface CrawledFile {
  path: string;
  sourceFile: ts.SourceFile;
  imports: string[];
}

export class CodebaseCrawler {
  private program: ts.Program;
  private sourceFiles: Map<string, ts.SourceFile> = new Map();
  private fileDependencies: Map<string, string[]> = new Map();
  private importResolver: ImportResolver;
  private routerResolver: RouterResolver;
  private rootDir: string;

  constructor(options: CrawlerOptions) {
    this.rootDir = path.resolve(options.rootDir);
    this.importResolver = new ImportResolver(this.rootDir);
    this.routerResolver = new RouterResolver();

    // Find all TypeScript/JavaScript files
    const files = this.findSourceFiles(this.rootDir, options.excludePatterns);

    // Create TypeScript program
    const compilerOptions: ts.CompilerOptions = {
      allowJs: true,
      checkJs: false,
      noEmit: true,
      skipLibCheck: true,
    };

    this.program = ts.createProgram(files, compilerOptions);

    // Build file map and analyze dependencies
    this.buildFileMap();
    this.analyzeDependencies();
  }

  /**
   * Find all source files in the directory
   */
  private findSourceFiles(
    dir: string,
    excludePatterns?: string[]
  ): string[] {
    const files: string[] = [];
    const extensions = ['.ts', '.tsx', '.js', '.jsx'];

    const shouldExclude = (filePath: string): boolean => {
      if (!excludePatterns) {
        return false;
      }

      const relativePath = path.relative(this.rootDir, filePath);
      return excludePatterns.some((pattern) => {
        const regex = new RegExp(pattern.replace(/\*/g, '.*'));
        return regex.test(relativePath);
      });
    };

    const walk = (currentDir: string) => {
      try {
        const entries = fs.readdirSync(currentDir, { withFileTypes: true });

        for (const entry of entries) {
          const fullPath = path.join(currentDir, entry.name);

          // Skip node_modules and common exclude patterns
          if (
            entry.name === 'node_modules' ||
            entry.name === '.git' ||
            entry.name === 'dist' ||
            entry.name === 'build'
          ) {
            continue;
          }

          if (entry.isDirectory()) {
            walk(fullPath);
          } else if (entry.isFile()) {
            const ext = path.extname(entry.name);
            if (extensions.includes(ext) && !shouldExclude(fullPath)) {
              files.push(fullPath);
            }
          }
        }
      } catch (error) {
        // Skip directories we can't read
      }
    };

    walk(dir);
    return files;
  }

  /**
   * Build map of source files
   */
  private buildFileMap(): void {
    const sourceFiles = this.program.getSourceFiles();

    for (const sourceFile of sourceFiles) {
      // Only include files from our project, not node_modules
      if (
        !sourceFile.fileName.includes('node_modules') &&
        sourceFile.fileName.startsWith(this.rootDir)
      ) {
        this.sourceFiles.set(sourceFile.fileName, sourceFile);
      }
    }
  }

  /**
   * Analyze file dependencies
   */
  private analyzeDependencies(): void {
    for (const [filePath, sourceFile] of this.sourceFiles) {
      const imports = this.importResolver.resolveImports(sourceFile);
      const dependencies = imports
        .map((imp) => imp.resolvedPath)
        .filter((p): p is string => p !== undefined);

      this.fileDependencies.set(filePath, dependencies);

      // Also analyze router mounts
      this.routerResolver.analyzeFile(sourceFile);
    }
  }

  /**
   * Get all source files
   */
  getSourceFiles(): ts.SourceFile[] {
    return Array.from(this.sourceFiles.values());
  }

  /**
   * Get source file by path
   */
  getSourceFile(filePath: string): ts.SourceFile | undefined {
    return this.sourceFiles.get(filePath);
  }

  /**
   * Get dependencies for a file
   */
  getDependencies(filePath: string): string[] {
    return this.fileDependencies.get(filePath) || [];
  }

  /**
   * Get import resolver
   */
  getImportResolver(): ImportResolver {
    return this.importResolver;
  }

  /**
   * Get router resolver
   */
  getRouterResolver(): RouterResolver {
    return this.routerResolver;
  }

  /**
   * Get TypeScript program
   */
  getProgram(): ts.Program {
    return this.program;
  }

  /**
   * Find entry point files
   */
  findEntryPoints(): string[] {
    const entryPointNames = ['index', 'server', 'app', 'main'];
    const entryPoints: string[] = [];

    for (const filePath of this.sourceFiles.keys()) {
      const fileName = path.basename(filePath, path.extname(filePath));
      if (entryPointNames.includes(fileName.toLowerCase())) {
        entryPoints.push(filePath);
      }
    }

    return entryPoints;
  }
}

