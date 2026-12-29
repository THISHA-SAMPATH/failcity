import { useEffect, useRef } from "react";

import type { View } from "../gen/failcity/v1/game_pb";
import { isJump, lightsOf, type Seen } from "./scene";

type Picture = Seen & Pick<View, "tick">;

export interface Source {
  subscribe: (f: () => void) => () => void;
  view: () => Picture | undefined;
}

/**
 * The drawn city. It listens for itself, so the ten updates a second do not
 * draw the page again. Without WebGL the page keeps its plain look.
 */
export function CityArt({ source }: { source: Source }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const here = host.current;
    const stage = here?.parentElement;
    if (!here || !stage) return;
    let closed = false;
    let stop = () => {
      closed = true;
    };
    const start = async () => {
      if (typeof WebGL2RenderingContext === "undefined") throw new Error("no WebGL");
      const { City } = await import("./city");
      const city = await City.open(here, stage);
      if (closed) {
        city.close();
        return;
      }
      let old: Picture | undefined;
      const paint = () => {
        const view = source.view();
        if (!view) return;
        if (!old || old.districts !== view.districts || old.links !== view.links || isJump(old, view)) {
          city.show(lightsOf(view), isJump(old, view));
        }
        old = view;
      };
      paint();
      const leave = source.subscribe(paint);
      stop = () => {
        leave();
        city.close();
      };
    };
    start().catch(() => {
      stage.dataset["plain"] = "";
    });
    return () => {
      stop();
    };
  }, [source]);
  return <div className="art-layer" aria-hidden="true" ref={host} />;
}
