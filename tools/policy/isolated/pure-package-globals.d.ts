// Host globals a pure package may use: the ones every runtime the kit targets
// (browsers, WebViews, workers, Node) provides, and that do no I/O.
//
// tsconfig.pure-packages.json compiles the pure packages with `lib: ["ES2022"]`
// and no ambient types, so a global that is not declared here (document, window,
// fetch, timers, console) is a compile error there. This directory is excluded
// from the other root projects, where the DOM lib already declares `URL`.
declare class URL {
  constructor(url: string, base?: string | URL);
  readonly hash: string;
  readonly host: string;
  readonly hostname: string;
  readonly href: string;
  readonly origin: string;
  readonly password: string;
  readonly pathname: string;
  readonly port: string;
  readonly protocol: string;
  readonly search: string;
  readonly username: string;
  toString(): string;
}
