import { describe, expect, it } from "vitest";
import {
  chunkGridToLocalBounds,
  latLonToLocal,
  localToChunkGrid,
  localToLatLon,
  metersPerDegLon,
} from "../../src/lib/geo/projection";
import {
  CHUNK_SIZE_METERS,
  METERS_PER_DEG_LAT,
  PILOT_GRID_COLS,
  PILOT_GRID_ROWS,
  PILOT_ORIGIN,
} from "../../src/lib/constants/world";
import type { LatLon } from "../../src/types/world";

const FIXTURE_LAYOUT = { chunkSizeMeters: CHUNK_SIZE_METERS, gridCols: 1, gridRows: 1 };
const PILOT_LAYOUT = {
  chunkSizeMeters: CHUNK_SIZE_METERS,
  gridCols: PILOT_GRID_COLS,
  gridRows: PILOT_GRID_ROWS,
};

const LAS_PINAS_POINTS: readonly (readonly [string, LatLon])[] = [
  ["SM Southmall", { lat: 14.4296, lon: 121.011 }],
  ["Zapote", { lat: 14.439, lon: 121.014 }],
  ["BF Resort", { lat: 14.4365, lon: 121.003 }],
  ["Almanza", { lat: 14.428, lon: 121.002 }],
  ["Pulang Lupa", { lat: 14.438, lon: 121.0075 }],
  ["Talon", { lat: 14.43, lon: 121.004 }],
  ["Alabang-Zapote Road", { lat: 14.433, lon: 121.0085 }],
  ["BF International", { lat: 14.427, lon: 121.005 }],
  ["SM Southmall North", { lat: 14.431, lon: 121.009 }],
  ["CAA", { lat: 14.4345, lon: 121.0135 }],
];

describe("metersPerDegLon", () => {
  it("matches the locked pilot longitude scale from the cos(lat) formula", () => {
    const expected =
      METERS_PER_DEG_LAT * Math.cos((PILOT_ORIGIN.originLat * Math.PI) / 180);
    const scale = metersPerDegLon(PILOT_ORIGIN.originLat);
    expect(scale).toBeCloseTo(expected, 9);
    expect(scale).toBeCloseTo(107_806.81, 1);
    // The architecture document quotes ~107,807.4 m/deg; stay within 1 m of it.
    expect(Math.abs(scale - 107_807.4)).toBeLessThan(1);
    expect(metersPerDegLon(0)).toBeCloseTo(METERS_PER_DEG_LAT, 6);
  });
});

describe("latLonToLocal / localToLatLon", () => {
  it("maps the origin to (0, 0)", () => {
    const local = latLonToLocal(
      { lat: PILOT_ORIGIN.originLat, lon: PILOT_ORIGIN.originLon },
      PILOT_ORIGIN,
    );
    expect(local.x).toBe(0);
    expect(local.z).toBe(0);
  });

  it("follows the +X = East, -Z = North axis signs", () => {
    const origin = PILOT_ORIGIN;
    const north = latLonToLocal({ lat: origin.originLat + 0.001, lon: origin.originLon }, origin);
    const south = latLonToLocal({ lat: origin.originLat - 0.001, lon: origin.originLon }, origin);
    const east = latLonToLocal({ lat: origin.originLat, lon: origin.originLon + 0.001 }, origin);
    const west = latLonToLocal({ lat: origin.originLat, lon: origin.originLon - 0.001 }, origin);

    expect(north.z).toBeCloseTo(-111.32, 6);
    expect(north.x).toBe(0);
    expect(south.z).toBeCloseTo(111.32, 6);
    expect(south.x).toBe(0);
    expect(east.x).toBeCloseTo(107.8074, 2);
    expect(east.z).toBe(0);
    expect(west.x).toBeCloseTo(-107.8074, 2);
    expect(west.z).toBe(0);
  });

  it("round-trips 10 Las Piñas points within 1e-6 degrees", () => {
    for (const [name, point] of LAS_PINAS_POINTS) {
      const roundTrip = localToLatLon(latLonToLocal(point, PILOT_ORIGIN), PILOT_ORIGIN);
      expect(Math.abs(roundTrip.lat - point.lat), `${name} lat`).toBeLessThan(1e-6);
      expect(Math.abs(roundTrip.lon - point.lon), `${name} lon`).toBeLessThan(1e-6);
    }
  });
});

describe("chunkGridToLocalBounds", () => {
  it("centers the 1x1 fixture chunk on the origin with 500 m span", () => {
    const bounds = chunkGridToLocalBounds(0, 0, FIXTURE_LAYOUT);
    expect(bounds).toEqual({
      minX: -250,
      maxX: 250,
      minZ: -250,
      maxZ: 250,
      centerX: 0,
      centerZ: 0,
    });
  });

  it("lays out the 3x3 pilot grid from -750 to +750 on both axes", () => {
    expect(chunkGridToLocalBounds(0, 0, PILOT_LAYOUT)).toEqual({
      minX: -750,
      maxX: -250,
      minZ: -750,
      maxZ: -250,
      centerX: -500,
      centerZ: -500,
    });
    expect(chunkGridToLocalBounds(1, 1, PILOT_LAYOUT)).toEqual({
      minX: -250,
      maxX: 250,
      minZ: -250,
      maxZ: 250,
      centerX: 0,
      centerZ: 0,
    });
    expect(chunkGridToLocalBounds(2, 2, PILOT_LAYOUT)).toEqual({
      minX: 250,
      maxX: 750,
      minZ: 250,
      maxZ: 750,
      centerX: 500,
      centerZ: 500,
    });
  });

  it("rejects out-of-range or non-integer grid indices", () => {
    expect(() => chunkGridToLocalBounds(3, 0, PILOT_LAYOUT)).toThrow(RangeError);
    expect(() => chunkGridToLocalBounds(0, -1, PILOT_LAYOUT)).toThrow(RangeError);
    expect(() => chunkGridToLocalBounds(1, 1, FIXTURE_LAYOUT)).toThrow(RangeError);
    expect(() => chunkGridToLocalBounds(0.5, 0, PILOT_LAYOUT)).toThrow(RangeError);
  });
});

describe("localToChunkGrid", () => {
  it("resolves the 3x3 pilot cells and returns null outside the world", () => {
    expect(localToChunkGrid({ x: -700, z: -700 }, PILOT_LAYOUT)).toEqual({ gx: 0, gz: 0 });
    expect(localToChunkGrid({ x: -750, z: -750 }, PILOT_LAYOUT)).toEqual({ gx: 0, gz: 0 });
    expect(localToChunkGrid({ x: 0, z: 0 }, PILOT_LAYOUT)).toEqual({ gx: 1, gz: 1 });
    expect(localToChunkGrid({ x: 700, z: 700 }, PILOT_LAYOUT)).toEqual({ gx: 2, gz: 2 });
    expect(localToChunkGrid({ x: 750, z: 0 }, PILOT_LAYOUT)).toBeNull();
    expect(localToChunkGrid({ x: 0, z: -751 }, PILOT_LAYOUT)).toBeNull();
    expect(localToChunkGrid({ x: 900, z: 900 }, PILOT_LAYOUT)).toBeNull();
    expect(localToChunkGrid({ x: Number.NaN, z: 0 }, PILOT_LAYOUT)).toBeNull();
  });

  it("resolves the 1x1 fixture cell and returns null outside [-250, 250)", () => {
    expect(localToChunkGrid({ x: 0, z: 0 }, FIXTURE_LAYOUT)).toEqual({ gx: 0, gz: 0 });
    expect(localToChunkGrid({ x: 249, z: 249 }, FIXTURE_LAYOUT)).toEqual({ gx: 0, gz: 0 });
    expect(localToChunkGrid({ x: -250, z: -250 }, FIXTURE_LAYOUT)).toEqual({ gx: 0, gz: 0 });
    expect(localToChunkGrid({ x: 250, z: 0 }, FIXTURE_LAYOUT)).toBeNull();
    expect(localToChunkGrid({ x: -251, z: 0 }, FIXTURE_LAYOUT)).toBeNull();
  });
});
