import type { Map } from "leaflet";

type TapHandler = Pick<Map["dragging"], "enabled" | "disable" | "enable">;

type SuppressionOwner = "ink" | "note";

const suppressed = new WeakMap<Map, {
  owners: Set<SuppressionOwner>;
  restore: TapHandler[];
}>();

/** Keep Leaflet's pinch handler listening from the very first touch. */
export function setLeafletDrawGestureSuppression(
  map: Map | null,
  owner: SuppressionOwner,
  wantSuppressed: boolean,
): void {
  if (!map) return;
  const current = suppressed.get(map);
  if (wantSuppressed) {
    if (current) {
      current.owners.add(owner);
      return;
    }
    const { tap, tapHold } = map as Map & { tap?: TapHandler; tapHold?: TapHandler };
    const restore = [map.dragging, map.scrollWheelZoom, map.doubleClickZoom, map.boxZoom, map.keyboard, tap, tapHold]
      .filter((handler): handler is TapHandler => Boolean(handler?.enabled()));
    suppressed.set(map, { owners: new Set([owner]), restore });
    for (const handler of restore) handler.disable();
    return;
  }

  if (!current?.owners.delete(owner) || current.owners.size > 0) return;
  suppressed.delete(map);
  for (const handler of current.restore) handler.enable();
}
