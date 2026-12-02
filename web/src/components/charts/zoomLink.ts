import type { ECharts } from "echarts/core";

const members = new Map<string, Set<ECharts>>();

/** While a window is being applied to the peers, so it does not echo back. */
let applying = false;

interface ZoomWindow {
  start: number;
  end: number;
}

function windowOf(chart: ECharts): ZoomWindow | undefined {
  const zoom = (chart.getOption() as { dataZoom?: { start?: number; end?: number }[] } | undefined)?.dataZoom?.[0];
  return zoom && typeof zoom.start === "number" && typeof zoom.end === "number"
    ? { start: zoom.start, end: zoom.end }
    : undefined;
}

function applyTo(peers: ECharts[], window: ZoomWindow) {
  applying = true;
  try {
    for (const peer of peers) {
      peer.dispatchAction({ type: "dataZoom", dataZoomIndex: 0, start: window.start, end: window.end });
    }
  } finally {
    applying = false;
  }
}

/**
 * Adds `chart` to the named zoom link: zooming one member sets the same speed window on the
 * others, and resetting one restores the full window on the others. Only the window travels,
 * never legend choices and never `restore` itself. The window travels as percentages, so the
 * charts of a link must share the same x extent. A joining chart takes the window of a member
 * already there. The returned function leaves the link.
 */
export function joinZoomLink(chart: ECharts, link: string): () => void {
  const set = members.get(link) ?? new Set<ECharts>();
  const peer = [...set][0];
  const peerWindow = peer ? windowOf(peer) : undefined;
  if (peerWindow)
    chart.dispatchAction({ type: "dataZoom", dataZoomIndex: 0, start: peerWindow.start, end: peerWindow.end });
  set.add(chart);
  members.set(link, set);

  const onZoom = () => {
    if (applying) return;
    const window = windowOf(chart);
    if (!window) return;
    applyTo(
      [...set].filter((c) => c !== chart),
      window,
    );
  };
  const onRestore = () => {
    if (applying) return;
    applyTo(
      [...set].filter((c) => c !== chart),
      { start: 0, end: 100 },
    );
  };
  chart.on("dataZoom", onZoom);
  chart.on("restore", onRestore);

  return () => {
    chart.off("dataZoom", onZoom);
    chart.off("restore", onRestore);
    set.delete(chart);
    if (set.size === 0) members.delete(link);
  };
}
