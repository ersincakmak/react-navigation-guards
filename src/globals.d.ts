/** Bundlers (Metro, webpack) and Node provide this; the package ships no Node typings. */
declare const process: { env?: Record<string, string | undefined> } | undefined;
