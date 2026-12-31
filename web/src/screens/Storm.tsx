import { useEffect, useState } from "react";

import type { StormReport } from "../gen/failcity/v1/game_pb";
import { t } from "../text";

const readFor = 12_000;

export const seconds = (report: StormReport) => (report.milliseconds / 1000).toFixed(1);

/** News of the Storm, over the city. It stays until the match goes on, and
 * then long enough to read how long that took. */
export function Storm({ report }: { report: StormReport }) {
  const [read, setRead] = useState(false);
  useEffect(() => {
    if (!report.over) return;
    const timer = setTimeout(() => { setRead(true); }, readFor);
    return () => { clearTimeout(timer); };
  }, [report.over]);
  if (read) return null;
  return (
    <p className="storm" role="alert">
      {!report.over ? t("storm.struck") : report.milliseconds > 0 ? t("storm.over", { seconds: seconds(report) }) : t("storm.over_untimed")}
    </p>
  );
}
