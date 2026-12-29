import { useSyncExternalStore } from "react";

import type { Soundscape } from "../sound/soundscape";
import { t } from "../text";

export function SoundButton({ sound }: { sound: Soundscape }) {
  const { muted } = useSyncExternalStore(sound.subscribe, sound.get, sound.get);
  return (
    <button className="sound" onClick={() => { sound.mute(!muted); }}>
      {t(muted ? "sound.off" : "sound.on")}
    </button>
  );
}

/** The sounds in words. It speaks politely, so it never cuts off an answer. */
export function Caption({ sound }: { sound: Soundscape }) {
  const { caption } = useSyncExternalStore(sound.subscribe, sound.get, sound.get);
  return (
    <p className="caption" aria-live="polite">
      {caption}
    </p>
  );
}
