import { HUD_ALTITUDE_DECIMALS, HUD_LAT_LON_DECIMALS } from "../lib/constants/world";

export type HudStatusState = "loading" | "ready" | "error";

export interface HudTelemetry {
  readonly fps: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly cameraLat: number;
  readonly cameraLon: number;
  readonly cameraAltitudeMeters: number;
  readonly activeChunks: readonly string[];
  readonly totalChunks: number;
  readonly buildingsTotal: number;
}

export interface HudController {
  setWorldName(name: string): void;
  setStatus(state: HudStatusState, text: string): void;
  updateTelemetry(telemetry: HudTelemetry): void;
  dispose(): void;
}

const EMPTY_VALUE = "\u2014";

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function formatLatitude(lat: number): string {
  const hemisphere = lat >= 0 ? "N" : "S";
  return `${Math.abs(lat).toFixed(HUD_LAT_LON_DECIMALS)}° ${hemisphere}`;
}

function formatLongitude(lon: number): string {
  const hemisphere = lon >= 0 ? "E" : "W";
  return `${Math.abs(lon).toFixed(HUD_LAT_LON_DECIMALS)}° ${hemisphere}`;
}

export function createHud(root: HTMLElement): HudController {
  const card = el("section", "hud-panel hud-card");
  const title = el("h1", "hud-card__title", "Las Piñas 3D Sandbox");
  const worldLine = el("div", "hud-world", "Loading world");
  const status = el("span", "hud-status", "Loading");
  status.dataset["state"] = "loading";
  card.append(title, worldLine, status);

  const telemetry = el("section", "hud-panel hud-telemetry");
  const telemetryTitle = el("h2", "hud-telemetry__title", "Telemetry");
  const grid = el("dl", "hud-telemetry__grid");

  const values = {
    cameraLatLon: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    cameraAltitude: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    activeChunks: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    fps: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    drawCalls: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    triangles: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    buildings: el("dd", "hud-telemetry__value", EMPTY_VALUE),
  };
  values.cameraLatLon.dataset["field"] = "camera-latlon";
  values.cameraAltitude.dataset["field"] = "camera-altitude";
  values.activeChunks.dataset["field"] = "active-chunks";
  values.fps.dataset["field"] = "fps";
  values.drawCalls.dataset["field"] = "draw-calls";
  values.triangles.dataset["field"] = "triangles";
  values.buildings.dataset["field"] = "buildings";

  const rows: readonly (readonly [string, HTMLElement])[] = [
    ["Camera Lat/Lon", values.cameraLatLon],
    ["Altitude", values.cameraAltitude],
    ["Active Chunks", values.activeChunks],
    ["FPS", values.fps],
    ["Draw Calls", values.drawCalls],
    ["Triangles", values.triangles],
    ["Buildings", values.buildings],
  ];
  for (const [label, value] of rows) {
    grid.append(el("dt", "hud-telemetry__label", label), value);
  }
  telemetry.append(telemetryTitle, grid);

  root.append(card, telemetry);

  return {
    setWorldName(name: string): void {
      worldLine.textContent = `World: ${name}`;
    },
    setStatus(state: HudStatusState, text: string): void {
      status.dataset["state"] = state;
      status.textContent = text;
    },
    updateTelemetry(telemetrySnapshot: HudTelemetry): void {
      values.cameraLatLon.textContent = `${formatLatitude(telemetrySnapshot.cameraLat)}, ${formatLongitude(telemetrySnapshot.cameraLon)}`;
      values.cameraAltitude.textContent = `${telemetrySnapshot.cameraAltitudeMeters.toFixed(HUD_ALTITUDE_DECIMALS)} m`;
      values.activeChunks.textContent = `${telemetrySnapshot.activeChunks.length} / ${telemetrySnapshot.totalChunks} chunks`;
      values.fps.textContent = String(Math.round(telemetrySnapshot.fps));
      values.drawCalls.textContent = String(telemetrySnapshot.drawCalls);
      values.triangles.textContent = String(telemetrySnapshot.triangles);
      values.buildings.textContent = telemetrySnapshot.buildingsTotal.toLocaleString("en-US");
    },
    dispose(): void {
      card.remove();
      telemetry.remove();
    },
  };
}
