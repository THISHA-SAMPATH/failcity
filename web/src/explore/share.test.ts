import { expect, test, vi } from "vitest";

import { hand } from "./share";

const text = "FailCity";

test("a phone opens its own way to share", async () => {
  const share = vi.fn(() => Promise.resolve());
  const writeText = vi.fn(() => Promise.resolve());
  expect(await hand(text, { share, clipboard: { writeText } }, true)).toBe("shared");
  expect(share).toHaveBeenCalledWith({ text });
  expect(writeText).not.toHaveBeenCalled();
});

test("a computer copies the text", async () => {
  const share = vi.fn(() => Promise.resolve());
  const writeText = vi.fn(() => Promise.resolve());
  expect(await hand(text, { share, clipboard: { writeText } }, false)).toBe("copied");
  expect(writeText).toHaveBeenCalledWith(text);
  expect(share).not.toHaveBeenCalled();
});

test("whoever closes the share window has changed their mind", async () => {
  const writeText = vi.fn(() => Promise.resolve());
  const share = () => Promise.reject(new DOMException("no", "AbortError"));
  expect(await hand(text, { share, clipboard: { writeText } }, true)).toBe("shared");
  expect(writeText).not.toHaveBeenCalled();
});

test("without either, the player copies by hand", async () => {
  // A page without https has neither.
  expect(await hand(text, {}, true)).toBe("byhand");
  const no = () => Promise.reject(new Error("not allowed"));
  expect(await hand(text, { clipboard: { writeText: no } }, false)).toBe("byhand");
  expect(await hand(text, { share: no }, true)).toBe("byhand");
});
