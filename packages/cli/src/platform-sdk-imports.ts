import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Platform and ad SDK packages; `@scope/*` covers every package in the scope.
 * The kit's own lint boundaries use the same list (`platformSdks` in
 * lint.source.config.ts), and a kit test keeps the two equal.
 */
export const platformSdkPackages = [
  '@capacitor/*',
  '@capacitor-community/*',
  '@capacitor-firebase/*',
  '@capawesome/*',
  '@apps-in-toss/*',
  '@ait-kit/sdk',
  '@devvit/*',
  'devvit',
  '@verse8/*',
] as const;

export interface PlatformSdkImport {
  /** Path relative to the game root, with forward slashes. */
  readonly file: string;
  readonly line: number;
  readonly specifier: string;
}

export interface ModuleSpecifier {
  readonly specifier: string;
  readonly line: number;
}

export function isPlatformSdkSpecifier(specifier: string): boolean {
  return platformSdkPackages.some((pattern) =>
    pattern.endsWith('/*')
      ? specifier.startsWith(pattern.slice(0, -1))
      : specifier === pattern || specifier.startsWith(`${pattern}/`),
  );
}

const sourceExtensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
/** A `/` after one of these words starts a regular expression, not a division. */
const wordsBeforeExpression = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'case',
  'do',
  'else',
  'yield',
  'await',
]);
/** The `)` that closes the condition of one of these is followed by a statement. */
const wordsBeforeCondition = new Set(['if', 'while', 'for', 'with']);
/** The token for such a `)`: unlike a plain `)`, it is not the end of an operand. */
const conditionEnd = ')condition';

/**
 * Lists the module specifiers a source file imports: `import`/`export ... from`,
 * side-effect imports, `import()` and `require()` with a literal argument,
 * including type-only forms. The file is read as tokens, so a specifier inside
 * a comment, a string or a template is not an import.
 */
export function listModuleSpecifiers(source: string): ModuleSpecifier[] {
  const found: ModuleSpecifier[] = [];
  // The last three tokens before the current position: a word, `string`, or one
  // punctuation character.
  const tokens: [string, string, string] = ['', '', ''];
  const push = (token: string): void => {
    tokens[0] = tokens[1];
    tokens[1] = tokens[2];
    tokens[2] = token;
  };
  const importsModule = (): boolean => {
    const [third, second, last] = tokens;
    if (last === 'from' || last === 'import') {
      return second !== '.';
    }
    return last === '(' && (second === 'import' || second === 'require') && third !== '.';
  };
  // One entry per open template literal: how many `{` its current `${` holds open.
  const templateBraces: number[] = [];
  // One entry per open `(`: whether it holds the condition of an if, while, for or with.
  const conditionParentheses: boolean[] = [];
  let braces = 0;
  let inTemplate = false;
  let line = 1;
  let index = 0;

  const readQuoted = (quote: string): string | undefined => {
    let text = '';
    index += 1;
    while (index < source.length) {
      const character = source[index];
      if (character === '\\') {
        if (source[index + 1] === '\n') {
          line += 1;
        } else {
          text += source[index + 1] ?? '';
        }
        index += 2;
        continue;
      }
      if (character === '\n') {
        // An unterminated string: stop here so later lines are still read.
        return undefined;
      }
      index += 1;
      if (character === quote) {
        return text;
      }
      text += character;
    }
    return undefined;
  };

  while (index < source.length) {
    const character = source[index] ?? '';
    const next = source[index + 1] ?? '';

    if (inTemplate) {
      if (character === '\\') {
        index += 2;
      } else if (character === '`') {
        inTemplate = false;
        push('string');
        index += 1;
      } else if (character === '$' && next === '{') {
        templateBraces.push(braces);
        braces = 0;
        inTemplate = false;
        push('{');
        index += 2;
      } else {
        if (character === '\n') {
          line += 1;
        }
        index += 1;
      }
      continue;
    }

    if (character === '\n') {
      line += 1;
      index += 1;
    } else if (/\s/u.test(character)) {
      index += 1;
    } else if (character === '/' && next === '/') {
      const end = source.indexOf('\n', index);
      index = end === -1 ? source.length : end;
    } else if (character === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      const comment = source.slice(index, end === -1 ? source.length : end + 2);
      line += comment.split('\n').length - 1;
      index += comment.length;
    } else if (character === "'" || character === '"') {
      const startLine = line;
      const qualifies = importsModule();
      const text = readQuoted(character);
      if (text !== undefined && qualifies) {
        found.push({ specifier: text, line: startLine });
      }
      push('string');
    } else if (character === '`') {
      const end = source.indexOf('`', index + 1);
      const text = end === -1 ? undefined : source.slice(index + 1, end);
      if (text !== undefined && !text.includes('${') && !text.includes('\\')) {
        // A template without substitutions is a plain string: import(`pkg`).
        if (importsModule()) {
          found.push({ specifier: text, line });
        }
        line += text.split('\n').length - 1;
        index = end + 1;
        push('string');
      } else {
        inTemplate = true;
        index += 1;
      }
    } else if (/[\w$]/u.test(character)) {
      let end = index + 1;
      while (end < source.length && /[\w$]/u.test(source[end] ?? '')) {
        end += 1;
      }
      push(source.slice(index, end));
      index = end;
    } else if (character === '/') {
      const last = tokens[2];
      const afterOperand = last === 'string' || last === ')' || last === ']' || last === '}'
        || (/^[\w$]+$/u.test(last) && !wordsBeforeExpression.has(last));
      index += 1;
      if (!afterOperand) {
        // A regular expression literal: skip to its closing `/`.
        let inClass = false;
        while (index < source.length) {
          const current = source[index];
          if (current === '\n') {
            break;
          }
          if (current === '\\') {
            index += 2;
            continue;
          }
          index += 1;
          if (current === '[') {
            inClass = true;
          } else if (current === ']') {
            inClass = false;
          } else if (current === '/' && !inClass) {
            break;
          }
        }
        push('string');
      } else {
        push('/');
      }
    } else {
      if (character === '{') {
        braces += 1;
      } else if (character === '}') {
        if (braces === 0 && templateBraces.length > 0) {
          // The `}` that closes a `${` returns to the template text.
          braces = templateBraces.pop() ?? 0;
          inTemplate = true;
          index += 1;
          continue;
        }
        braces = Math.max(0, braces - 1);
      } else if (character === '(') {
        const [, second, last] = tokens;
        conditionParentheses.push(
          (wordsBeforeCondition.has(last) && second !== '.')
            || (last === 'await' && second === 'for'),
        );
      }
      // After `if (ready)` a `/` starts a regular expression; after `scale(total)` it divides.
      push(character === ')' && conditionParentheses.pop() === true ? conditionEnd : character);
      index += 1;
    }
  }

  return found;
}

function listSourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    // Symbolic links are not followed: a link could lead outside the game.
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') {
        files.push(...listSourceFiles(entryPath));
      }
    } else if (
      entry.isFile() &&
      sourceExtensions.some((extension) => entry.name.endsWith(extension))
    ) {
      files.push(entryPath);
    }
  }
  return files;
}

/**
 * Finds platform SDK imports in a game's `src` directory. Game code reaches a
 * platform through `PlatformGateway`; SDK imports belong to the adapters and to
 * the target wrappers under `apps/target-*`, which this does not read.
 */
export function findPlatformSdkImports(gameRoot: string): PlatformSdkImport[] {
  const sourceRoot = path.join(gameRoot, 'src');
  if (!existsSync(sourceRoot)) {
    return [];
  }
  const imports: PlatformSdkImport[] = [];
  for (const file of listSourceFiles(sourceRoot).sort()) {
    const relative = path.relative(gameRoot, file).split(path.sep).join('/');
    for (const { specifier, line } of listModuleSpecifiers(readFileSync(file, 'utf8'))) {
      if (isPlatformSdkSpecifier(specifier)) {
        imports.push({ file: relative, line, specifier });
      }
    }
  }
  return imports;
}

export function describePlatformSdkImports(imports: readonly PlatformSdkImport[]): string {
  return [
    `${imports.length} platform SDK import${imports.length === 1 ? '' : 's'} in game code:`,
    ...imports.map((entry) => `${entry.file}:${entry.line} imports "${entry.specifier}"`),
    'Reach the platform through PlatformGateway from @mpgd/platform and keep the SDK call in '
      + 'an adapter or a target wrapper under apps/target-*.',
  ].join('\n');
}
