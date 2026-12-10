// Not reported: tests are not shipped and may stub host globals.
export const stubbed = Reflect.has(globalThis, 'fetch');
