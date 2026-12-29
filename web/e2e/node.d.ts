// The one type of Node that the browser tests meet. The full set would be one
// more package.
interface Buffer extends Uint8Array<ArrayBuffer> {
  equals(other: Uint8Array): boolean;
  toString(encoding?: "base64"): string;
}
declare const Buffer: { from: (data: Uint8Array) => Buffer };
