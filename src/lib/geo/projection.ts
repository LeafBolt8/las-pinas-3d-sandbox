import { METERS_PER_DEG_LAT } from "../constants/world";
import type { GeoOrigin, LatLon, LocalXZ, WorldManifest } from "../../types/world";

export interface LocalBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly centerX: number;
  readonly centerZ: number;
}

export interface ChunkGridCell {
  readonly gx: number;
  readonly gz: number;
}

type GridLayout = Pick<WorldManifest, "chunkSizeMeters" | "gridCols" | "gridRows">;

/** Meters per degree of longitude at a given latitude on the spherical local plane. */
export function metersPerDegLon(originLat: number): number {
  return METERS_PER_DEG_LAT * Math.cos((originLat * Math.PI) / 180);
}

/** WGS84 lat/lon -> local meters. +X = East, -Z = North. */
export function latLonToLocal(coord: LatLon, origin: GeoOrigin): LocalXZ {
  const xRaw = (coord.lon - origin.originLon) * metersPerDegLon(origin.originLat);
  const zRaw = -(coord.lat - origin.originLat) * METERS_PER_DEG_LAT;
  // Normalize -0 to +0 so on-axis points always compare canonical.
  const x = xRaw === 0 ? 0 : xRaw;
  const z = zRaw === 0 ? 0 : zRaw;
  return { x, z };
}

/** Local meters -> WGS84 lat/lon. Exact inverse of latLonToLocal. */
export function localToLatLon(local: LocalXZ, origin: GeoOrigin): LatLon {
  const lat = origin.originLat - local.z / METERS_PER_DEG_LAT;
  const lon = origin.originLon + local.x / metersPerDegLon(origin.originLat);
  return { lat, lon };
}

/** Local meter bounds and center of chunk (gx, gz). Cols run West->East, rows run North->South. */
export function chunkGridToLocalBounds(
  gx: number,
  gz: number,
  manifest: GridLayout,
): LocalBounds {
  if (!Number.isInteger(gx) || !Number.isInteger(gz)) {
    throw new RangeError(`Chunk grid indices must be integers: gx=${gx}, gz=${gz}`);
  }
  if (gx < 0 || gx >= manifest.gridCols || gz < 0 || gz >= manifest.gridRows) {
    throw new RangeError(
      `Chunk grid index out of range: gx=${gx}, gz=${gz}, cols=${manifest.gridCols}, rows=${manifest.gridRows}`,
    );
  }
  const halfGridWidth = (manifest.gridCols * manifest.chunkSizeMeters) / 2;
  const halfGridDepth = (manifest.gridRows * manifest.chunkSizeMeters) / 2;
  const minX = gx * manifest.chunkSizeMeters - halfGridWidth;
  const minZ = gz * manifest.chunkSizeMeters - halfGridDepth;
  const maxX = minX + manifest.chunkSizeMeters;
  const maxZ = minZ + manifest.chunkSizeMeters;
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    centerX: (minX + maxX) / 2,
    centerZ: (minZ + maxZ) / 2,
  };
}

/** Local meters -> chunk grid cell, or null when the point is outside the world bounds. */
export function localToChunkGrid(local: LocalXZ, manifest: GridLayout): ChunkGridCell | null {
  if (!Number.isFinite(local.x) || !Number.isFinite(local.z)) {
    return null;
  }
  const halfGridWidth = (manifest.gridCols * manifest.chunkSizeMeters) / 2;
  const halfGridDepth = (manifest.gridRows * manifest.chunkSizeMeters) / 2;
  if (
    local.x < -halfGridWidth ||
    local.x >= halfGridWidth ||
    local.z < -halfGridDepth ||
    local.z >= halfGridDepth
  ) {
    return null;
  }
  const gx = Math.floor((local.x + halfGridWidth) / manifest.chunkSizeMeters);
  const gz = Math.floor((local.z + halfGridDepth) / manifest.chunkSizeMeters);
  return { gx, gz };
}
