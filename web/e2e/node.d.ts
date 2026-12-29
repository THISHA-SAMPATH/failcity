// The little of Node that the browser tests and the build meet. The full set
// would be one more package.
interface Buffer extends Uint8Array<ArrayBuffer> {
  equals(other: Uint8Array): boolean;
  toString(encoding?: "base64"): string;
}
declare const Buffer: { from: (data: Uint8Array) => Buffer };
declare module "node:fs" {
  export function readFileSync(path: URL, encoding: "utf8"): string;
}
