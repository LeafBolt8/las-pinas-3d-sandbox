import { describe, expect, it } from "vitest";
import { buildChunkWaterGeometry } from "../../src/lib/scene/water";
import { WATER_CONSTANTS } from "../../src/lib/constants/world";
import type { ChunkWaterData } from "../../src/types/world";

function sampleWaterData(): ChunkWaterData {
  return {
    chunkId: "c_0_0",
    polygons: [
      {
        id: "w_0001",
        kind: "creek",
        rings: [
          // Concave L-shaped outer ring.
          [
            [0, 0],
            [12, 0],
            [12, 4],
            [4, 4],
            [4, 12],
            [0, 12],
          ],
          // Inner island hole.
          [
            [1, 1],
            [3, 1],
            [3, 3],
            [1, 3],
          ],
        ],
        waterLevelMeters: 2.0,
      },
      {
        id: "w_0002",
        kind: "river",
        rings: [
          [
            [20, 20],
            [40, 20],
            [40, 30],
            [20, 30],
          ],
        ],
        waterLevelMeters: -1.5,
      },
    ],
  };
}

describe("buildChunkWaterGeometry", () => {
  it("triangulates concave polygons with island holes into one +Y-facing geometry", () => {
    const data = sampleWaterData();
    const geometry = buildChunkWaterGeometry(data);
    expect(geometry).not.toBeNull();
    if (geometry === null) {
      return;
    }
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const index = geometry.getIndex();
    expect(index).not.toBeNull();
    expect(position.count).toBeGreaterThanOrEqual(14);
    expect(index?.count ?? 0).toBeGreaterThan(0);

    const expectedY = 2.0 + WATER_CONSTANTS.SURFACE_OFFSET_METERS;
    const riverY = -1.5 + WATER_CONSTANTS.SURFACE_OFFSET_METERS;
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      const x = position.getX(vertex);
      const y = position.getY(vertex);
      const z = position.getZ(vertex);
      expect(Number.isFinite(x)).toBe(true);
      expect(Number.isFinite(y)).toBe(true);
      expect(Number.isFinite(z)).toBe(true);
      expect(
        Math.abs(y - expectedY) < 1e-5 || Math.abs(y - riverY) < 1e-5,
      ).toBe(true);
      expect(normal.getX(vertex)).toBe(0);
      expect(normal.getY(vertex)).toBe(1);
      expect(normal.getZ(vertex)).toBe(0);
    }

    if (index !== null) {
      for (let triangle = 0; triangle < index.count; triangle += 3) {
        const a = index.getX(triangle);
        const b = index.getX(triangle + 1);
        const c = index.getX(triangle + 2);
        const ax = position.getX(a);
        const ay = position.getY(a);
        const az = position.getZ(a);
        const bx = position.getX(b);
        const by = position.getY(b);
        const bz = position.getZ(b);
        const cx = position.getX(c);
        const cy = position.getY(c);
        const cz = position.getZ(c);
        expect(Number.isFinite(ay) && Number.isFinite(by) && Number.isFinite(cy)).toBe(true);
        const ux = bx - ax;
        const uz = bz - az;
        const vx = cx - ax;
        const vz = cz - az;
        const crossY = uz * vx - ux * vz;
        expect(crossY).toBeGreaterThan(0);
      }
    }
    geometry.dispose();
  });

  it("returns null for chunks with zero water polygons", () => {
    const empty: ChunkWaterData = { chunkId: "c_0_1", polygons: [] };
    expect(buildChunkWaterGeometry(empty)).toBeNull();
  });
});
