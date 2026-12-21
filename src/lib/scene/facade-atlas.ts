import * as THREE from "three";
import { FACADE_ATLAS_PALETTE, PITCHED_ROOF_PALETTE } from "../constants/theme";
import { BUILDING_CONSTANTS } from "../constants/world";

type RgbTuple = readonly [number, number, number];

interface Canvas2D {
  readonly context: CanvasRenderingContext2D;
  readonly canvas: HTMLCanvasElement;
}

const PRNG_MULTIPLIER = 1_664_525;
const PRNG_INCREMENT = 1_013_904_223;
const PRNG_MODULUS = 4_294_967_296;
const FACADE_TEXTURE_SEED = 0x4c50_3301;
const ROOF_TEXTURE_SEED = 0x4c50_3302;

function rgba(color: RgbTuple, alpha = 1): string {
  const red = Math.round(color[0]);
  const green = Math.round(color[1]);
  const blue = Math.round(color[2]);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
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

function drawSpeckle(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  count: number,
  color: RgbTuple,
  maxAlpha: number,
  random: () => number,
): void {
  for (let index = 0; index < count; index += 1) {
    const x = random() * width;
    const y = random() * height;
    const size = 1 + random() * 2;
    fillRect(ctx, x, y, size, size, color, random() * maxAlpha);
  }
}

function drawWindow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  frame: RgbTuple,
  glass: RgbTuple,
  glassLight: RgbTuple,
): void {
  fillRect(ctx, x - 6, y - 6, width + 12, height + 12, frame);
  fillRect(ctx, x, y, width, height, glass);
  const gradient = ctx.createLinearGradient(x, y, x + width, y + height);
  gradient.addColorStop(0, rgba(glassLight, 0.75));
  gradient.addColorStop(0.45, rgba(glass, 0.2));
  gradient.addColorStop(1, rgba(glass, 0.05));
  ctx.fillStyle = gradient;
  ctx.fillRect(x, y, width, height);
  fillRect(ctx, x + width / 2 - 2, y, 4, height, frame);
  fillRect(ctx, x, y + height / 2 - 2, width, 4, frame);
}

function drawResidentialBand(ctx: CanvasRenderingContext2D, top: number, random: () => number): void {
  const bandHeight = BUILDING_CONSTANTS.FACADE_BAND_HEIGHT_PX;
  const palette = FACADE_ATLAS_PALETTE;
  fillRect(ctx, 0, top, 1024, bandHeight, palette.stuccoBase);
  drawSpeckle(ctx, 1024, bandHeight, 900, palette.stuccoShade, 0.35, random);
  drawSpeckle(ctx, 1024, bandHeight, 420, palette.stuccoLight, 0.4, random);
  for (let x = 0; x < 1024; x += 256) {
    ctx.save();
    ctx.translate(0, top);
    fillRect(ctx, x, 0, 3, bandHeight, palette.stuccoShade, 0.55);
    fillRect(ctx, x + 3, 0, 2, bandHeight, palette.stuccoLight, 0.6);
    ctx.restore();
  }
  fillRect(ctx, 0, top, 1024, 12, palette.slabBand);
  fillRect(ctx, 0, top + 12, 1024, 3, palette.stuccoLight, 0.7);
  fillRect(ctx, 0, top + bandHeight - 20, 1024, 20, palette.stuccoShade);
  const windowTop = top + 66;
  for (const offset of [96, 568]) {
    drawWindow(ctx, offset, windowTop, 224, 104, palette.windowFrame, palette.windowGlass, palette.windowGlassLight);
  }
  const louverX = 876;
  fillRect(ctx, louverX - 5, windowTop - 5, 108, 114, palette.windowFrame);
  fillRect(ctx, louverX, windowTop, 98, 104, palette.louver);
  for (let slat = 0; slat < 13; slat += 1) {
    fillRect(ctx, louverX + 4, windowTop + 4 + slat * 8, 90, 3, palette.windowFrame, 0.8);
    fillRect(ctx, louverX + 4, windowTop + 7 + slat * 8, 90, 3, palette.windowGlass, 0.35);
  }
}

function drawCommercialStripBand(ctx: CanvasRenderingContext2D, top: number, random: () => number): void {
  const bandHeight = BUILDING_CONSTANTS.FACADE_BAND_HEIGHT_PX;
  const palette = FACADE_ATLAS_PALETTE;
  fillRect(ctx, 0, top, 1024, bandHeight, palette.concreteBase);
  drawSpeckle(ctx, 1024, bandHeight, 700, palette.concreteJoint, 0.18, random);
  // Ground storefront half (canvas y from top + 140 to top + bandHeight).
  const storeTop = top + 140;
  fillRect(ctx, 0, storeTop, 1024, bandHeight - 140, palette.stuccoShade);
  // Steel roll-up shutter.
  fillRect(ctx, 40, storeTop + 18, 360, bandHeight - 172, palette.rollupShutter);
  for (let y = storeTop + 24; y < storeTop + bandHeight - 44; y += 10) {
    fillRect(ctx, 46, y, 348, 3, palette.rollupShutterDark, 0.85);
    fillRect(ctx, 46, y + 3, 348, 3, palette.stuccoLight, 0.35);
  }
  // Storefront glass with mullions.
  fillRect(ctx, 448, storeTop + 18, 336, bandHeight - 172, palette.storefrontGlass);
  const glassGlow = ctx.createLinearGradient(448, storeTop + 18, 784, storeTop + bandHeight - 40);
  glassGlow.addColorStop(0, rgba(palette.storefrontReflection, 0.85));
  glassGlow.addColorStop(0.5, rgba(palette.storefrontGlass, 0.15));
  glassGlow.addColorStop(1, rgba(palette.storefrontReflection, 0.35));
  ctx.fillStyle = glassGlow;
  ctx.fillRect(448, storeTop + 18, 336, bandHeight - 172);
  for (const mullion of [560, 672]) {
    fillRect(ctx, mullion - 4, storeTop + 18, 8, bandHeight - 172, palette.rollupShutter);
  }
  fillRect(ctx, 820, storeTop + 18, 150, bandHeight - 172, palette.storefrontGlass);
  fillRect(ctx, 812, storeTop + 18, 8, bandHeight - 172, palette.rollupShutter);
  // Shaded awning band above the storefront.
  fillRect(ctx, 0, top + 112, 1024, 32, palette.awning);
  fillRect(ctx, 0, top + 132, 1024, 12, palette.awningShade);
  for (let stripe = 0; stripe < 1024; stripe += 64) {
    fillRect(ctx, stripe, top + 112, 32, 20, palette.awningShade, 0.5);
  }
  // Concrete pilasters and upper-floor windows.
  fillRect(ctx, 0, top, 40, bandHeight, palette.concreteLight);
  fillRect(ctx, 984, top, 40, bandHeight, palette.concreteLight);
  fillRect(ctx, 40, top, 4, bandHeight, palette.concreteJoint);
  fillRect(ctx, 980, top, 4, bandHeight, palette.concreteJoint);
  for (const offset of [96, 380, 664]) {
    drawWindow(ctx, offset, top + 30, 208, 66, palette.windowFrame, palette.windowGlass, palette.windowGlassLight);
  }
  fillRect(ctx, 0, top, 1024, 10, palette.concreteLight);
}

function drawCommercialLargeBand(ctx: CanvasRenderingContext2D, top: number, random: () => number): void {
  const bandHeight = BUILDING_CONSTANTS.FACADE_BAND_HEIGHT_PX;
  const palette = FACADE_ATLAS_PALETTE;
  fillRect(ctx, 0, top, 1024, bandHeight, palette.concreteBase);
  drawSpeckle(ctx, 1024, bandHeight, 600, palette.concreteJoint, 0.15, random);
  // Large precast concrete panels with crisp vertical joints.
  for (let x = 0; x < 1024; x += 128) {
    fillRect(ctx, x, top, 4, bandHeight, palette.concreteJoint);
    fillRect(ctx, x + 4, top, 3, bandHeight, palette.concreteLight, 0.85);
    fillRect(ctx, x + 10, top + 8, 108, 6, palette.concreteLight, 0.35);
  }
  // Horizontal accent trim and joint line.
  fillRect(ctx, 0, top + 100, 1024, 16, palette.concreteTrim);
  fillRect(ctx, 0, top + 116, 1024, 4, palette.concreteJoint);
  // High clerestory glass band.
  fillRect(ctx, 0, top + 28, 1024, 44, palette.clerestoryGlass);
  for (let x = 0; x < 1024; x += 64) {
    fillRect(ctx, x, top + 28, 6, 44, palette.concreteLight);
    fillRect(ctx, x + 10, top + 34, 44, 6, palette.concreteLight, 0.22);
  }
  fillRect(ctx, 0, top, 1024, 12, palette.concreteLight);
  // Street-level glass arcade and mall entrance bays on the lower floor.
  const arcadeTop = top + 164;
  const arcadeHeight = bandHeight - 164 - 34;
  fillRect(ctx, 0, arcadeTop, 1024, arcadeHeight, palette.storefrontGlass);
  for (let x = 0; x < 1024; x += 128) {
    fillRect(ctx, x, arcadeTop, 10, arcadeHeight, palette.concreteLight);
    fillRect(ctx, x + 18, arcadeTop + 7, 96, arcadeHeight - 14, palette.storefrontReflection, 0.38);
    fillRect(ctx, x + 66, arcadeTop, 4, arcadeHeight, palette.concreteJoint);
  }
  fillRect(ctx, 0, arcadeTop - 12, 1024, 12, palette.concreteLight);
  fillRect(ctx, 0, arcadeTop - 15, 1024, 4, palette.concreteJoint);
  fillRect(ctx, 0, top + bandHeight - 22, 1024, 22, palette.concreteTrim);
  fillRect(ctx, 0, top + bandHeight - 26, 1024, 4, palette.concreteJoint);
}

function drawMidriseCondoBand(ctx: CanvasRenderingContext2D, top: number, random: () => number): void {
  const bandHeight = BUILDING_CONSTANTS.FACADE_BAND_HEIGHT_PX;
  const palette = FACADE_ATLAS_PALETTE;
  fillRect(ctx, 0, top, 1024, bandHeight, palette.stuccoBase);
  drawSpeckle(ctx, 1024, bandHeight, 700, palette.stuccoShade, 0.25, random);
  for (let bay = 0; bay < 1024; bay += 256) {
    drawWindow(ctx, bay + 34, top + 30, 82, 92, palette.windowFrame, palette.condoGlass, palette.condoGlassLight);
    drawWindow(ctx, bay + 140, top + 30, 82, 92, palette.windowFrame, palette.condoGlass, palette.condoGlassLight);
    // Recessed balcony shadow band (kept light and airy, never crushed dark).
    fillRect(ctx, bay, top + 132, 256, 44, palette.balconyShadow, 0.72);
    fillRect(ctx, bay, top + 176, 256, 10, palette.balconySlab);
    // Railing bars.
    fillRect(ctx, bay, top + 186, 256, 26, palette.balconyShadow, 0.5);
    for (let bar = bay + 8; bar < bay + 256; bar += 24) {
      fillRect(ctx, bar, top + 184, 5, 28, palette.railingLight);
    }
    fillRect(ctx, bay, top + 184, 256, 5, palette.railingLight);
    // Slab edge and divider pilaster.
    fillRect(ctx, bay, top + 212, 256, 14, palette.balconySlab);
    fillRect(ctx, bay, top, 6, bandHeight, palette.concreteJoint, 0.6);
    fillRect(ctx, bay + 6, top, 4, bandHeight, palette.stuccoLight, 0.65);
  }
  fillRect(ctx, 0, top + 226, 1024, 30, palette.stuccoShade);
  fillRect(ctx, 0, top, 1024, 10, palette.balconySlab);
}

/** Builds the deterministic 1024 x 1024 Las Piñas facade atlas (4 horizontal bands). */
export function createLasPinasFacadeAtlas(): THREE.CanvasTexture {
  const size = BUILDING_CONSTANTS.FACADE_ATLAS_SIZE_PX;
  const bandHeight = BUILDING_CONSTANTS.FACADE_BAND_HEIGHT_PX;
  const { context, canvas } = createCanvas(size, size, "Las Piñas facade atlas");
  const random = createSeededRandom(FACADE_TEXTURE_SEED);
  drawResidentialBand(context, 0, random);
  drawCommercialStripBand(context, bandHeight, random);
  drawCommercialLargeBand(context, bandHeight * 2, random);
  drawMidriseCondoBand(context, bandHeight * 3, random);
  const texture = new THREE.CanvasTexture(canvas);
  texture.name = "las-pinas-facade-atlas";
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = BUILDING_CONSTANTS.FACADE_ANISOTROPY;
  texture.needsUpdate = true;
  return texture;
}

/** Builds the deterministic 512 x 512 neutral corrugated GI roof texture. */
export function createPitchedRoofTexture(): THREE.CanvasTexture {
  const size = BUILDING_CONSTANTS.ROOF_TEXTURE_SIZE_PX;
  const { context, canvas } = createCanvas(size, size, "corrugated roof texture");
  const palette = PITCHED_ROOF_PALETTE;
  const random = createSeededRandom(ROOF_TEXTURE_SEED);
  const ribPeriod = 16;
  const lapPeriod = 128;
  fillRect(context, 0, 0, size, size, palette.base);
  for (let x = 0; x < size; x += ribPeriod) {
    fillRect(context, x, 0, 4, size, palette.ribHighlight);
    fillRect(context, x + 4, 0, 5, size, palette.base);
    fillRect(context, x + 9, 0, 4, size, palette.ribShadow);
    fillRect(context, x + 13, 0, 3, size, palette.base);
  }
  for (let y = 0; y < size; y += lapPeriod) {
    fillRect(context, 0, y, size, 3, palette.lapSeam, 0.9);
    fillRect(context, 0, y + 3, size, 2, palette.ribHighlight, 0.55);
    fillRect(context, 0, y + 5, size, 4, palette.ribShadow, 0.35);
  }
  for (let streak = 0; streak < 110; streak += 1) {
    const x = random() * size;
    const y = random() * size;
    const width = 2 + random() * 4;
    const height = 16 + random() * 56;
    fillRect(context, x, y, width, height, palette.weathering, 0.08 + random() * 0.12);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.name = "pitched-roof-corrugated";
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = BUILDING_CONSTANTS.FACADE_ANISOTROPY;
  texture.needsUpdate = true;
  return texture;
}
