import { useCallback, useLayoutEffect, useRef } from "react";
import L from "leaflet";
import {
  clearCanvas,
  extractPressure,
  generateId,
  getCtx,
  redrawAll,
  resizeCanvas,
  type DrawingObject,
  type DrawingPoint,
} from "@/lib/drawingUtils";
import type { UseDrawingReturn } from "@/hooks/useDrawing";
import { setLeafletDrawGestureSuppression } from "@/lib/leafletDrawGestureSuppression";
import {
  containerPointToDrawingPoint,
  domPointerEventToMapContainerPoint,
  getAnnotationPixelOrigin,
  isContainerPointInDrawingLayout,
  type DrawingLayoutMetrics,
} from "@/lib/leafletAnnotationCoordinates";
import { resolveRectAgainstProtectedOverlays } from "@/lib/responsiveViewportCalculations";

interface DrawingCanvasProps {
  drawing: UseDrawingReturn;
  layerActive: boolean;
  interactionEnabled: boolean;
  showStrokeAnnotations: boolean;
  map: L.Map | null;
}

interface DrawingSurface {
  element: HTMLDivElement;
  ink: HTMLCanvasElement;
  preview: HTMLCanvasElement;
  worldOrigin: L.Point;
  size: L.Point;
  zoom: number;
}

const DRAWING_PANE = "drawingAnnotations";

export const DrawingCanvas = ({
  drawing,
  layerActive,
  interactionEnabled,
  showStrokeAnnotations,
  map,
}: DrawingCanvasProps) => {
  const surfaceRef = useRef<DrawingSurface | null>(null);
  const rafRef = useRef<number | null>(null);
  const paintRef = useRef<() => void>(() => {});
  const completedDirtyRef = useRef(true);
  const rebaseRef = useRef(true);
  const layoutRef = useRef<DrawingLayoutMetrics>({ insetX: 0, insetY: 0, width: 1, height: 1 });
  const activePointerTypeRef = useRef<string | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const capturedPointerTargetRef = useRef<HTMLElement | null>(null);
  const touchPointersRef = useRef(new Set<number>());
  const cssZoomRef = useRef(false);
  const mapMovingRef = useRef(false);
  const lastPointRef = useRef<DrawingPoint | null>(null);
  const consumedMapPressRef = useRef(false);

  // Object interaction state
  const activeDragRef = useRef<{
    type: "move" | "resize";
    objectId: string;
    handle?: "start" | "end" | "nw" | "ne" | "sw" | "se" | "radius";
    originalPoints: DrawingPoint[];
    lastPoint: DrawingPoint;
  } | null>(null);

  const drawingRef = useRef(drawing);
  drawingRef.current = drawing;
  const mapRef = useRef(map);
  mapRef.current = map;

  const scheduleRedraw = useCallback(() => {
    if (!surfaceRef.current || rafRef.current != null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      paintRef.current();
    });
  }, []);

  const projectPointToOverlay = useCallback((point: DrawingPoint): DrawingPoint => {
    const m = mapRef.current;
    if (!m || !point.latLng) return point;
    const projected = m.layerPointToContainerPoint(m.project(point.latLng).subtract(m.getPixelOrigin()));
    return {
      ...point,
      x: projected.x - layoutRef.current.insetX,
      y: projected.y - layoutRef.current.insetY,
    };
  }, []);

  const unprojectOverlayPoint = useCallback((point: DrawingPoint): DrawingPoint => {
    const m = mapRef.current;
    if (!m) return point;
    const latLng = m.containerPointToLatLng(L.point(point.x + layoutRef.current.insetX, point.y + layoutRef.current.insetY));
    return { ...point, latLng: { lat: latLng.lat, lng: latLng.lng } };
  }, []);

  const getProjectedObjectPoints = useCallback((object: DrawingObject) => {
    return object.points.map((point) => projectPointToOverlay(point));
  }, [projectPointToOverlay]);

  const shapeEndpoint = (points: DrawingPoint[]) => points[points.length - 1];

  const clampContainerPointToLayout = useCallback((point: L.Point, layout: DrawingLayoutMetrics) => {
    return L.point(
      Math.max(layout.insetX, Math.min(layout.insetX + layout.width, point.x)),
      Math.max(layout.insetY, Math.min(layout.insetY + layout.height, point.y)),
    );
  }, []);

  useLayoutEffect(() => {
    if (!layerActive || !map || map.getContainer().clientWidth <= 1 || map.getContainer().clientHeight <= 1) return;

    for (const object of drawing.objects) {
      if (object.points.every((point) => point.latLng)) continue;
      drawing.updateObjectPoints(
        object.id,
        object.points.map((point) => point.latLng ? point : unprojectOverlayPoint(point)),
      );
    }
  }, [drawing.objects, drawing.updateObjectPoints, layerActive, map, unprojectOverlayPoint]);

  const moveObjectByOverlayDelta = useCallback((objectId: string, deltaX: number, deltaY: number) => {
    const object = drawingRef.current.objects.find((item) => item.id === objectId);
    if (!object) return;
    const currentPoints = getProjectedObjectPoints(object);
    if (currentPoints.length === 0) return;
    let nextPoints = currentPoints.map((point) => ({ ...point, x: point.x + deltaX, y: point.y + deltaY }));
    let { x: minX, y: minY } = nextPoints[0];
    let maxX = minX;
    let maxY = minY;
    for (const { x, y } of nextPoints) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const padding = Math.max(8, object.width + 8);
    const proposedRect = {
      x: minX - padding,
      y: minY - padding,
      width: Math.max(1, maxX - minX + padding * 2),
      height: Math.max(1, maxY - minY + padding * 2),
    };
    const adjustedRect = resolveRectAgainstProtectedOverlays(
      proposedRect,
      [],
      { width: layoutRef.current.width, height: layoutRef.current.height },
    );
    const adjustX = adjustedRect.x - proposedRect.x;
    const adjustY = adjustedRect.y - proposedRect.y;
    if (adjustX || adjustY) {
      nextPoints = nextPoints.map((point) => ({ ...point, x: point.x + adjustX, y: point.y + adjustY }));
    }
    drawingRef.current.updateObjectPoints(objectId, nextPoints.map((point) => unprojectOverlayPoint(point)), { refresh: false });
  }, [getProjectedObjectPoints, unprojectOverlayPoint]);

  const resizeObjectToPoint = useCallback((
    objectId: string,
    handle: NonNullable<typeof activeDragRef.current>["handle"],
    pointer: DrawingPoint,
  ) => {
    if (!handle) return;
    const object = drawingRef.current.objects.find((item) => item.id === objectId);
    if (!object) return;
    const points = getProjectedObjectPoints(object);
    if (points.length === 0) return;
    let next = points;

    if ((object.type === "line" || object.type === "arrow") && points.length >= 2) {
      next = handle === "start"
        ? [pointer, ...points.slice(1)]
        : [points[0], ...points.slice(1, -1), pointer];
    } else if (object.type === "circle" && points.length >= 2) {
      next = [points[0], pointer];
    } else if (object.type === "rectangle" && points.length >= 2) {
      const a = points[0];
      const b = points[points.length - 1];
      const left = Math.min(a.x, b.x);
      const right = Math.max(a.x, b.x);
      const top = Math.min(a.y, b.y);
      const bottom = Math.max(a.y, b.y);
      const corners = {
        nw: { x: pointer.x, y: pointer.y },
        ne: { x: pointer.x, y: pointer.y },
        sw: { x: pointer.x, y: pointer.y },
        se: { x: pointer.x, y: pointer.y },
      };
      const fixed = {
        nw: { x: right, y: bottom },
        ne: { x: left, y: bottom },
        sw: { x: right, y: top },
        se: { x: left, y: top },
      };
      const h = handle as "nw" | "ne" | "sw" | "se";
      next = [
        { ...a, ...corners[h] },
        { ...b, ...fixed[h] },
      ];
    }

    drawingRef.current.updateObjectPoints(objectId, next.map((point) => unprojectOverlayPoint(point)), { refresh: false });
  }, [getProjectedObjectPoints, unprojectOverlayPoint]);

  const getHandleAtPoint = useCallback((point: DrawingPoint, pointerType: string) => {
    const selectedId = drawingRef.current.selectedAnnotationId;
    if (!selectedId) return null;
    const object = drawingRef.current.objects.find((item) => item.id === selectedId);
    if (!object || object.type === "label") return null;
    const points = getProjectedObjectPoints(object);
    if (points.length === 0) return null;
    const hitRadius = pointerType === "touch" ? 18 : 11;
    const hit = (p: DrawingPoint) => Math.hypot(point.x - p.x, point.y - p.y) <= hitRadius;

    if ((object.type === "line" || object.type === "arrow") && points.length >= 2) {
      if (hit(points[0])) return { object, handle: "start" as const };
      if (hit(points[points.length - 1])) return { object, handle: "end" as const };
    }

    if (object.type === "circle" && points.length >= 2 && hit(shapeEndpoint(points))) {
      return { object, handle: "radius" as const };
    }

    if (object.type === "rectangle" && points.length >= 2) {
      const a = points[0];
      const b = points[points.length - 1];
      const corners = [
        { handle: "nw" as const, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
        { handle: "ne" as const, x: Math.max(a.x, b.x), y: Math.min(a.y, b.y) },
        { handle: "sw" as const, x: Math.min(a.x, b.x), y: Math.max(a.y, b.y) },
        { handle: "se" as const, x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) },
      ];
      const found = corners.find((corner) => hit({ x: corner.x, y: corner.y }));
      if (found) return { object, handle: found.handle };
    }

    return null;
  }, [getProjectedObjectPoints]);

  const drawSelectedObjectOverlay = useCallback((ctx: CanvasRenderingContext2D, project: (point: DrawingPoint) => DrawingPoint) => {
    const selectedId = drawingRef.current.selectedAnnotationId;
    if (!selectedId) return;
    const object = drawingRef.current.objects.find((item) => item.id === selectedId);
    if (!object || object.type === "label") return;
    const points = object.points.map(project);
    if (points.length === 0) return;

    ctx.save();
    ctx.strokeStyle = "rgba(15, 118, 110, 0.78)";
    ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);

    if (object.type === "circle" && points.length >= 2) {
      const endpoint = shapeEndpoint(points);
      const radius = Math.hypot(endpoint.x - points[0].x, endpoint.y - points[0].y);
      ctx.beginPath();
      ctx.arc(points[0].x, points[0].y, radius, 0, Math.PI * 2);
      ctx.stroke();
    } else if (object.type === "rectangle" && points.length >= 2) {
      const left = Math.min(points[0].x, points[1].x);
      const top = Math.min(points[0].y, points[1].y);
      ctx.strokeRect(left, top, Math.abs(points[1].x - points[0].x), Math.abs(points[1].y - points[0].y));
    }

    ctx.setLineDash([]);
    const handlePoints: DrawingPoint[] = [];
    if ((object.type === "line" || object.type === "arrow") && points.length >= 2) {
      handlePoints.push(points[0], points[points.length - 1]);
    } else if (object.type === "circle" && points.length >= 2) {
      handlePoints.push(shapeEndpoint(points));
    } else if (object.type === "rectangle" && points.length >= 2) {
      const left = Math.min(points[0].x, points[1].x);
      const right = Math.max(points[0].x, points[1].x);
      const top = Math.min(points[0].y, points[1].y);
      const bottom = Math.max(points[0].y, points[1].y);
      handlePoints.push({ x: left, y: top }, { x: right, y: top }, { x: left, y: bottom }, { x: right, y: bottom });
    }

    for (const handle of handlePoints) {
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(handle.x - 5, handle.y - 5, 10, 10, 3);
      else ctx.rect(handle.x - 5, handle.y - 5, 10, 10);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }, []);

  const positionSurface = useCallback((surface: DrawingSurface, pixelOrigin: L.Point, zoom: number) => {
    const m = mapRef.current!;
    const scale = m.getZoomScale(zoom, surface.zoom);
    const offset = surface.worldOrigin.multiplyBy(scale).subtract(pixelOrigin);
    L.DomUtil.setTransform(surface.element, offset, scale);
    return { offset, scale };
  }, []);

  const sizeSurface = useCallback((surface: DrawingSurface, worldOrigin: L.Point, zoom: number, size: L.Point) => {
    surface.worldOrigin = worldOrigin;
    surface.zoom = zoom;
    surface.size = size;
    resizeCanvas(surface.ink, size.x, size.y);
    resizeCanvas(surface.preview, size.x, size.y);
    rebaseRef.current = false;
    completedDirtyRef.current = true;
  }, []);

  paintRef.current = () => {
    const m = mapRef.current;
    const surface = surfaceRef.current;
    if (!m || !surface || cssZoomRef.current) return;

    surface.element.hidden = !showStrokeAnnotations;
    if (!showStrokeAnnotations) return;

    if (rebaseRef.current) {
      const size = m.getSize();
      if (size.x <= 1 || size.y <= 1) return;
      const padding = L.point(Math.min(160, Math.round(size.x * 0.2)), Math.min(160, Math.round(size.y * 0.2)));
      const worldOrigin = m.getPixelOrigin().add(m.containerPointToLayerPoint(padding.multiplyBy(-1)));
      sizeSurface(surface, worldOrigin, m.getZoom(), size.add(padding.multiplyBy(2)));
      positionSurface(surface, m.getPixelOrigin(), surface.zoom);
    }

    const projectPoint = (point: DrawingPoint) => {
      if (!point.latLng) return point;
      const pixel = m.project(point.latLng, surface.zoom).subtract(surface.worldOrigin);
      return { ...point, x: pixel.x, y: pixel.y };
    };
    const options = { showLabels: false, currentZoom: surface.zoom, projectPoint };
    if (completedDirtyRef.current) {
      redrawAll(getCtx(surface.ink), surface.ink, drawingRef.current.objects, true, options);
      completedDirtyRef.current = false;
    }

    const ctx = getCtx(surface.preview);
    const current = drawingRef.current.getCurrentDrawing();
    const erasing = current?.type === "eraser";
    clearCanvas(ctx, surface.preview);
    surface.preview.style.visibility = "";
    if (erasing) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(surface.ink, 0, 0);
      ctx.restore();
    }
    surface.ink.style.visibility = erasing ? "hidden" : "";
    if (current) redrawAll(ctx, surface.preview, [current], false, options);
    if (interactionEnabled && !drawingRef.current.mode) drawSelectedObjectOverlay(ctx, projectPoint);
  };

  useLayoutEffect(() => {
    if (!layerActive || !map) return;
    const mapElement = map.getContainer();
    const pane = map.getPane(DRAWING_PANE) ?? map.createPane(DRAWING_PANE);
    pane.style.zIndex = "650";
    pane.style.pointerEvents = "none";
    const element = L.DomUtil.create("div", "leaflet-drawing-surface leaflet-zoom-animated", pane);
    element.setAttribute("aria-hidden", "true");
    const ink = L.DomUtil.create("canvas", "leaflet-drawing-ink", element);
    const preview = L.DomUtil.create("canvas", "leaflet-drawing-preview", element);
    const surface: DrawingSurface = {
      element, ink, preview, worldOrigin: L.point(0, 0), size: L.point(0, 0), zoom: map.getZoom(),
    };
    surfaceRef.current = surface;

    const rebase = () => {
      const { clientWidth: width, clientHeight: height } = mapElement;
      layoutRef.current = { insetX: 0, insetY: 0, width, height };
      rebaseRef.current = true;
      scheduleRedraw();
    };
    const syncMovement = () => {
      if (cssZoomRef.current || !surface.size.x) return;
      const { offset, scale } = positionSurface(surface, map.getPixelOrigin(), map.getZoom());
      const topLeft = map.layerPointToContainerPoint(offset);
      const bottomRight = topLeft.add(surface.size.multiplyBy(scale));
      const size = map.getSize();
      if (topLeft.x > 0 || topLeft.y > 0 || bottomRight.x < size.x || bottomRight.y < size.y) rebase();
    };
    const onZoomAnim = ({ center, zoom }: L.ZoomAnimEvent) => {
      const targetOrigin = getAnnotationPixelOrigin(map, center, zoom);
      const viewportOffset = map.containerPointToLayerPoint([0, 0]);
      const viewportSize = map.getSize();
      const scale = map.getZoomScale(zoom, surface.zoom);
      const targetViewport = L.bounds(targetOrigin.add(viewportOffset), targetOrigin.add(viewportOffset).add(viewportSize));
      const cachedAtTarget = L.bounds(surface.worldOrigin.multiplyBy(scale), surface.worldOrigin.add(surface.size).multiplyBy(scale));

      if (!element.hidden && surface.size.x > 0 && scale < 1 && !cachedAtTarget.contains(targetViewport)) {
        // Zooming out can reveal drawings outside the old bitmap. Prepare both
        // visible extents in the destination projection before Leaflet animates.
        const currentOrigin = map.getPixelOrigin();
        const currentZoom = map.getZoom();
        const sourceScale = map.getZoomScale(zoom, currentZoom);
        const currentViewportOrigin = currentOrigin.add(viewportOffset);
        targetViewport.extend(currentViewportOrigin.multiplyBy(sourceScale));
        targetViewport.extend(currentViewportOrigin.add(viewportSize).multiplyBy(sourceScale));
        const min = targetViewport.min!.floor();
        const max = targetViewport.max!.ceil();
        element.style.transition = "none";
        sizeSurface(surface, min, zoom, max.subtract(min));
        positionSurface(surface, currentOrigin, currentZoom);
        paintRef.current();
        element.getBoundingClientRect(); // Commit the start transform before the CSS transition.
        element.style.transition = "";
      }
      cssZoomRef.current = true;
      positionSurface(surface, targetOrigin, zoom);
    };
    const settleZoom = () => {
      cssZoomRef.current = false;
      rebase();
    };
    const startMovement = () => {
      mapMovingRef.current = true;
    };
    const settleMovement = () => {
      mapMovingRef.current = false;
      rebase();
    };

    rebase();
    map.on("movestart", startMovement);
    map.on("move", syncMovement);
    map.on("zoomanim", onZoomAnim);
    map.on("zoomend viewreset", settleZoom);
    map.on("moveend", settleMovement);
    map.on("resize", rebase);
    const observer = new ResizeObserver(rebase);
    observer.observe(mapElement);
    window.addEventListener("resize", rebase);

    return () => {
      map.off("movestart", startMovement);
      map.off("move", syncMovement);
      map.off("zoomanim", onZoomAnim);
      map.off("zoomend viewreset", settleZoom);
      map.off("moveend", settleMovement);
      map.off("resize", rebase);
      observer.disconnect();
      window.removeEventListener("resize", rebase);
      if (rafRef.current != null) window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      cssZoomRef.current = false;
      mapMovingRef.current = false;
      element.remove();
      surfaceRef.current = null;
    };
  }, [layerActive, map, positionSurface, scheduleRedraw, sizeSurface]);

  useLayoutEffect(() => {
    completedDirtyRef.current = true;
    scheduleRedraw();
  }, [drawing.objects, showStrokeAnnotations, scheduleRedraw]);

  useLayoutEffect(() => {
    scheduleRedraw();
  }, [drawing.mode, drawing.selectedAnnotationId, interactionEnabled, scheduleRedraw]);

  const drawingPointFromInteraction = useCallback((event: PointerEvent, clamp: boolean): DrawingPoint | null => {
    const m = mapRef.current;
    if (!m || !surfaceRef.current) return null;
    const layout = layoutRef.current;
    const point = domPointerEventToMapContainerPoint(m, event);
    if (!point || (!clamp && !isContainerPointInDrawingLayout(point, layout))) return null;
    return containerPointToDrawingPoint(m, layout, clamp ? clampContainerPointToLayout(point, layout) : point);
  }, [clampContainerPointToLayout]);

  const releasePointer = useCallback(() => {
    const id = activePointerIdRef.current;
    const target = capturedPointerTargetRef.current;
    activePointerIdRef.current = null;
    activePointerTypeRef.current = null;
    capturedPointerTargetRef.current = null;
    lastPointRef.current = null;
    try {
      if (id != null && target?.hasPointerCapture?.(id)) target.releasePointerCapture(id);
    } catch {
      // Browsers may implicitly release a pointer while it is being cancelled.
    }
    setLeafletDrawGestureSuppression(mapRef.current, "ink", false);
  }, []);

  const cancelInteraction = useCallback(() => {
    if (activePointerIdRef.current == null) return;
    const drag = activeDragRef.current;
    if (drag) {
      drawingRef.current.updateObjectPoints(drag.objectId, drag.originalPoints, { refresh: false });
      completedDirtyRef.current = true;
    }
    activeDragRef.current = null;
    drawingRef.current.cancelCurrentStroke();
    releasePointer();
    const surface = surfaceRef.current;
    if (surface) {
      surface.ink.style.visibility = "";
      surface.preview.style.visibility = "hidden";
    }
    scheduleRedraw();
  }, [releasePointer, scheduleRedraw]);

  useLayoutEffect(() => {
    if (!map || !interactionEnabled) return;
    const target = map.getContainer();
    const fingers = touchPointersRef.current;

    const onDown = (event: PointerEvent) => {
      const { pointerId, pointerType } = event;
      if (activePointerIdRef.current == null) consumedMapPressRef.current = false;
      if (pointerType === "touch") {
        fingers.add(pointerId);
        if (activePointerTypeRef.current === "pen") {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        if (fingers.size > 1 || !event.isPrimary) {
          if (activePointerTypeRef.current === "touch") cancelInteraction();
          return; // Leaflet receives the second contact and takes over the pinch.
        }
      }

      const state = drawingRef.current;
      if (event.button !== 0 || !["mouse", "touch", "pen"].includes(pointerType)) return;
      if (state.isStylusMode && pointerType !== "pen") return;
      if (activePointerIdRef.current != null || (pointerType === "pen" && fingers.size > 1)) return;
      if (cssZoomRef.current) return;
      if (event.target instanceof Element && event.target.closest(".leaflet-control, a, button, input")) return;

      if (mapMovingRef.current) map.stop();
      const point = drawingPointFromInteraction(event, false);
      if (!point) return;
      const handle = !state.mode ? getHandleAtPoint(point, pointerType) : null;
      const hit = !state.mode
        ? handle?.object ?? state.getObjectAt(point, { currentZoom: map.getZoom(), projectPoint: projectPointToOverlay })
        : null;
      if (!state.mode && !hit) {
        state.setSelectedAnnotationId(null);
        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();
      consumedMapPressRef.current = true;
      point.pressure = extractPressure(event);
      activePointerIdRef.current = pointerId;
      activePointerTypeRef.current = pointerType;
      lastPointRef.current = point;
      try {
        target.setPointerCapture(pointerId);
        capturedPointerTargetRef.current = target;
      } catch {
        // Window listeners keep the stroke alive when capture is unavailable.
      }
      setLeafletDrawGestureSuppression(map, "ink", true);

      if (hit) {
        state.setSelectedAnnotationId(hit.id);
        activeDragRef.current = {
          objectId: hit.id, type: handle ? "resize" : "move", handle: handle?.handle,
          originalPoints: hit.points, lastPoint: point,
        };
      } else if (state.mode !== "label") {
        state.startDrawing(state.mode, point, { referenceZoom: map.getZoom() });
      }
      scheduleRedraw();
    };

    const addSample = (event: PointerEvent, exact = false) => {
      const point = drawingPointFromInteraction(event, true);
      if (!point) return;
      const last = lastPointRef.current;
      const distance = last ? Math.hypot(point.x - last.x, point.y - last.y) : Infinity;
      if (distance < (exact ? Number.EPSILON : 0.85)) return;
      point.pressure = exact ? last?.pressure ?? extractPressure(event) : extractPressure(event);
      drawingRef.current.addPoint(point);
      lastPointRef.current = point;
    };

    const updateDrag = (event: PointerEvent) => {
      const drag = activeDragRef.current;
      const point = drawingPointFromInteraction(event, true);
      if (!drag || !point || (point.x === drag.lastPoint.x && point.y === drag.lastPoint.y)) return;
      if (drag.type === "move") {
        moveObjectByOverlayDelta(drag.objectId, point.x - drag.lastPoint.x, point.y - drag.lastPoint.y);
      } else {
        resizeObjectToPoint(drag.objectId, drag.handle, point);
      }
      drag.lastPoint = point;
      completedDirtyRef.current = true;
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerId !== activePointerIdRef.current) return;
      if (event.pointerType === "mouse" && (event.buttons & 1) === 0) {
        cancelInteraction();
        return;
      }
      event.preventDefault();
      if (activeDragRef.current) {
        updateDrag(event);
      } else if (drawingRef.current.getCurrentDrawing()) {
        for (const sample of event.getCoalescedEvents?.() ?? []) addSample(sample);
        addSample(event);
      }
      scheduleRedraw();
    };

    const onUp = (event: PointerEvent) => {
      fingers.delete(event.pointerId);
      if (event.pointerId !== activePointerIdRef.current) return;

      const state = drawingRef.current;
      if (activeDragRef.current) {
        updateDrag(event);
        activeDragRef.current = null;
        state.commitInteractionUpdate();
      } else if (state.mode === "label" && lastPointRef.current) {
        const color = ["#fff7c2", "#dbeafe", "#dcfce7", "#fce7f3", "#ffedd5", "#ede9fe", "#ffffff"]
          .includes(state.color.toLowerCase()) ? state.color : "#fff7c2";
        const label = {
          id: generateId(), type: "label" as const, points: [lastPointRef.current],
          color, width: state.width, opacity: state.opacity, label: "",
          labelSize: { width: 176, height: 92 }, referenceZoom: map.getZoom(), timestamp: Date.now(),
        };
        state.addObject(label);
        state.setSelectedAnnotationId(label.id);
        state.setMode(null);
      } else if (state.getCurrentDrawing()) {
        addSample(event, true);
        state.endDrawing();
      }
      releasePointer();
      scheduleRedraw();
    };
    const onCancel = (event: PointerEvent) => {
      fingers.delete(event.pointerId);
      if (event.pointerId === activePointerIdRef.current) cancelInteraction();
    };
    const onLostCapture = (event: PointerEvent) => {
      if (event.pointerId !== activePointerIdRef.current || event.target !== capturedPointerTargetRef.current) return;
      if (target.hasPointerCapture?.(event.pointerId)) return;
      if (event.pointerType === "mouse" && (event.buttons & 1) !== 0) {
        // A still-pressed mouse can finish through the window listeners.
        capturedPointerTargetRef.current = null;
        return;
      }
      cancelInteraction();
    };
    const onNativeTouchStart = (event: TouchEvent) => {
      // Some browsers deliver native touch events separately from pointer events.
      if (activePointerTypeRef.current === "pen") {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else if (event.touches.length > 1 && activePointerTypeRef.current === "touch") {
        cancelInteraction();
      }
    };
    const onOutsideTouch = (event: PointerEvent) => {
      if (event.pointerType !== "touch" || activePointerTypeRef.current !== "touch") return;
      if (event.target instanceof Node && !target.contains(event.target)) {
        fingers.add(event.pointerId);
        cancelInteraction();
      }
    };
    const onBlur = () => {
      fingers.clear();
      cancelInteraction();
    };
    const onVisibilityChange = () => {
      if (document.hidden) onBlur();
    };
    const onMapClick = (event: MouseEvent) => {
      // Browsers can still dispatch click after a handled pointer press.
      if (consumedMapPressRef.current && event.detail > 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };

    target.addEventListener("pointerdown", onDown, { capture: true, passive: false });
    target.addEventListener("click", onMapClick, true);
    target.addEventListener("dblclick", onMapClick, true);
    target.addEventListener("lostpointercapture", onLostCapture, true);
    target.addEventListener("touchstart", onNativeTouchStart, { capture: true, passive: false });
    window.addEventListener("pointerdown", onOutsideTouch, true);
    window.addEventListener("pointermove", onMove, { capture: true, passive: false });
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibilityChange);
    map.on("movestart zoomstart", cancelInteraction);

    return () => {
      target.removeEventListener("pointerdown", onDown, true);
      target.removeEventListener("click", onMapClick, true);
      target.removeEventListener("dblclick", onMapClick, true);
      target.removeEventListener("lostpointercapture", onLostCapture, true);
      target.removeEventListener("touchstart", onNativeTouchStart, true);
      window.removeEventListener("pointerdown", onOutsideTouch, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      map.off("movestart zoomstart", cancelInteraction);
      onBlur();
      setLeafletDrawGestureSuppression(map, "ink", false);
    };
  }, [
    cancelInteraction, drawing.isStylusMode, drawing.mode, drawingPointFromInteraction, getHandleAtPoint,
    interactionEnabled, map, moveObjectByOverlayDelta, projectPointToOverlay, releasePointer,
    resizeObjectToPoint, scheduleRedraw,
  ]);

  return null;
};
