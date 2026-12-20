import * as THREE from "three";
import { TERRAIN_MATERIAL_DEFAULTS } from "../constants/world";
import type { ChunkElevationData } from "../../types/world";

/**
 * Builds a gridSize x gridSize terrain mesh spanning
 * [centerX - half, centerX + half] x [centerZ - half, centerZ + half].
 * Row 0 is North (-Z), last row is South (+Z). Col 0 is West (-X),
 * last col is East (+X). Vertex Y comes straight from heightsMeters.
 * UVs map the top of the satellite texture (v = 1) to North.
 */
export function buildTerrainGeometry(
  elevation: ChunkElevationData,
  centerX: number,
  centerZ: number,
): THREE.BufferGeometry {
  const gridSize = elevation.gridSize;
  const half = elevation.chunkSizeMeters / 2;
  const lastIndex = gridSize - 1;
  const step = elevation.chunkSizeMeters / lastIndex;
  const vertexCount = gridSize * gridSize;
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);

  for (let row = 0; row < gridSize; row += 1) {
    for (let col = 0; col < gridSize; col += 1) {
      const vertex = row * gridSize + col;
      const height = elevation.heightsMeters[vertex];
      if (height === undefined) {
        throw new Error(`Missing elevation for vertex row=${row} col=${col}`);
      }
      positions[vertex * 3] = centerX - half + col * step;
      positions[vertex * 3 + 1] = height;
      positions[vertex * 3 + 2] = centerZ - half + row * step;
      uvs[vertex * 2] = col / lastIndex;
      uvs[vertex * 2 + 1] = 1 - row / lastIndex;
    }
  }

  const indices: number[] = [];
  for (let row = 0; row < lastIndex; row += 1) {
    for (let col = 0; col < lastIndex; col += 1) {
      const a = row * gridSize + col;
      const b = a + 1;
      const c = a + gridSize;
      const d = c + 1;
      // Counter-clockwise when seen from above (+Y normal).
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
}

export function createTerrainMesh(
  elevation: ChunkElevationData,
  satelliteTexture: THREE.Texture,
  centerX: number,
  centerZ: number,
): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
  const geometry = buildTerrainGeometry(elevation, centerX, centerZ);
  const material = new THREE.MeshStandardMaterial({
    map: satelliteTexture,
    roughness: TERRAIN_MATERIAL_DEFAULTS.roughness,
    metalness: TERRAIN_MATERIAL_DEFAULTS.metalness,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `terrain-${elevation.chunkId}`;
  return mesh;
}
