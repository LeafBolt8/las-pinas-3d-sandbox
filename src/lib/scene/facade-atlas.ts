import * as THREE from "three";
import {
  FACADE_ATLAS_PALETTE,
  PITCHED_ROOF_PALETTE,
  WINDOW_EMISSIVE_COOL,
  WINDOW_EMISSIVE_TINT,
} from "../constants/theme";
import { BUILDING_CONSTANTS } from "../constants/world";

type RgbTuple = readonly [number, number, number];

export type TrimSwatch = "stucco" | "concrete" | "hvac_metal" | "soffit_dark";

export interface FacadeTextureSet {
  readonly map: THREE.CanvasTexture;
  readonly bumpMap: THREE.CanvasTexture;
  readonly roughnessMap: THREE.CanvasTexture;
  readonly emissiveMap: THREE.CanvasTexture;
}

export interface PitchedRoofTextureSet {
  readonly map: THREE.CanvasTexture;
  readonly bumpMap: THREE.CanvasTexture;
  readonly roughnessMap: THREE.CanvasTexture;
}

interface Canvas2D {
  readonly context: CanvasRenderingContext2D;
  readonly canvas: HTMLCanvasElement;
}

interface BandContexts {
  readonly map: CanvasRenderingContext2D;
  readonly bump: CanvasRenderingContext2D;
  readonly rough: CanvasRenderingContext2D;
  readonly emissive: CanvasRenderingContext2D;
}

const BC = BUILDING_CONSTANTS;
const PRNG_MULTIPLIER = 1_664_525;
const PRNG_INCREMENT = 1_013_904_223;
const PRNG_MODULUS = 4_294_967_296;
const FACADE_TEXTURE_SEED = 0x4c50_3301;
const ROOF_TEXTURE_SEED = 0x4c50_3302;
const FACADE_EMISSIVE_SEED = 0x4c50_3304;
const WINDOW_LIT_OCCUPANCY = 0.56;
const WINDOW_COOL_WHITE_CHANCE = 0.28;
const EMISSIVE_BLACK: RgbTuple = [0, 0, 0];
const TRIM_SWATCH_INDEX: Readonly<Record<TrimSwatch, number>> = {
  stucco: 0,
  concrete: 1,
  hvac_metal: 2,
  soffit_dark: 3,
};

export function trimSwatchUv(swatch: TrimSwatch): readonly [number, number, number, number] {
  const size = BC.FACADE_ATLAS_SIZE_PX;
  const tileWidth = BC.TRIM_SWATCH_WIDTH_PX / size;
  const inset = BC.TRIM_SWATCH_INSET_PX / size;
  const index = TRIM_SWATCH_INDEX[swatch];
  const u0 = index * tileWidth + inset;
  const u1 = (index + 1) * tileWidth - inset;
  const topV = 1 - BC.TRIM_BAND_TOP_Y_PX / size;
  const v0 = inset;
  const v1 = topV - inset;
  return [u0, v0, u1, v1] as const;
}

function rgba(color: RgbTuple, alpha = 1): string {
  const red = Math.round(color[0]);
  const green = Math.round(color[1]);
  const blue = Math.round(color[2]);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function gray(value: number): string {
  const channel = Math.round(Math.min(Math.max(value, 0), 1) * 255);
  return `rgb(${channel}, ${channel}, ${channel})`;
}

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (state * PRNG_MULTIPLIER + PRNG_INCREMENT) % PRNG_MODULUS;
    return state / PRNG_MODULUS;
  };
}

function createCanvas(width: number, height: number, label: string): Canvas2D {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new Error(`Could not create 2D canvas context for ${label}`);
  }
  return { context, canvas };
}

function fillRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  color: RgbTuple,
  alpha = 1,
): void {
  ctx.fillStyle = rgba(color, alpha);
  ctx.fillRect(x, y, width, height);
}

function fillGray(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  value: number,
  alpha = 1,
): void {
  ctx.fillStyle = gray(value);
  ctx.globalAlpha = alpha;
  ctx.fillRect(x, y, width, height);
  ctx.globalAlpha = 1;
}

function drawEmissiveWindow(
  emissive: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  panes: number,
  random: () => number,
): void {
  if (random() > WINDOW_LIT_OCCUPANCY) {
    return;
  }
  const tuple = random() < WINDOW_COOL_WHITE_CHANCE ? WINDOW_EMISSIVE_COOL : WINDOW_EMISSIVE_TINT;
  const paneCount = Math.max(1, panes);
  const paneWidth = width / paneCount;
  const halfHeight = height / 2;
  for (let pane = 0; pane < paneCount; pane += 1) {
    const alpha = 0.68 + random() * 0.32;
    const px = x + pane * paneWidth + 4;
    fillRect(emissive, px, y + 4, Math.max(2, paneWidth - 8), Math.max(2, halfHeight - 8), tuple, alpha);
    fillRect(emissive, px, y + halfHeight + 4, Math.max(2, paneWidth - 8), Math.max(2, halfHeight - 8), tuple, alpha * 0.9);
  }
}

function drawSpeckle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  count: number,
  color: RgbTuple,
  maxAlpha: number,
  random: () => number,
): void {
  for (let index = 0; index < count; index += 1) {
    const px = x + random() * width;
    const py = y + random() * height;
    const size = 1 + random() * 2.2;
    fillRect(ctx, px, py, size, size, color, random() * maxAlpha);
  }
}

function drawGraySpeckle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  count: number,
  low: number,
  high: number,
  random: () => number,
): void {
  for (let index = 0; index < count; index += 1) {
    const px = x + random() * width;
    const py = y + random() * height;
    const size = 1 + random() * 2;
    fillGray(ctx, px, py, size, size, low + (high - low) * random(), 0.5);
  }
}

function drawGlazedWindow(
  contexts: BandContexts,
  x: number,
  y: number,
  width: number,
  height: number,
  options: {
    readonly frame: RgbTuple;
    readonly glass: RgbTuple;
    readonly glassLight: RgbTuple;
    readonly glassRough: number;
    readonly frameRough: number;
    readonly bumpWindow: number;
    readonly bumpFrame: number;
    readonly panes: number;
    readonly blinds: boolean;
  },
): void {
  const { map, bump, rough, emissive } = contexts;
  const frameThickness = 10;
  fillRect(map, x - frameThickness, y - frameThickness, width + frameThickness * 2, height + frameThickness * 2, options.frame);
  fillRect(map, x, y, width, height, options.glass);
  const gradient = map.createLinearGradient(x, y, x + width, y + height);
  gradient.addColorStop(0, rgba(options.glassLight, 0.8));
  gradient.addColorStop(0.45, rgba(options.glass, 0.2));
  gradient.addColorStop(1, rgba(options.glass, 0.06));
  map.fillStyle = gradient;
  map.fillRect(x, y, width, height);
  if (options.blinds) {
    const palette = FACADE_ATLAS_PALETTE;
    for (let blind = 0; blind < 5; blind += 1) {
      fillRect(map, x + 6, y + 10 + blind * 16, width - 12, 5, palette.windowBlind, 0.34);
    }
  }
  const mullionStep = width / options.panes;
  for (let pane = 1; pane < options.panes; pane += 1) {
    fillRect(map, x + pane * mullionStep - 3, y, 6, height, options.frame);
  }
  fillRect(map, x, y + height / 2 - 2.5, width, 5, options.frame);
  // Bump: recessed glass, raised frame and mullions.
  fillGray(bump, x - frameThickness, y - frameThickness, width + frameThickness * 2, height + frameThickness * 2, options.bumpFrame);
  fillGray(bump, x, y, width, height, options.bumpWindow);
  for (let pane = 1; pane < options.panes; pane += 1) {
    fillGray(bump, x + pane * mullionStep - 3, y, 6, height, options.bumpFrame);
  }
  fillGray(bump, x, y + height / 2 - 2.5, width, 5, options.bumpFrame);
  // Roughness: glossy panes, semi-satin frames.
  fillGray(rough, x - frameThickness, y - frameThickness, width + frameThickness * 2, height + frameThickness * 2, options.frameRough);
  fillGray(rough, x, y, width, height, options.glassRough);
  for (let pane = 1; pane < options.panes; pane += 1) {
    fillGray(rough, x + pane * mullionStep - 3, y, 6, height, options.frameRough);
  }
  fillGray(rough, x, y + height / 2 - 2.5, width, 5, options.frameRough);
  void emissive;
}

function drawResidentialBand(
  contexts: BandContexts,
  top: number,
  random: () => number,
  emissiveRandom: () => number,
): void {
  const { map, bump, rough, emissive } = contexts;
  const palette = FACADE_ATLAS_PALETTE;
  const width = BC.FACADE_ATLAS_SIZE_PX;
  const bandHeight = BC.FACADE_BAND_HEIGHT_PX;
  const innerTop = top + BC.FACADE_UV_MARGIN_PX + 2;
  const innerHeight = bandHeight - (BC.FACADE_UV_MARGIN_PX + 2) * 2;
  fillRect(map, 0, top, width, bandHeight, palette.stuccoBase);
  drawSpeckle(map, 0, innerTop, width, innerHeight, 2600, palette.stuccoShade, 0.32, random);
  drawSpeckle(map, 0, innerTop, width, innerHeight, 1200, palette.stuccoLight, 0.36, random);
  fillGray(bump, 0, top, width, bandHeight, 0.5);
  drawGraySpeckle(bump, 0, innerTop, width, innerHeight, 2200, 0.44, 0.56, random);
  fillGray(rough, 0, top, width, bandHeight, 0.92);
  // Floor slab seam at the top and clean base shade at the bottom.
  fillRect(map, 0, top, width, 11, palette.slabBand);
  fillRect(map, 0, top + 11, width, 3, palette.stuccoLight, 0.75);
  fillGray(bump, 0, top, width, 11, 0.82);
  fillGray(rough, 0, top, width, 11, 0.86);
  fillRect(map, 0, top + bandHeight - 16, width, 16, palette.stuccoShade, 0.85);
  fillGray(rough, 0, top + bandHeight - 16, width, 16, 0.9);
  const windowTop = top + 96;
  const windowHeight = 118;
  for (const offset of [96, 608, 1120, 1632]) {
    const windowWidth = 256;
    fillRect(map, offset - 16, windowTop - 22, windowWidth + 32, 14, palette.lintelConcrete);
    fillRect(map, offset - 18, windowTop + windowHeight + 10, windowWidth + 36, 16, palette.lintelConcrete);
    fillRect(map, offset - 18, windowTop + windowHeight + 26, windowWidth + 36, 4, palette.stuccoShade, 0.7);
    fillGray(bump, offset - 16, windowTop - 22, windowWidth + 32, 14, 0.86);
    fillGray(bump, offset - 18, windowTop + windowHeight + 10, windowWidth + 36, 16, 0.88);
    drawGlazedWindow(contexts, offset, windowTop, windowWidth, windowHeight, {
      frame: palette.aluminumFrame,
      glass: palette.windowGlass,
      glassLight: palette.windowGlassLight,
      glassRough: 0.16,
      frameRough: 0.38,
      bumpWindow: 0.2,
      bumpFrame: 0.82,
      panes: 2,
      blinds: true,
    });
    drawEmissiveWindow(emissive, offset, windowTop, windowWidth, windowHeight, 2, emissiveRandom);
    // Subtle aluminum window grille hints over the glass.
    for (let grille = 0; grille < 4; grille += 1) {
      fillRect(map, offset + 22, windowTop + 20 + grille * 24, windowWidth - 44, 3, palette.windowGrille, 0.5);
    }
    for (let grille = 1; grille < 4; grille += 1) {
      fillRect(map, offset + (windowWidth * grille) / 4 - 1.5, windowTop + 8, 3, windowHeight - 16, palette.windowGrille, 0.42);
    }
    // Subtle rainwater drip streaks under each sill.
    for (let drip = 0; drip < 6; drip += 1) {
      const dripX = offset - 6 + drip * 48 + random() * 12;
      const dripLength = 26 + random() * 72;
      fillRect(map, dripX, windowTop + windowHeight + 30, 3 + random() * 3, dripLength, palette.stuccoRainDrip, 0.24);
    }
    fillRect(map, offset - 10, windowTop + windowHeight + 34, windowWidth + 20, 10, palette.stuccoRainDrip, 0.16);
  }
  // Small louvered bath/stair vent.
  const ventX = 1912;
  const ventY = top + 112;
  const ventWidth = 92;
  const ventHeight = 92;
  fillRect(map, ventX - 6, ventY - 6, ventWidth + 12, ventHeight + 12, palette.aluminumFrame);
  fillRect(map, ventX, ventY, ventWidth, ventHeight, palette.louver);
  fillGray(bump, ventX - 6, ventY - 6, ventWidth + 12, ventHeight + 12, 0.8);
  fillGray(rough, ventX - 6, ventY - 6, ventWidth + 12, ventHeight + 12, 0.42);
  for (let slat = 0; slat < 10; slat += 1) {
    fillRect(map, ventX + 4, ventY + 5 + slat * 9, ventWidth - 8, 4, palette.windowFrame, 0.8);
    fillGray(bump, ventX + 4, ventY + 5 + slat * 9, ventWidth - 8, 4, 0.78);
    fillGray(bump, ventX + 4, ventY + 9 + slat * 9, ventWidth - 8, 3, 0.28);
  }
}

function drawCommercialStripBand(
  contexts: BandContexts,
  top: number,
  random: () => number,
  emissiveRandom: () => number,
): void {
  const { map, bump, rough, emissive } = contexts;
  const palette = FACADE_ATLAS_PALETTE;
  const width = BC.FACADE_ATLAS_SIZE_PX;
  const bandHeight = BC.FACADE_BAND_HEIGHT_PX;
  fillRect(map, 0, top, width, bandHeight, palette.concreteBase);
  drawSpeckle(map, 0, top + 8, width, bandHeight - 16, 1900, palette.concreteJoint, 0.18, random);
  fillGray(bump, 0, top, width, bandHeight, 0.5);
  drawGraySpeckle(bump, 0, top + 8, width, bandHeight - 16, 1400, 0.45, 0.55, random);
  fillGray(rough, 0, top, width, bandHeight, 0.9);
  // Upper floor: concrete column ribs, tinted windows and AC louver units.
  const columnXs = [0, 640, 1280, 1920];
  for (const columnX of columnXs) {
    fillRect(map, columnX, top, 52, bandHeight, palette.concreteLight);
    fillRect(map, columnX + 44, top, 4, bandHeight, palette.concreteJoint);
    fillRect(map, columnX + 48, top, 3, bandHeight, palette.stuccoShade, 0.5);
    fillGray(bump, columnX, top, 48, bandHeight, 0.86);
    fillGray(rough, columnX, top, 48, bandHeight, 0.86);
  }
  for (const columnX of columnXs) {
    const windowX = columnX + 104;
    fillRect(map, windowX - 8, top + 38, 292, 84, palette.concreteLight);
    drawGlazedWindow(contexts, windowX, top + 46, 276, 68, {
      frame: palette.windowFrame,
      glass: palette.windowGlass,
      glassLight: palette.windowGlassLight,
      glassRough: 0.18,
      frameRough: 0.4,
      bumpWindow: 0.22,
      bumpFrame: 0.8,
      panes: 3,
      blinds: false,
    });
    drawEmissiveWindow(emissive, windowX, top + 46, 276, 68, 3, emissiveRandom);
    const acX = columnX + 444;
    const acY = top + 66;
    fillRect(map, acX - 4, acY - 4, 98, 56, palette.aluminumFrame);
    fillRect(map, acX, acY, 90, 48, palette.acLouver);
    fillGray(bump, acX, acY, 90, 48, 0.78);
    fillGray(rough, acX, acY, 90, 48, 0.45);
    for (let slat = 0; slat < 6; slat += 1) {
      fillRect(map, acX + 4, acY + 4 + slat * 7, 82, 3, palette.windowFrame, 0.75);
      fillGray(bump, acX + 4, acY + 6 + slat * 7, 82, 3, 0.3);
    }
  }
  // Neutral shop signage header bar.
  fillRect(map, 0, top + 162, width, 46, palette.signageHeader);
  fillRect(map, 0, top + 208, width, 6, palette.concreteJoint);
  fillGray(bump, 0, top + 162, width, 46, 0.74);
  fillGray(rough, 0, top + 162, width, 46, 0.7);
  for (let signX = 70; signX < width; signX += 320) {
    fillRect(map, signX, top + 176, 190, 18, palette.concreteLight, 0.45);
  }
  // Ground storefront zone with roll-up shutters and recessed glass display bays.
  const storeTop = top + 214;
  const storeHeight = bandHeight - 214 - 10;
  fillRect(map, 0, storeTop, width, storeHeight, palette.stuccoShade);
  fillGray(rough, 0, storeTop, width, storeHeight, 0.86);
  const shutterBays = [70, 1590];
  for (const shutterX of shutterBays) {
    const shutterWidth = 500;
    fillRect(map, shutterX, storeTop + 8, shutterWidth, storeHeight - 16, palette.rollupShutter);
    fillGray(bump, shutterX, storeTop + 8, shutterWidth, storeHeight - 16, 0.55);
    fillGray(rough, shutterX, storeTop + 8, shutterWidth, storeHeight - 16, 0.5);
    for (let slatY = storeTop + 14; slatY < storeTop + storeHeight - 18; slatY += 9) {
      fillRect(map, shutterX + 6, slatY, shutterWidth - 12, 3, palette.rollupShutterDark, 0.8);
      fillGray(bump, shutterX + 6, slatY, shutterWidth - 12, 3, 0.74);
      fillGray(bump, shutterX + 6, slatY + 3, shutterWidth - 12, 4, 0.36);
    }
  }
  const glassBays: readonly (readonly [number, number])[] = [
    [622, 590],
    [1320, 196],
  ];
  for (const bay of glassBays) {
    const bayX = bay[0];
    const bayWidth = bay[1];
    fillRect(map, bayX - 8, storeTop + 4, bayWidth + 16, storeHeight - 8, palette.aluminumFrame);
    fillRect(map, bayX, storeTop + 10, bayWidth, storeHeight - 20, palette.storefrontGlass);
    const glow = map.createLinearGradient(bayX, storeTop + 10, bayX + bayWidth, storeTop + storeHeight - 10);
    glow.addColorStop(0, rgba(palette.storefrontReflection, 0.75));
    glow.addColorStop(0.5, rgba(palette.storefrontGlass, 0.18));
    glow.addColorStop(1, rgba(palette.storefrontReflection, 0.32));
    map.fillStyle = glow;
    map.fillRect(bayX, storeTop + 10, bayWidth, storeHeight - 20);
    fillGray(bump, bayX, storeTop + 10, bayWidth, storeHeight - 20, 0.2);
    fillGray(rough, bayX, storeTop + 10, bayWidth, storeHeight - 20, 0.18);
    const mullions = Math.max(2, Math.round(bayWidth / 140));
    for (let mullion = 1; mullion < mullions; mullion += 1) {
      const mullionX = bayX + (bayWidth * mullion) / mullions;
      fillRect(map, mullionX - 4, storeTop + 10, 8, storeHeight - 20, palette.aluminumFrame);
      fillGray(bump, mullionX - 4, storeTop + 10, 8, storeHeight - 20, 0.8);
      fillGray(rough, mullionX - 4, storeTop + 10, 8, storeHeight - 20, 0.42);
    }
    drawEmissiveWindow(emissive, bayX, storeTop + 10, bayWidth, storeHeight - 20, mullions, emissiveRandom);
  }
  // Storefront concrete pilasters across the ground zone.
  for (const pierX of [0, 586, 1290, 1536, 2004]) {
    fillRect(map, pierX, storeTop - 4, 28, storeHeight + 4, palette.concreteLight);
    fillGray(bump, pierX, storeTop - 4, 28, storeHeight + 4, 0.85);
    fillGray(rough, pierX, storeTop - 4, 28, storeHeight + 4, 0.88);
  }
}

function drawCommercialLargeBand(
  contexts: BandContexts,
  top: number,
  random: () => number,
  emissiveRandom: () => number,
): void {
  const { map, bump, rough, emissive } = contexts;
  const palette = FACADE_ATLAS_PALETTE;
  const width = BC.FACADE_ATLAS_SIZE_PX;
  const bandHeight = BC.FACADE_BAND_HEIGHT_PX;
  fillRect(map, 0, top, width, bandHeight, palette.precastBase);
  drawSpeckle(map, 0, top + 8, width, bandHeight - 16, 1900, palette.precastJoint, 0.14, random);
  fillGray(bump, 0, top, width, bandHeight, 0.5);
  drawGraySpeckle(bump, 0, top + 8, width, bandHeight - 16, 1200, 0.45, 0.55, random);
  fillGray(rough, 0, top, width, bandHeight, 0.88);
  // Horizontal reveal seams.
  for (const seamY of [top + 12, top + 120, top + 236, top + 412]) {
    fillRect(map, 0, seamY, width, 4, palette.precastJoint, 0.85);
    fillRect(map, 0, seamY + 4, width, 3, palette.precastLight, 0.7);
    fillGray(bump, 0, seamY, width, 4, 0.26);
    fillGray(rough, 0, seamY, width, 4, 0.7);
  }
  // Precast panel grid with raised vertical architectural fins every bay.
  for (let x = 0; x < width; x += 256) {
    fillRect(map, x, top, 4, bandHeight, palette.precastJoint, 0.6);
    fillRect(map, x + 4, top, 3, bandHeight, palette.precastLight, 0.6);
    const finWidth = 30;
    fillRect(map, x - 2, top, finWidth, bandHeight, palette.precastWarm);
    fillRect(map, x + finWidth - 4, top, 4, bandHeight, palette.precastJoint);
    fillRect(map, x + 2, top, 5, bandHeight, palette.precastLight, 0.75);
    fillGray(bump, x - 2, top, finWidth, bandHeight, 0.86);
    fillGray(rough, x, top, finWidth, bandHeight, 0.86);
  }
  // High clerestory ribbon windows along the upper wall.
  const clerestoryTop = top + 40;
  const clerestoryHeight = 58;
  for (let x = 0; x < width; x += 256) {
    const glassX = x + 42;
    const glassWidth = 196;
    fillRect(map, glassX - 6, clerestoryTop - 6, glassWidth + 12, clerestoryHeight + 12, palette.aluminumFrame);
    fillRect(map, glassX, clerestoryTop, glassWidth, clerestoryHeight, palette.arcadeGlass);
    const glow = map.createLinearGradient(glassX, clerestoryTop, glassX, clerestoryTop + clerestoryHeight);
    glow.addColorStop(0, rgba(palette.arcadeGlassLight, 0.72));
    glow.addColorStop(0.55, rgba(palette.arcadeGlass, 0.22));
    glow.addColorStop(1, rgba(palette.arcadeGlass, 0.08));
    map.fillStyle = glow;
    map.fillRect(glassX, clerestoryTop, glassWidth, clerestoryHeight);
    fillRect(map, glassX + glassWidth / 2 - 2.5, clerestoryTop, 5, clerestoryHeight, palette.aluminumFrame);
    fillGray(bump, glassX, clerestoryTop, glassWidth, clerestoryHeight, 0.18);
    fillGray(bump, glassX - 6, clerestoryTop - 6, glassWidth + 12, 6, 0.8);
    fillGray(bump, glassX - 6, clerestoryTop + clerestoryHeight, glassWidth + 12, 6, 0.8);
    fillGray(rough, glassX, clerestoryTop, glassWidth, clerestoryHeight, 0.15);
    fillGray(rough, glassX - 6, clerestoryTop - 6, glassWidth + 12, clerestoryHeight + 12, 0.36);
    drawEmissiveWindow(emissive, glassX, clerestoryTop, glassWidth, clerestoryHeight, 2, emissiveRandom);
  }
  // Warm horizontal accent band and blank precast panel row.
  fillRect(map, 0, top + 130, width, 20, palette.precastWarm);
  fillRect(map, 0, top + 150, width, 4, palette.precastJoint, 0.8);
  fillGray(bump, 0, top + 130, width, 20, 0.76);
  fillGray(rough, 0, top + 130, width, 20, 0.82);
  for (let x = 0; x < width; x += 512) {
    fillRect(map, x + 40, top + 176, 400, 5, palette.precastJoint, 0.45);
  }
  // Sleek blue-gray tinted glass entrance arcade along the lower edge.
  const arcadeTop = top + 268;
  const arcadeHeight = 128;
  fillRect(map, 0, arcadeTop - 14, width, 14, palette.aluminumFrame);
  fillRect(map, 0, arcadeTop - 16, width, 4, palette.precastJoint);
  fillGray(bump, 0, arcadeTop - 14, width, 14, 0.84);
  fillGray(rough, 0, arcadeTop - 14, width, 14, 0.36);
  for (let x = 0; x < width; x += 256) {
    const bayX = x + 38;
    const bayWidth = 188;
    fillRect(map, bayX - 4, arcadeTop, bayWidth + 8, arcadeHeight, palette.aluminumFrame);
    fillRect(map, bayX, arcadeTop + 4, bayWidth, arcadeHeight - 8, palette.arcadeGlass);
    const glow = map.createLinearGradient(bayX, arcadeTop, bayX, arcadeTop + arcadeHeight);
    glow.addColorStop(0, rgba(palette.arcadeGlassLight, 0.82));
    glow.addColorStop(0.4, rgba(palette.arcadeGlass, 0.2));
    glow.addColorStop(1, rgba(palette.arcadeGlass, 0.08));
    map.fillStyle = glow;
    map.fillRect(bayX, arcadeTop + 4, bayWidth, arcadeHeight - 8);
    fillRect(map, bayX + bayWidth / 2 - 2.5, arcadeTop + 4, 5, arcadeHeight - 8, palette.aluminumFrame);
    fillGray(bump, bayX, arcadeTop + 4, bayWidth, arcadeHeight - 8, 0.16);
    fillGray(rough, bayX, arcadeTop + 4, bayWidth, arcadeHeight - 8, 0.15);
    drawEmissiveWindow(emissive, bayX, arcadeTop + 4, bayWidth, arcadeHeight - 8, 2, emissiveRandom);
  }
  fillRect(map, 0, top + bandHeight - 18, width, 18, palette.precastWarm);
  fillGray(bump, 0, top + bandHeight - 18, width, 18, 0.72);
  fillGray(rough, 0, top + bandHeight - 18, width, 18, 0.86);
  // Subtle corner/pilaster tone accent runs inside the fins.
  for (let x = 0; x < width; x += 256) {
    fillRect(map, x + 8, top + 4, 5, bandHeight - 8, palette.precastLight, 0.5);
  }
}

function drawMidriseCondoBand(
  contexts: BandContexts,
  top: number,
  random: () => number,
  emissiveRandom: () => number,
): void {
  const { map, bump, rough, emissive } = contexts;
  const palette = FACADE_ATLAS_PALETTE;
  const width = BC.FACADE_ATLAS_SIZE_PX;
  const bandHeight = BC.FACADE_BAND_HEIGHT_PX;
  const towerBottom = top + Math.round(bandHeight * (1 - BC.CONDO_LOBBY_BAND_FRACTION));
  fillRect(map, 0, top, width, bandHeight, palette.stuccoBase);
  drawSpeckle(map, 0, top + 8, width, towerBottom - top - 8, 1300, palette.stuccoShade, 0.2, random);
  fillGray(bump, 0, top, width, bandHeight, 0.5);
  fillGray(rough, 0, top, width, bandHeight, 0.88);
  // Tower floors: bright SMDC-style warm cream concrete grid with tight dark-glazed
  // recessed window/balcony bays separated by crisp light vertical mullions and slab ribs.
  const towerHeight = towerBottom - top;
  fillRect(map, 0, top, width, towerHeight, palette.condoMullion);
  drawSpeckle(map, 0, top + 8, width, towerHeight - 16, 900, palette.stuccoShade, 0.12, random);
  // Horizontal slab ribs divide the facade into four tight residential floor rows.
  const rowCount = 4;
  const rowHeight = towerHeight / rowCount;
  for (let row = 0; row < rowCount; row += 1) {
    const rowTop = top + row * rowHeight;
    const rowBottom = rowTop + rowHeight;
    for (let bay = 0; bay < width; bay += 128) {
      const recessX = bay + 17;
      const recessWidth = 94;
      const recessTop = rowTop + 15;
      const recessHeight = rowHeight - 30;
      const recessBottom = recessTop + recessHeight;
      // Deep recessed glazing and shaded balcony cavity.
      fillRect(map, recessX - 3, recessTop - 3, recessWidth + 6, recessHeight + 6, palette.condoRecess);
      fillRect(map, recessX, recessTop, recessWidth, recessHeight, palette.condoRecess);
      const glow = map.createLinearGradient(recessX, recessTop, recessX + recessWidth, recessTop + recessHeight);
      glow.addColorStop(0, rgba(palette.condoRecessLight, 0.72));
      glow.addColorStop(0.45, rgba(palette.condoRecess, 0.24));
      glow.addColorStop(1, rgba(palette.condoRecess, 0.08));
      map.fillStyle = glow;
      map.fillRect(recessX, recessTop, recessWidth, recessHeight);
      fillGray(bump, recessX - 3, recessTop - 3, recessWidth + 6, recessHeight + 6, 0.78);
      fillGray(bump, recessX, recessTop, recessWidth, recessHeight, 0.16);
      fillGray(rough, recessX, recessTop, recessWidth, recessHeight, 0.15);
      // Crisp light center mullion inside each glazed slot.
      fillRect(map, recessX + recessWidth / 2 - 2.5, recessTop, 5, recessHeight, palette.condoMullion);
      fillGray(bump, recessX + recessWidth / 2 - 2.5, recessTop, 5, recessHeight, 0.74);
      // Lower balcony glass balustrade and bright rail.
      const railTop = recessTop + Math.round(recessHeight * 0.56);
      fillRect(map, recessX, railTop, recessWidth, recessHeight - (railTop - recessTop), palette.condoGlassLight, 0.42);
      fillRect(map, recessX, railTop, recessWidth, 5, palette.condoRail);
      fillGray(bump, recessX, railTop, recessWidth, 5, 0.62);
      fillGray(bump, recessX, railTop + 5, recessWidth, recessHeight - (railTop - recessTop) - 5, 0.36);
      fillGray(rough, recessX, railTop, recessWidth, recessHeight - (railTop - recessTop), 0.2);
      // Vertical balustrade dividers keep the bay reading as a fine grid.
      for (let bar = recessX + 18; bar < recessX + recessWidth - 8; bar += 26) {
        fillRect(map, bar, railTop + 5, 3, recessHeight - (railTop - recessTop) - 5, palette.condoRail, 0.85);
        fillGray(bump, bar, railTop + 5, 3, recessHeight - (railTop - recessTop) - 5, 0.54);
      }
      // Small AC ledge shadow in every alternate bay.
      if ((bay / 128 + row) % 3 === 0) {
        fillRect(map, recessX + 8, recessBottom - 12, recessWidth - 16, 8, palette.acLedgeDark, 0.85);
        fillGray(bump, recessX + 8, recessBottom - 12, recessWidth - 16, 8, 0.34);
      }
      drawEmissiveWindow(emissive, recessX, recessTop, recessWidth, recessHeight, 2, emissiveRandom);
    }
    // Bright horizontal slab rib with subtle shadow line below.
    fillRect(map, 0, rowBottom - 9, width, 12, palette.condoSlabHighlight);
    fillRect(map, 0, rowBottom + 3, width, 3, palette.stuccoShade, 0.55);
    fillGray(bump, 0, rowBottom - 9, width, 12, 0.86);
    fillGray(rough, 0, rowBottom - 9, width, 12, 0.84);
  }
  // Crisp bright vertical mullions every bay across the whole tower.
  for (let bay = 0; bay <= width; bay += 128) {
    const pierX = bay - 5;
    fillRect(map, pierX, top, 17, towerHeight, palette.condoMullion);
    fillRect(map, pierX + 13, top, 4, towerHeight, palette.stuccoShade, 0.42);
    fillRect(map, pierX + 3, top, 3, towerHeight, palette.railingLight, 0.75);
    fillGray(bump, pierX, top, 17, towerHeight, 0.88);
    fillGray(rough, pierX, top, 17, towerHeight, 0.86);
  }
  // Bright roof-line/cornice slab at the top of the tower.
  fillRect(map, 0, top, width, 14, palette.condoSlabHighlight);
  fillRect(map, 0, top + 14, width, 3, palette.stuccoShade, 0.45);
  fillGray(bump, 0, top, width, 14, 0.86);
  // Ground-floor lobby glazing base.
  const lobbyTop = towerBottom;
  const lobbyHeight = top + bandHeight - towerBottom;
  fillRect(map, 0, lobbyTop, width, 14, palette.precastLight);
  fillRect(map, 0, lobbyTop + 14, width, lobbyHeight - 14, palette.lobbyGlass);
  const lobbyGlow = map.createLinearGradient(0, lobbyTop + 14, width, lobbyTop + lobbyHeight);
  lobbyGlow.addColorStop(0, rgba(palette.lobbyGlassLight, 0.6));
  lobbyGlow.addColorStop(0.5, rgba(palette.lobbyGlass, 0.2));
  lobbyGlow.addColorStop(1, rgba(palette.lobbyGlassLight, 0.34));
  map.fillStyle = lobbyGlow;
  map.fillRect(0, lobbyTop + 14, width, lobbyHeight - 26);
  fillGray(bump, 0, lobbyTop + 14, width, lobbyHeight - 14, 0.12);
  fillGray(rough, 0, lobbyTop + 14, width, lobbyHeight - 14, 0.16);
  for (let mullion = 0; mullion <= width; mullion += 128) {
    fillRect(map, mullion - 4, lobbyTop + 14, 8, lobbyHeight - 14, palette.aluminumFrame);
    fillGray(bump, mullion - 4, lobbyTop + 14, 8, lobbyHeight - 14, 0.8);
    fillGray(rough, mullion - 4, lobbyTop + 14, 8, lobbyHeight - 14, 0.38);
    if (mullion < width) {
      drawEmissiveWindow(emissive, mullion + 4, lobbyTop + 14, 120, lobbyHeight - 26, 1, emissiveRandom);
    }
  }
  fillRect(map, 0, lobbyTop + lobbyHeight - 12, width, 12, palette.concreteJoint);
  fillGray(bump, 0, lobbyTop + lobbyHeight - 12, width, 12, 0.7);
  fillGray(rough, 0, lobbyTop + lobbyHeight - 12, width, 12, 0.86);
  fillRect(map, 0, lobbyTop - 4, width, 4, palette.precastLight, 0.8);
}

function drawTrimBand(contexts: BandContexts, random: () => number): void {
  const { map, bump, rough } = contexts;
  const palette = FACADE_ATLAS_PALETTE;
  const top = BC.TRIM_BAND_TOP_Y_PX;
  const height = BC.TRIM_BAND_HEIGHT_PX;
  const tileWidth = BC.TRIM_SWATCH_WIDTH_PX;
  const inset = BC.TRIM_SWATCH_INSET_PX + 4;
  const innerHeight = height - inset * 2;
  const tiles: readonly TrimSwatch[] = ["stucco", "concrete", "hvac_metal", "soffit_dark"];
  for (const swatch of tiles) {
    const tileX = TRIM_SWATCH_INDEX[swatch] * tileWidth;
    const x = tileX + inset;
    const y = top + inset;
    const w = tileWidth - inset * 2;
    fillGray(bump, tileX, top, tileWidth, height, 0.5);
    fillGray(rough, tileX, top, tileWidth, height, 0.88);
    if (swatch === "stucco") {
      fillRect(map, x, y, w, innerHeight, palette.trimStucco);
      drawSpeckle(map, x, y, w, innerHeight, 900, palette.stuccoShade, 0.3, random);
      drawSpeckle(map, x, y, w, innerHeight, 420, palette.stuccoLight, 0.36, random);
      drawGraySpeckle(bump, x, y, w, innerHeight, 700, 0.44, 0.56, random);
      fillGray(rough, x, y, w, innerHeight, 0.92);
      fillRect(map, x + w - 10, y, 4, innerHeight, palette.stuccoShade, 0.4);
    } else if (swatch === "concrete") {
      fillRect(map, x, y, w, innerHeight, palette.trimConcrete);
      drawSpeckle(map, x, y, w, innerHeight, 760, palette.trimConcreteJoint, 0.2, random);
      drawSpeckle(map, x, y, w, innerHeight, 320, palette.trimConcreteLight, 0.3, random);
      drawGraySpeckle(bump, x, y, w, innerHeight, 600, 0.45, 0.55, random);
      fillGray(rough, x, y, w, innerHeight, 0.88);
      for (let line = 1; line < 4; line += 1) {
        const lineY = y + (innerHeight * line) / 4;
        fillRect(map, x, lineY, w, 3, palette.trimConcreteJoint, 0.35);
        fillGray(bump, x, lineY, w, 3, 0.32);
        fillGray(rough, x, lineY, w, 3, 0.72);
      }
      fillRect(map, x, y, 10, innerHeight, palette.trimConcreteLight, 0.5);
    } else if (swatch === "hvac_metal") {
      fillRect(map, x, y, w, innerHeight, palette.trimMetalBase);
      for (let streak = 0; streak < 260; streak += 1) {
        const streakX = x + random() * w;
        const streakWidth = 1 + random() * 2.5;
        const streakHeight = 20 + random() * 110;
        const streakY = y + random() * (innerHeight - 20);
        fillRect(map, streakX, streakY, streakWidth, streakHeight, random() > 0.5 ? palette.trimMetalLight : palette.trimMetalDark, 0.16);
      }
      for (let slatY = y + 8; slatY < y + innerHeight - 10; slatY += 20) {
        fillRect(map, x, slatY, w, 4, palette.trimMetalLouverShadow, 0.75);
        fillRect(map, x, slatY + 4, w, 3, palette.trimMetalLight, 0.55);
        fillGray(bump, x, slatY, w, 4, 0.2);
        fillGray(bump, x, slatY + 4, w, 4, 0.82);
        fillGray(rough, x, slatY, w, 4, 0.68);
        fillGray(rough, x, slatY + 4, w, 4, 0.42);
      }
      fillGray(bump, x, y, 8, innerHeight, 0.78);
      fillGray(rough, x, y, w, 6, 0.45);
    } else {
      fillRect(map, x, y, w, innerHeight, palette.trimSoffitBase);
      fillRect(map, x, y + innerHeight - 26, w, 26, palette.trimSoffitDark, 0.65);
      drawSpeckle(map, x, y, w, innerHeight, 420, palette.trimSoffitDark, 0.35, random);
      fillGray(rough, x, y, w, innerHeight, 0.86);
      for (let slatY = y + 10; slatY < y + innerHeight - 12; slatY += 16) {
        fillRect(map, x, slatY, w, 4, palette.trimSoffitDark, 0.85);
        fillRect(map, x, slatY + 4, w, 3, palette.trimSoffitLouver, 0.65);
        fillGray(bump, x, slatY, w, 4, 0.16);
        fillGray(bump, x, slatY + 4, w, 4, 0.74);
        fillGray(rough, x, slatY, w, 4, 0.74);
        fillGray(rough, x, slatY + 4, w, 4, 0.58);
      }
    }
  }
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  name: string,
  colorSpace: THREE.ColorSpace,
  wrapS: THREE.Wrapping,
  wrapT: THREE.Wrapping,
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.name = name;
  texture.colorSpace = colorSpace;
  texture.wrapS = wrapS;
  texture.wrapT = wrapT;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = BC.FACADE_ANISOTROPY;
  texture.needsUpdate = true;
  return texture;
}

export function createLasPinasFacadeTextureSet(): FacadeTextureSet {
  const size = BC.FACADE_ATLAS_SIZE_PX;
  const bandHeight = BC.FACADE_BAND_HEIGHT_PX;
  const mapCanvas = createCanvas(size, size, "Las Piñas facade map");
  const bumpCanvas = createCanvas(size, size, "Las Piñas facade bump");
  const roughCanvas = createCanvas(size, size, "Las Piñas facade roughness");
  const emissiveCanvas = createCanvas(size, size, "Las Piñas facade emissive");
  const contexts: BandContexts = {
    map: mapCanvas.context,
    bump: bumpCanvas.context,
    rough: roughCanvas.context,
    emissive: emissiveCanvas.context,
  };
  fillRect(contexts.emissive, 0, 0, size, size, EMISSIVE_BLACK);
  const random = createSeededRandom(FACADE_TEXTURE_SEED);
  const emissiveRandom = createSeededRandom(FACADE_EMISSIVE_SEED);
  drawResidentialBand(contexts, 0, random, emissiveRandom);
  drawCommercialStripBand(contexts, bandHeight, random, emissiveRandom);
  drawCommercialLargeBand(contexts, bandHeight * 2, random, emissiveRandom);
  drawMidriseCondoBand(contexts, bandHeight * 3, random, emissiveRandom);
  drawTrimBand(contexts, random);
  return {
    map: finalizeTexture(mapCanvas.canvas, "las-pinas-facade-map", THREE.SRGBColorSpace, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping),
    bumpMap: finalizeTexture(bumpCanvas.canvas, "las-pinas-facade-bump", THREE.NoColorSpace, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping),
    roughnessMap: finalizeTexture(roughCanvas.canvas, "las-pinas-facade-roughness", THREE.NoColorSpace, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping),
    emissiveMap: finalizeTexture(emissiveCanvas.canvas, "las-pinas-facade-emissive", THREE.SRGBColorSpace, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping),
  };
}

export function createLasPinasFacadeAtlas(): THREE.CanvasTexture {
  return createLasPinasFacadeTextureSet().map;
}

export function createPitchedRoofTextureSet(): PitchedRoofTextureSet {
  const size = BC.ROOF_TEXTURE_SIZE_PX;
  const mapCanvas = createCanvas(size, size, "corrugated roof map");
  const bumpCanvas = createCanvas(size, size, "corrugated roof bump");
  const roughCanvas = createCanvas(size, size, "corrugated roof roughness");
  const map = mapCanvas.context;
  const bump = bumpCanvas.context;
  const rough = roughCanvas.context;
  const palette = PITCHED_ROOF_PALETTE;
  const random = createSeededRandom(ROOF_TEXTURE_SEED);
  const ribPeriod = 32;
  const lapPeriod = 256;
  fillRect(map, 0, 0, size, size, palette.base);
  fillGray(bump, 0, 0, size, size, 0.5);
  fillGray(rough, 0, 0, size, size, 0.62);
  for (let x = 0; x < size; x += ribPeriod) {
    fillRect(map, x, 0, 6, size, palette.ribHighlight);
    fillRect(map, x + 6, 0, 8, size, palette.base);
    fillRect(map, x + 14, 0, 11, size, palette.ribShadow);
    fillRect(map, x + 25, 0, 7, size, palette.base);
    fillGray(bump, x, 0, 7, size, 0.88);
    fillGray(bump, x + 7, 0, 7, size, 0.58);
    fillGray(bump, x + 14, 0, 11, size, 0.2);
    fillGray(bump, x + 25, 0, 7, size, 0.42);
    fillGray(rough, x, 0, 7, size, 0.5);
    fillGray(rough, x + 7, 0, 7, size, 0.56);
    fillGray(rough, x + 14, 0, 11, size, 0.64);
    fillGray(rough, x + 25, 0, 7, size, 0.6);
  }
  for (let y = 0; y < size; y += lapPeriod) {
    fillRect(map, 0, y, size, 4, palette.lapSeam, 0.92);
    fillRect(map, 0, y + 4, size, 3, palette.ribHighlight, 0.55);
    fillRect(map, 0, y + 7, size, 5, palette.ribShadow, 0.4);
    fillGray(bump, 0, y, size, 4, 0.16);
    fillGray(bump, 0, y + 4, size, 3, 0.7);
    fillGray(rough, 0, y, size, 4, 0.68);
    fillGray(rough, 0, y + 4, size, 3, 0.54);
    for (let fx = 16; fx < size; fx += ribPeriod) {
      fillRect(map, fx, y + 2, 6, 6, palette.fastener, 0.85);
      fillGray(bump, fx, y + 2, 6, 6, 0.86);
      fillGray(rough, fx, y + 2, 6, 6, 0.42);
    }
  }
  for (let streak = 0; streak < 420; streak += 1) {
    const x = random() * size;
    const y = random() * size;
    const width = 2 + random() * 5;
    const height = 22 + random() * 96;
    fillRect(map, x, y, width, height, random() > 0.78 ? palette.rustStreak : palette.weathering, 0.08 + random() * 0.16);
  }
  // Darker seam grime collects along the horizontal lap seams.
  for (let y = 0; y < size; y += lapPeriod) {
    for (let patch = 0; patch < 7; patch += 1) {
      const px = random() * size;
      const pw = 18 + random() * 90;
      fillRect(map, px, y, pw, 5, palette.lapSeam, 0.38);
    }
  }
  return {
    map: finalizeTexture(mapCanvas.canvas, "pitched-roof-corrugated-map", THREE.SRGBColorSpace, THREE.RepeatWrapping, THREE.RepeatWrapping),
    bumpMap: finalizeTexture(bumpCanvas.canvas, "pitched-roof-corrugated-bump", THREE.NoColorSpace, THREE.RepeatWrapping, THREE.RepeatWrapping),
    roughnessMap: finalizeTexture(roughCanvas.canvas, "pitched-roof-corrugated-roughness", THREE.NoColorSpace, THREE.RepeatWrapping, THREE.RepeatWrapping),
  };
}

export function createPitchedRoofTexture(): THREE.CanvasTexture {
  return createPitchedRoofTextureSet().map;
}
