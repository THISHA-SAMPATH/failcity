import { isFieldSet } from "@bufbuild/protobuf";

import { ViewSchema, type View } from "../gen/failcity/v1/game_pb";

/** Lays a change over the view we have. A missing field stayed the same. */
export function mergeView(old: View | undefined, change: View | undefined): View | undefined {
  if (!old || !change) {
    return change ?? old;
  }
  const fresh = ViewSchema.fields.filter((f) => isFieldSet(change, f)).map((f) => f.localName);
  return { ...old, ...Object.fromEntries(Object.entries(change).filter(([name]) => fresh.includes(name))) };
}
