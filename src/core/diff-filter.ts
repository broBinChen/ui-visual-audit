import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { DiffFilterOptions, DiffFilterResult } from '../types.js';

export const DEFAULT_UI_EXTENSIONS = new Set([
  '.css',
  '.scss',
  '.less',
  '.sass',
  '.styl',
  '.tsx',
  '.jsx',
  '.vue',
  '.svelte',
  '.html',
  '.htm',
  '.svg',
]);

export const DEFAULT_UI_PATH_PREFIXES = [
  'src/components/',
  'src/pages/',
  'src/views/',
  'src/app/',
  'src/styles/',
  'components/',
  'pages/',
  'app/',
  'styles/',
];

export function checkUiDiff(options: DiffFilterOptions = {}): DiffFilterResult {
  const cwd = options.cwd ?? process.cwd();
  const baseRef = options.baseRef?.trim();

  if (!isGitRepository(cwd)) {
    return {
      hasUiChanges: true,
      changedFiles: [],
      matchedUiFiles: [],
      mode: 'not-git',
    };
  }

  let mode: DiffFilterResult['mode'];
  let changedFiles: string[];

  if (baseRef) {
    mode = 'base-ref';
    changedFiles = runGitLines(['diff', '--name-only', `${baseRef}...HEAD`], cwd);
  } else if (hasHeadCommit(cwd)) {
    mode = 'working-tree';
    const trackedChanges = runGitLines(['diff', '--name-only', 'HEAD'], cwd);
    const untrackedChanges = runGitLines(['ls-files', '--others', '--exclude-standard'], cwd);
    changedFiles = uniqueSorted([...trackedChanges, ...untrackedChanges]);
  } else {
    mode = 'no-head';
    const stagedChanges = runGitLines(['diff', '--name-only', '--cached'], cwd);
    const untrackedChanges = runGitLines(['ls-files', '--others', '--exclude-standard'], cwd);
    changedFiles = uniqueSorted([...stagedChanges, ...untrackedChanges]);
  }

  const matchedUiFiles = changedFiles.filter((filePath) =>
    isUiFile(filePath, options.extraExtensions, options.extraPathPrefixes),
  );

  return {
    hasUiChanges: matchedUiFiles.length > 0,
    changedFiles,
    matchedUiFiles,
    mode,
  };
}

export function isUiFile(
  filePath: string,
  extraExtensions?: string[],
  extraPathPrefixes?: string[],
): boolean {
  const normalized = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  const ext = path.extname(normalized).toLowerCase();

  if (DEFAULT_UI_EXTENSIONS.has(ext)) {
    return true;
  }

  if (extraExtensions && extraExtensions.some((item) => normalizeExt(item) === ext)) {
    return true;
  }

  const allPrefixes = [
    ...DEFAULT_UI_PATH_PREFIXES,
    ...(extraPathPrefixes ?? []).map((p) => p.replace(/\\/g, '/').replace(/^\.\//, '')),
  ];

  return allPrefixes.some(
    (prefix) => normalized.startsWith(prefix) || normalized.includes(`/${prefix}`),
  );
}

function normalizeExt(ext: string): string {
  const trimmed = ext.trim().toLowerCase();
  return trimmed.startsWith('.') ? trimmed : `.${trimmed}`;
}

function isGitRepository(cwd: string): boolean {
  try {
    const out = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out === 'true';
  } catch {
    return false;
  }
}

function hasHeadCommit(cwd: string): boolean {
  try {
    execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
      cwd,
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    return true;
  } catch {
    return false;
  }
}

function runGitLines(args: string[], cwd: string): string[] {
  const output = execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function uniqueSorted(items: string[]): string[] {
  return Array.from(new Set(items)).sort();
}
