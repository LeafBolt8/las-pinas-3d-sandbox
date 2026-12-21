import { formatTimeOfDay } from "../lib/scene/atmosphere";
import {
  HUD_ALTITUDE_DECIMALS,
  HUD_LAT_LON_DECIMALS,
  TIME_OF_DAY_DEFAULT_HOURS,
  TIME_OF_DAY_EVENT,
  TIME_OF_DAY_MAX_HOURS,
  TIME_OF_DAY_MIN_HOURS,
  TIME_OF_DAY_PRESETS,
  TIME_OF_DAY_PRESET_TOLERANCE_HOURS,
} from "../lib/constants/world";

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
  readonly treesTotal: number;
  readonly waterPolygonsTotal: number;
  readonly timeOfDayHours: number;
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

function clampHours(hours: number): number {
  return Math.min(TIME_OF_DAY_MAX_HOURS, Math.max(TIME_OF_DAY_MIN_HOURS, hours));
}

export function createHud(root: HTMLElement): HudController {
  const card = el("section", "hud-panel hud-card");
  const title = el("h1", "hud-card__title", "Las Piñas 3D Sandbox");
  const worldLine = el("div", "hud-world", "Loading world");
  const status = el("span", "hud-status", "Loading");
  status.dataset["state"] = "loading";
  card.append(title, worldLine, status);

  const timeCard = el("section", "hud-panel hud-timeofday");
  const timeTitle = el("h2", "hud-timeofday__title", "Time of Day");
  const clock = el("div", "hud-timeofday__clock", `${formatTimeOfDay(TIME_OF_DAY_DEFAULT_HOURS)} PHT`);
  clock.dataset["field"] = "time-of-day";
  const slider = document.createElement("input");
  slider.type = "range";
  slider.className = "hud-timeofday__slider";
  slider.min = String(TIME_OF_DAY_MIN_HOURS);
  slider.max = String(TIME_OF_DAY_MAX_HOURS);
  slider.step = "0.05";
  slider.value = String(TIME_OF_DAY_DEFAULT_HOURS);
  slider.setAttribute("aria-label", "Time of day");
  const presetRow = el("div", "hud-timeofday__presets");
  const presetButtons = TIME_OF_DAY_PRESETS.map((preset) => {
    const button = el("button", "hud-timeofday__preset", preset.label);
    button.type = "button";
    button.dataset["preset"] = preset.id;
    presetRow.appendChild(button);
    return { preset, button };
  });
  timeCard.append(timeTitle, clock, slider, presetRow);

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
    trees: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    water: el("dd", "hud-telemetry__value", EMPTY_VALUE),
  };
  values.cameraLatLon.dataset["field"] = "camera-latlon";
  values.cameraAltitude.dataset["field"] = "camera-altitude";
  values.activeChunks.dataset["field"] = "active-chunks";
  values.fps.dataset["field"] = "fps";
  values.drawCalls.dataset["field"] = "draw-calls";
  values.triangles.dataset["field"] = "triangles";
  values.buildings.dataset["field"] = "buildings";
  values.trees.dataset["field"] = "trees";
  values.water.dataset["field"] = "water";

  const rows: readonly (readonly [string, HTMLElement])[] = [
    ["Camera Lat/Lon", values.cameraLatLon],
    ["Altitude", values.cameraAltitude],
    ["Active Chunks", values.activeChunks],
    ["FPS", values.fps],
    ["Draw Calls", values.drawCalls],
    ["Triangles", values.triangles],
    ["Buildings", values.buildings],
    ["Trees", values.trees],
    ["Water", values.water],
  ];
  for (const [label, value] of rows) {
    grid.append(el("dt", "hud-telemetry__label", label), value);
  }
  telemetry.append(telemetryTitle, grid);

  root.append(card, timeCard, telemetry);

  const syncTimeOfDay = (hours: number): void => {
    const clamped = clampHours(hours);
    clock.textContent = `${formatTimeOfDay(clamped)} PHT`;
    if (Number(slider.value) !== clamped) {
      slider.value = String(clamped);
    }
    for (const entry of presetButtons) {
      const active =
        Math.abs(clamped - entry.preset.hours) <= TIME_OF_DAY_PRESET_TOLERANCE_HOURS;
      entry.button.classList.toggle("is-active", active);
      entry.button.setAttribute("aria-pressed", active ? "true" : "false");
    }
  };

  const emitHours = (hours: number): void => {
    if (!Number.isFinite(hours)) {
      return;
    }
    syncTimeOfDay(hours);
    window.dispatchEvent(new CustomEvent<{ hours: number }>(TIME_OF_DAY_EVENT, { detail: { hours } }));
  };

  slider.addEventListener("input", () => {
    emitHours(Number(slider.value));
  });
  for (const entry of presetButtons) {
    entry.button.addEventListener("click", () => {
      emitHours(entry.preset.hours);
    });
  }
  syncTimeOfDay(TIME_OF_DAY_DEFAULT_HOURS);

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
      values.trees.textContent = telemetrySnapshot.treesTotal.toLocaleString("en-US");
      values.water.textContent = telemetrySnapshot.waterPolygonsTotal.toLocaleString("en-US");
      syncTimeOfDay(telemetrySnapshot.timeOfDayHours);
    },
    dispose(): void {
      card.remove();
      timeCard.remove();
      telemetry.remove();
    },
  };
}
