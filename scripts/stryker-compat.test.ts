import { expect, test } from 'bun:test';
import { NativeFileSystem } from '../node_modules/@stryker-mutator/typescript-checker/dist/src/ts-native/native-file-system.js';
import { NativeTypescriptCompiler } from '../node_modules/@stryker-mutator/typescript-checker/dist/src/ts-native/native-typescript-compiler.js';

test('Stryker checks each TypeScript mutation and restores the original file', async () => {
  type Args = ConstructorParameters<typeof NativeTypescriptCompiler>;
  const disabled = () => false;
  const log = {
    isTraceEnabled: disabled,
    isDebugEnabled: disabled,
    isInfoEnabled: disabled,
    isWarnEnabled: disabled,
    isErrorEnabled: disabled,
    isFatalEnabled: disabled,
    debug() {},
    trace() {},
    info() {},
    warn() {},
    error() {},
    fatal() {},
  };
  const options = { tsconfigFile: 'tsconfig.app.json' } as Args[1];
  const compiler = new NativeTypescriptCompiler(log, options, new NativeFileSystem(log));
  const start = { line: 0, column: 0 };
  try {
    expect(await compiler.init()).toEqual([]);
    const replacement = 'export const invalidMutant: number = "fail";\n';
    for (const fileName of ['src/modern/lib/auth-endpoints.ts', 'src/modern/lib/auth-utils.ts']) {
      expect(compiler.isProjectFile(fileName)).toBe(true);
      const errors = await compiler.check([
        { id: fileName, mutatorName: 'fixture', fileName, location: { start, end: start }, replacement },
      ]);
      expect(errors.map((error) => [error.fileName, error.code])).toEqual([[fileName, 2322]]);
    }
    expect(await compiler.check([])).toEqual([]);
  } finally {
    await Promise.resolve(compiler.dispose());
  }
}, 30000);
