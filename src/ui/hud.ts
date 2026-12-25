import { formatTimeOfDay } from "../lib/scene/atmosphere";
import {
  HUD_ALTITUDE_DECIMALS,
  HUD_LAT_LON_DECIMALS,
  TELEMETRY_EXPANDED_EVENT,
  TIME_OF_DAY_DEFAULT_HOURS,
  TIME_OF_DAY_EVENT,
  TIME_OF_DAY_MAX_HOURS,
  TIME_OF_DAY_MIN_HOURS,
  TIME_OF_DAY_PRESETS,
  TIME_OF_DAY_PRESET_TOLERANCE_HOURS,
} from "../lib/constants/world";
import type {
  CameraMode,
  LandmarkPreset,
  LayerKey,
  LayerVisibility,
} from "../types/world";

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
  readonly roadsTotal: number;
  readonly propsTotal: number;
  readonly trafficVehiclesTotal: number;
  readonly cameraMode: CameraMode;
  readonly activePresetId: string | null;
  readonly layers: LayerVisibility;
  readonly telemetryExpanded: boolean;
  readonly landmarks: readonly LandmarkPreset[];
}

export interface HudController {
  setWorldName(name: string): void;
  setStatus(state: HudStatusState, text: string): void;
  updateTelemetry(telemetry: HudTelemetry): void;
  dispose(): void;
}

const EMPTY_VALUE = "\u2014";

const LAYER_TOGGLES: readonly (readonly [LayerKey, string])[] = [
  ["buildings", "Buildings"],
  ["roads", "Roads"],
  ["trees", "Trees"],
  ["water", "Water"],
  ["props", "Props"],
  ["traffic", "Traffic"],
  ["clouds", "Clouds"],
  ["shadows", "Shadows"],
];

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
  return `${Math.abs(lat).toFixed(HUD_LAT_LON_DECIMALS)}\u00b0 ${hemisphere}`;
}

function formatLongitude(lon: number): string {
  const hemisphere = lon >= 0 ? "E" : "W";
  return `${Math.abs(lon).toFixed(HUD_LAT_LON_DECIMALS)}\u00b0 ${hemisphere}`;
}

function clampHours(hours: number): number {
  return Math.min(TIME_OF_DAY_MAX_HOURS, Math.max(TIME_OF_DAY_MIN_HOURS, hours));
}

function formatMode(mode: CameraMode): string {
  return mode === "free-fly" ? "Free-Fly" : "Orbit";
}

export function createHud(root: HTMLElement): HudController {
  const debug = (): Window["__SANDBOX_DEBUG__"] => window.__SANDBOX_DEBUG__;

  // --- Top-left Explorer bar -------------------------------------------------
  const explorer = el("section", "hud-panel hud-explorer");
  const brandRow = el("div", "hud-explorer__brandrow");
  const brand = el("div", "hud-brand");
  const title = el("h1", "hud-card__title", "Las Pi\u00f1as 3D");
  const worldLine = el("div", "hud-world", "Loading world");
  brand.append(title, worldLine);
  const status = el("span", "hud-status", "Loading");
  status.dataset["state"] = "loading";
  const modeGroup = el("div", "hud-modes");
  modeGroup.setAttribute("role", "group");
  modeGroup.setAttribute("aria-label", "Camera mode");
  const orbitButton = el("button", "hud-mode", "Orbit");
  orbitButton.type = "button";
  orbitButton.dataset["cameraMode"] = "orbit";
  orbitButton.setAttribute("aria-pressed", "true");
  const freeFlyButton = el("button", "hud-mode", "Free-Fly \u00b7 F");
  freeFlyButton.type = "button";
  freeFlyButton.dataset["cameraMode"] = "free-fly";
  freeFlyButton.setAttribute("aria-pressed", "false");
  modeGroup.append(orbitButton, freeFlyButton);
  brandRow.append(brand, status, modeGroup);

  const landmarkRow = el("div", "hud-landmarks");
  landmarkRow.setAttribute("role", "group");
  landmarkRow.setAttribute("aria-label", "Landmark presets");
  let landmarkButtons: { readonly preset: LandmarkPreset; readonly button: HTMLButtonElement }[] = [];
  let builtLandmarkSignature = "";

  const freeFlyHint = el(
    "div",
    "hud-freefly-hint",
    "WASD Move \u00b7 Space/C Alt \u00b7 Drag Look \u00b7 Shift Boost \u00b7 F Orbit",
  );
  freeFlyHint.dataset["field"] = "freefly-hint";
  freeFlyHint.hidden = true;
  explorer.append(brandRow, landmarkRow, freeFlyHint);

  // --- Top-right Environment card (Time of Day + Layers) ---------------------
  const timeCard = el("section", "hud-panel hud-timeofday");
  const timeTitle = el("h2", "hud-timeofday__title", "Time of Day");
  const clock = el(
    "div",
    "hud-timeofday__clock",
    `${formatTimeOfDay(TIME_OF_DAY_DEFAULT_HOURS)} PHT`,
  );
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
  const layerDivider = el("div", "hud-divider");
  const layerTitle = el("h2", "hud-timeofday__title hud-layers__title", "Layers");
  const layerGrid = el("div", "hud-layers");
  layerGrid.setAttribute("role", "group");
  layerGrid.setAttribute("aria-label", "Layer visibility");
  const layerButtons = LAYER_TOGGLES.map(([layerKey, label]) => {
    const button = el("button", "hud-layer", label);
    button.type = "button";
    button.dataset["layer"] = layerKey;
    button.setAttribute("aria-pressed", "true");
    layerGrid.appendChild(button);
    return { layerKey, button };
  });
  timeCard.append(timeTitle, clock, slider, presetRow, layerDivider, layerTitle, layerGrid);

  // --- Bottom-left Collapsible Telemetry card --------------------------------
  const telemetryCard = el("section", "hud-panel hud-telemetry");
  telemetryCard.dataset["expanded"] = "false";
  const summaryBar = el("div", "hud-telemetry__summary");
  const summaryFps = el("span", "hud-summary__item");
  const summaryFpsLabel = el("span", "hud-summary__label", "FPS");
  const fpsValue = el("span", "hud-summary__value", EMPTY_VALUE);
  fpsValue.dataset["field"] = "fps";
  summaryFps.append(summaryFpsLabel, fpsValue);
  const latLonValue = el("span", "hud-summary__value hud-summary__coords", EMPTY_VALUE);
  latLonValue.dataset["field"] = "camera-latlon";
  const modeValue = el("span", "hud-summary__mode", "Orbit");
  modeValue.dataset["field"] = "camera-mode";
  const telemetryToggle = el("button", "hud-telemetry__toggle", "Telemetry");
  telemetryToggle.type = "button";
  telemetryToggle.dataset["action"] = "toggle-telemetry";
  telemetryToggle.setAttribute("aria-expanded", "false");
  telemetryToggle.setAttribute("aria-controls", "hud-telemetry-body");
  const chevron = el("span", "hud-telemetry__chevron", "\u25be");
  chevron.setAttribute("aria-hidden", "true");
  telemetryToggle.appendChild(chevron);
  summaryBar.append(summaryFps, latLonValue, modeValue, telemetryToggle);

  const telemetryBody = el("div", "hud-telemetry__body");
  telemetryBody.id = "hud-telemetry-body";
  telemetryBody.hidden = true;
  const telemetryTitle = el("h2", "hud-telemetry__title", "Technical Telemetry");
  const grid = el("dl", "hud-telemetry__grid");

  const values = {
    cameraAltitude: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    activeChunks: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    drawCalls: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    triangles: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    buildings: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    trees: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    roads: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    props: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    traffic: el("dd", "hud-telemetry__value", EMPTY_VALUE),
    water: el("dd", "hud-telemetry__value", EMPTY_VALUE),
  };
  values.cameraAltitude.dataset["field"] = "camera-altitude";
  values.activeChunks.dataset["field"] = "active-chunks";
  values.drawCalls.dataset["field"] = "draw-calls";
  values.triangles.dataset["field"] = "triangles";
  values.buildings.dataset["field"] = "buildings";
  values.trees.dataset["field"] = "trees";
  values.roads.dataset["field"] = "roads";
  values.props.dataset["field"] = "props";
  values.traffic.dataset["field"] = "traffic";
  values.water.dataset["field"] = "water";

  const rows: readonly (readonly [string, HTMLElement])[] = [
    ["Active Chunks", values.activeChunks],
    ["Altitude", values.cameraAltitude],
    ["Draw Calls", values.drawCalls],
    ["Triangles", values.triangles],
    ["Buildings", values.buildings],
    ["Trees", values.trees],
    ["Roads", values.roads],
    ["Props", values.props],
    ["Traffic", values.traffic],
    ["Water", values.water],
  ];
  for (const [label, value] of rows) {
    grid.append(el("dt", "hud-telemetry__label", label), value);
  }
  telemetryBody.append(telemetryTitle, grid);
  telemetryCard.append(summaryBar, telemetryBody);

  root.append(explorer, timeCard, telemetryCard);

  // --- State helpers ---------------------------------------------------------
  let expandedLocal = false;
  let activePresetLocal: string | null = null;

  const applyExpanded = (expanded: boolean): void => {
    expandedLocal = expanded;
    telemetryCard.dataset["expanded"] = expanded ? "true" : "false";
    telemetryToggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    telemetryBody.hidden = !expanded;
  };

  const syncCameraMode = (mode: CameraMode): void => {
    orbitButton.classList.toggle("is-active", mode === "orbit");
    orbitButton.setAttribute("aria-pressed", mode === "orbit" ? "true" : "false");
    freeFlyButton.classList.toggle("is-active", mode === "free-fly");
    freeFlyButton.setAttribute("aria-pressed", mode === "free-fly" ? "true" : "false");
    modeValue.textContent = formatMode(mode);
    freeFlyHint.hidden = mode !== "free-fly";
  };

  const syncActiveLandmark = (activePresetId: string | null): void => {
    activePresetLocal = activePresetId;
    for (const entry of landmarkButtons) {
      const active = entry.preset.id === activePresetLocal;
      entry.button.classList.toggle("is-active", active);
      entry.button.setAttribute("aria-pressed", active ? "true" : "false");
    }
  };

  const rebuildLandmarks = (presets: readonly LandmarkPreset[]): void => {
    const signature = presets.map((preset) => `${preset.id}:${preset.hotkey}:${preset.label}`).join("|");
    if (signature === builtLandmarkSignature) {
      return;
    }
    builtLandmarkSignature = signature;
    landmarkRow.replaceChildren();
    landmarkButtons = presets.map((preset) => {
      const button = el("button", "hud-landmark", `${preset.hotkey} ${preset.label}`);
      button.type = "button";
      button.dataset["landmark"] = preset.id;
      button.title = preset.description;
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", () => {
        debug()?.flyToPreset(preset.id);
      });
      landmarkRow.appendChild(button);
      return { preset, button };
    });
    syncActiveLandmark(activePresetLocal);
  };

  const syncLayers = (layers: LayerVisibility): void => {
    for (const entry of layerButtons) {
      const visible = layers[entry.layerKey];
      entry.button.classList.toggle("is-active", visible);
      entry.button.setAttribute("aria-pressed", visible ? "true" : "false");
    }
  };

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

  orbitButton.addEventListener("click", () => {
    debug()?.setCameraMode("orbit");
  });
  freeFlyButton.addEventListener("click", () => {
    debug()?.setCameraMode("free-fly");
  });
  for (const entry of layerButtons) {
    entry.button.addEventListener("click", () => {
      const current = entry.button.getAttribute("aria-pressed") === "true";
      debug()?.setLayerVisibility(entry.layerKey, !current);
    });
  }
  telemetryToggle.addEventListener("click", () => {
    const handle = debug();
    if (handle !== undefined) {
      handle.setTelemetryExpanded(!expandedLocal);
    } else {
      applyExpanded(!expandedLocal);
    }
  });

  const onTelemetryExpanded = (event: Event): void => {
    const detail = (event as CustomEvent<{ expanded?: unknown }>).detail;
    if (typeof detail?.expanded === "boolean") {
      applyExpanded(detail.expanded);
    }
  };
  window.addEventListener(TELEMETRY_EXPANDED_EVENT, onTelemetryExpanded);

  return {
    setWorldName(name: string): void {
      worldLine.textContent = `World: ${name}`;
    },
    setStatus(state: HudStatusState, text: string): void {
      status.dataset["state"] = state;
      status.textContent = text;
    },
    updateTelemetry(telemetrySnapshot: HudTelemetry): void {
      rebuildLandmarks(telemetrySnapshot.landmarks);
      syncCameraMode(telemetrySnapshot.cameraMode);
      syncActiveLandmark(telemetrySnapshot.activePresetId);
      syncLayers(telemetrySnapshot.layers);
      applyExpanded(telemetrySnapshot.telemetryExpanded);
      latLonValue.textContent = `${formatLatitude(telemetrySnapshot.cameraLat)}, ${formatLongitude(telemetrySnapshot.cameraLon)}`;
      fpsValue.textContent = String(Math.round(telemetrySnapshot.fps));
      values.cameraAltitude.textContent = `${telemetrySnapshot.cameraAltitudeMeters.toFixed(HUD_ALTITUDE_DECIMALS)} m`;
      values.activeChunks.textContent = `${telemetrySnapshot.activeChunks.length} / ${telemetrySnapshot.totalChunks} chunks`;
      values.drawCalls.textContent = String(telemetrySnapshot.drawCalls);
      values.triangles.textContent = String(telemetrySnapshot.triangles);
      values.buildings.textContent = telemetrySnapshot.buildingsTotal.toLocaleString("en-US");
      values.trees.textContent = telemetrySnapshot.treesTotal.toLocaleString("en-US");
      values.roads.textContent = telemetrySnapshot.roadsTotal.toLocaleString("en-US");
      values.props.textContent = telemetrySnapshot.propsTotal.toLocaleString("en-US");
      values.traffic.textContent = telemetrySnapshot.trafficVehiclesTotal.toLocaleString("en-US");
      values.water.textContent = telemetrySnapshot.waterPolygonsTotal.toLocaleString("en-US");
      syncTimeOfDay(telemetrySnapshot.timeOfDayHours);
    },
    dispose(): void {
      window.removeEventListener(TELEMETRY_EXPANDED_EVENT, onTelemetryExpanded);
      explorer.remove();
      timeCard.remove();
      telemetryCard.remove();
    },
  };
}
