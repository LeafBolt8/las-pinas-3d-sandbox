import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildTerrainGeometry } from "../../src/lib/scene/terrain";
import { CHUNK_SIZE_METERS } from "../../src/lib/constants/world";
import type { ChunkElevationData } from "../../src/types/world";

const GRID_SIZE = 33;
const HALF = CHUNK_SIZE_METERS / 2;

function makeElevation(): ChunkElevationData {
  const heightsMeters: number[] = [];
  for (let row = 0; row < GRID_SIZE; row += 1) {
    for (let col = 0; col < GRID_SIZE; col += 1) {
      heightsMeters.push(row * 0.25 + col * 0.1 + 0.5);
    }
  }
  return {
    schemaVersion: "1.0.0",
    chunkId: "c_0_0",
    gridSize: GRID_SIZE,
    gridWidth: GRID_SIZE,
    gridHeight: GRID_SIZE,
    chunkSizeMeters: CHUNK_SIZE_METERS,
    baseElevationMeters: 12,
    minElevationMeters: Math.min(...heightsMeters),
    maxElevationMeters: Math.max(...heightsMeters),
    heightsMeters,
  };
}

function bufferAttribute(geometry: THREE.BufferGeometry, name: string): THREE.BufferAttribute {
  const attribute = geometry.getAttribute(name);
  if (!(attribute instanceof THREE.BufferAttribute)) {
    throw new Error(`Attribute "${name}" is missing or not a BufferAttribute`);
  }
  return attribute;
}

describe("buildTerrainGeometry", () => {
  const elevation = makeElevation();
  const geometry = buildTerrainGeometry(elevation, 0, 0);
  const position = bufferAttribute(geometry, "position");
  const uv = bufferAttribute(geometry, "uv");

  it("creates gridSize * gridSize vertices and 2 * (gridSize - 1)^2 triangles", () => {
    expect(position.count).toBe(GRID_SIZE * GRID_SIZE);
    const index = geometry.getIndex();
    expect(index).not.toBeNull();
    expect(index?.count).toBe(2 * (GRID_SIZE - 1) * (GRID_SIZE - 1) * 3);
    expect((index?.count ?? 0) / 3).toBe(2048);
  });

  it("spans exactly [-250, 250] on X and Z", () => {
    const box = geometry.boundingBox;
    expect(box).not.toBeNull();
    expect(box?.min.x).toBeCloseTo(-HALF, 5);
    expect(box?.max.x).toBeCloseTo(HALF, 5);
    expect(box?.min.z).toBeCloseTo(-HALF, 5);
    expect(box?.max.z).toBeCloseTo(HALF, 5);
  });

  it("puts north row 0 at z = -250 with v = 1 and south row at z = +250 with v = 0", () => {
    const lastRow = GRID_SIZE - 1;
    for (let col = 0; col < GRID_SIZE; col += 1) {
      const northVertex = col;
      expect(position.getZ(northVertex)).toBeCloseTo(-HALF, 5);
      expect(uv.getY(northVertex)).toBeCloseTo(1, 6);
      expect(uv.getX(northVertex)).toBeCloseTo(col / lastRow, 6);

      const southVertex = lastRow * GRID_SIZE + col;
      expect(position.getZ(southVertex)).toBeCloseTo(HALF, 5);
      expect(uv.getY(southVertex)).toBeCloseTo(0, 6);
    }
    // West col 0 -> u = 0, East col last -> u = 1.
    expect(uv.getX(0)).toBeCloseTo(0, 6);
    expect(uv.getX(lastRow)).toBeCloseTo(1, 6);
    expect(position.getX(0)).toBeCloseTo(-HALF, 5);
    expect(position.getX(lastRow)).toBeCloseTo(HALF, 5);
  });

  it("matches every vertex Y to the input heights", () => {
    let mismatches = 0;
    for (let vertex = 0; vertex < GRID_SIZE * GRID_SIZE; vertex += 1) {
      const expected = elevation.heightsMeters[vertex] ?? Number.NaN;
      if (Math.abs(position.getY(vertex) - expected) > 1e-6) {
        mismatches += 1;
      }
    }
    expect(mismatches).toBe(0);
  });

  it("offsets vertices by the chunk center", () => {
    const shifted = buildTerrainGeometry(elevation, 500, -250);
    const shiftedPosition = bufferAttribute(shifted, "position");
    expect(shifted.boundingBox?.min.x).toBeCloseTo(250, 5);
    expect(shifted.boundingBox?.max.x).toBeCloseTo(750, 5);
    expect(shifted.boundingBox?.min.z).toBeCloseTo(-500, 5);
    expect(shifted.boundingBox?.max.z).toBeCloseTo(0, 5);
    expect(shiftedPosition.count).toBe(GRID_SIZE * GRID_SIZE);
    shifted.dispose();
    geometry.dispose();
  });
});
