import "./styles/hud.css";
import { applyHudTheme } from "./lib/constants/theme";
import { mountSandboxApp } from "./lib/scene/sandbox-app";
import { resolveWorldId } from "./lib/world/loader";
import { createHud } from "./ui/hud";

function bootstrap(): void {
  applyHudTheme(document.documentElement);

  const appRoot = document.getElementById("app");
  if (appRoot === null) {
    throw new Error("Missing #app root element");
  }

  const hudRoot = document.createElement("div");
  hudRoot.className = "hud-root";
  appRoot.appendChild(hudRoot);

  const hud = createHud(hudRoot);
  const worldId = resolveWorldId(window.location.search);
  hud.setWorldName(worldId);
  hud.setStatus("loading", "Loading terrain");

  void mountSandboxApp({
    container: appRoot,
    onWorldName: (name) => {
      hud.setWorldName(name);
    },
    onTelemetry: (telemetry) => {
      hud.updateTelemetry(telemetry);
    },
  })
    .then(() => {
      hud.setStatus("ready", "Ready");
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      hud.setStatus("error", message);
    });
}

bootstrap();
