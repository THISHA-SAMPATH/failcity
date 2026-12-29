import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { expect, test } from "vitest";

import { ServerMessageSchema, State } from "./gen/failcity/v1/game_pb";

test("the website reads and writes the same messages", () => {
  const sent = create(ServerMessageSchema, {
    body: {
      case: "update",
      value: { number: 7n, view: { tick: 0, districts: { items: [{ id: "water", state: State.DOWN }] }, symptoms: {} } },
    },
  });
  const got = fromBinary(ServerMessageSchema, toBinary(ServerMessageSchema, sent));
  expect(got).toEqual(sent);

  // An empty list means "nothing now". A missing one means "no change".
  const view = got.body.case === "update" ? got.body.value.view : undefined;
  expect(view?.tick).toBe(0);
  expect(view?.symptoms?.items).toEqual([]);
  expect(view?.logs).toBeUndefined();
});
