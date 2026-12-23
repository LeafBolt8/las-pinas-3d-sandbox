import { describe, expect, it } from "vitest";
import {
  loadChunkBuildings,
  loadChunkElevation,
  loadChunkProps,
  loadChunkRoads,
  loadChunkVegetation,
  loadChunkWater,
  loadWorldManifest,
  resolveWorldId,
} from "../../src/lib/world/loader";
import type { FetchLike } from "../../src/lib/world/loader";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function validManifest(): Record<string, unknown> {
  return {
    schemaVersion: "1.0.0",
    regionId: "fixture-dev",
    name: "Las Piñas Dev Fixture (1 Chunk)",
    version: 1,
    origin: { originLat: 14.4328, originLon: 121.0085, baseElevationMeters: 12 },
    bounds: { minLat: 14.430554, maxLat: 14.435046, minLon: 121.006181, maxLon: 121.010819 },
    chunkSizeMeters: 500,
    gridCols: 1,
    gridRows: 1,
    chunks: [
      {
        id: "c_0_0",
        gx: 0,
        gz: 0,
        minX: -250,
        maxX: 250,
        minZ: -250,
        maxZ: 250,
        files: {
          satellite: "chunks/c_0_0/satellite.jpg",
          elevation: "chunks/c_0_0/elevation.json",
          buildings: "chunks/c_0_0/buildings.json",
          vegetation: "chunks/c_0_0/vegetation.json",
          water: "chunks/c_0_0/water.json",
        },
      },
    ],
    landmarks: [
      {
        id: "fixture-center",
        name: "Las Piñas Dev Fixture Center",
        lat: 14.4328,
        lon: 121.0085,
        altitudeMeters: 520,
        headingDeg: 0,
        pitchDeg: 55,
      },
    ],
    generatedFrom: ["tests/unit/loader.test.ts"],
  };
}

function multiChunkPilotManifest(): Record<string, unknown> {
  const manifest = validManifest();
  const chunks: Record<string, unknown>[] = [];
  for (let gz = 0; gz < 3; gz += 1) {
    for (let gx = 0; gx < 3; gx += 1) {
      const id = `c_${gx}_${gz}`;
      chunks.push({
        id,
        gx,
        gz,
        minX: gx * 500 - 750,
        maxX: gx * 500 - 250,
        minZ: gz * 500 - 750,
        maxZ: gz * 500 - 250,
        files: {
          satellite: `chunks/${id}/satellite.jpg`,
          elevation: `chunks/${id}/elevation.json`,
          buildings: `chunks/${id}/buildings.json`,
          vegetation: `chunks/${id}/vegetation.json`,
          water: `chunks/${id}/water.json`,
        },
      });
    }
  }
  return {
    ...manifest,
    regionId: "pilot",
    name: "Las Piñas Pilot Slice (3 × 3 Chunks)",
    bounds: { minLat: 14.42606, maxLat: 14.43954, minLon: 121.00154, maxLon: 121.01546 },
    gridCols: 3,
    gridRows: 3,
    chunks,
  };
}

function validElevation(): Record<string, unknown> {
  const gridSize = 3;
  return {
    schemaVersion: "1.0.0",
    chunkId: "c_0_0",
    gridSize,
    gridWidth: gridSize,
    gridHeight: gridSize,
    chunkSizeMeters: 500,
    baseElevationMeters: 12,
    minElevationMeters: 0.5,
    maxElevationMeters: 14,
    heightsMeters: Array.from({ length: gridSize * gridSize }, (_, index) => index * 0.5),
  };
}

describe("resolveWorldId", () => {
  it("returns a valid ?world= id", () => {
    expect(resolveWorldId("?world=pilot")).toBe("pilot");
    expect(resolveWorldId("?foo=1&world=fixture-dev")).toBe("fixture-dev");
  });

  it("defaults to the pilot world and falls back to it for missing or invalid ids", () => {
    expect(resolveWorldId("")).toBe("pilot");
    expect(resolveWorldId("?world=")).toBe("pilot");
    expect(resolveWorldId("?world=../etc")).toBe("pilot");
    expect(resolveWorldId("?world=FIXTURE")).toBe("pilot");
    expect(resolveWorldId("?world=bad_id")).toBe("pilot");
  });
});

describe("loadWorldManifest", () => {
  it("loads and validates a manifest from the expected URL", async () => {
    const requested: string[] = [];
    const fetcher: FetchLike = async (url) => {
      requested.push(url);
      return jsonResponse(validManifest());
    };
    const manifest = await loadWorldManifest("fixture-dev", fetcher);
    expect(requested).toEqual(["/world/fixture-dev/manifest.json"]);
    expect(manifest.regionId).toBe("fixture-dev");
    expect(manifest.schemaVersion).toBe("1.0.0");
    expect(manifest.chunks).toHaveLength(1);
    expect(manifest.chunks[0]?.id).toBe("c_0_0");
    expect(manifest.origin.originLat).toBe(14.4328);
    expect(manifest.landmarks[0]?.name).toContain("Las Piñas");
  });

  it("loads a 3 x 3 multi-chunk pilot manifest with nine chunks", async () => {
    const requested: string[] = [];
    const fetcher: FetchLike = async (url) => {
      requested.push(url);
      return jsonResponse(multiChunkPilotManifest());
    };
    const manifest = await loadWorldManifest("pilot", fetcher);
    expect(requested).toEqual(["/world/pilot/manifest.json"]);
    expect(manifest.regionId).toBe("pilot");
    expect(manifest.gridCols).toBe(3);
    expect(manifest.gridRows).toBe(3);
    expect(manifest.chunks).toHaveLength(9);
    expect(manifest.chunks.map((chunk) => chunk.id)).toEqual([
      "c_0_0",
      "c_1_0",
      "c_2_0",
      "c_0_1",
      "c_1_1",
      "c_2_1",
      "c_0_2",
      "c_1_2",
      "c_2_2",
    ]);
    expect(manifest.chunks[8]?.files.satellite).toBe("chunks/c_2_2/satellite.jpg");
    const nonEmptyTileFields = manifest.chunks.filter(
      (chunk) =>
        chunk.files.elevation.length > 0 &&
        chunk.files.buildings.length > 0 &&
        chunk.files.vegetation.length > 0 &&
        chunk.files.water.length > 0,
    );
    expect(nonEmptyTileFields).toHaveLength(9);
  });

  it("rejects an invalid world id without calling the fetcher", async () => {
    let called = false;
    const fetcher: FetchLike = async () => {
      called = true;
      return jsonResponse(validManifest());
    };
    await expect(loadWorldManifest("../etc", fetcher)).rejects.toThrow(/Invalid world id/);
    expect(called).toBe(false);
  });

  it("rejects HTTP 404 responses", async () => {
    const fetcher: FetchLike = async () => jsonResponse({ error: "not found" }, 404);
    await expect(loadWorldManifest("fixture-dev", fetcher)).rejects.toThrow(/HTTP 404/);
  });

  it("rejects malformed JSON", async () => {
    const fetcher: FetchLike = async () =>
      new Response("{ not json", { status: 200, headers: { "Content-Type": "application/json" } });
    await expect(loadWorldManifest("fixture-dev", fetcher)).rejects.toThrow(/not valid JSON/);
  });

  it("rejects a wrong schemaVersion", async () => {
    const manifest = validManifest();
    manifest["schemaVersion"] = "9.9.9";
    const fetcher: FetchLike = async () => jsonResponse(manifest);
    await expect(loadWorldManifest("fixture-dev", fetcher)).rejects.toThrow(/schemaVersion/);
  });
});

describe("loadChunkElevation", () => {
  it("loads and validates elevation from the expected URL", async () => {
    const requested: string[] = [];
    const fetcher: FetchLike = async (url) => {
      requested.push(url);
      return jsonResponse(validElevation());
    };
    const elevation = await loadChunkElevation("fixture-dev", "c_0_0", fetcher);
    expect(requested).toEqual(["/world/fixture-dev/chunks/c_0_0/elevation.json"]);
    expect(elevation.chunkId).toBe("c_0_0");
    expect(elevation.gridSize).toBe(3);
    expect(elevation.heightsMeters).toHaveLength(9);
  });

  it("rejects mismatched heights length", async () => {
    const elevation = validElevation();
    elevation["heightsMeters"] = [1, 2, 3, 4];
    const fetcher: FetchLike = async () => jsonResponse(elevation);
    await expect(loadChunkElevation("fixture-dev", "c_0_0", fetcher)).rejects.toThrow(
      /heightsMeters has 4 values, expected gridSize \* gridSize = 9/,
    );
  });

  it("rejects a wrong schemaVersion", async () => {
    const elevation = validElevation();
    elevation["schemaVersion"] = "0.0.1";
    const fetcher: FetchLike = async () => jsonResponse(elevation);
    await expect(loadChunkElevation("fixture-dev", "c_0_0", fetcher)).rejects.toThrow(
      /schemaVersion/,
    );
  });

  it("rejects an invalid chunk id and HTTP errors", async () => {
    const okFetcher: FetchLike = async () => jsonResponse(validElevation());
    await expect(loadChunkElevation("fixture-dev", "bad", okFetcher)).rejects.toThrow(
      /Invalid chunk id/,
    );
    const notFound: FetchLike = async () => jsonResponse({}, 404);
    await expect(loadChunkElevation("fixture-dev", "c_0_0", notFound)).rejects.toThrow(/HTTP 404/);
  });
});

function validBuildingsPayload(): Record<string, unknown> {
  return {
    schemaVersion: "1.0.0",
    chunkId: "c_0_0",
    buildings: [
      {
        id: "b_0001",
        archetype: "residential_house",
        roofStyle: "gabled",
        footprint: [
          [0, 0],
          [10, 0],
          [10, 8],
          [0, 8],
        ],
        holes: [],
        heightMeters: 4.5,
        baseElevationMeters: 1.9,
        roofRgb: [178, 94, 74],
        wallRgb: [232, 224, 206],
        wallRgbIndex: 0,
        roofPitchDeg: 28,
        source: "overture",
      },
    ],
  };
}

describe("loadChunkBuildings", () => {
  it("loads and validates buildings from the expected URL", async () => {
    const requested: string[] = [];
    const fetcher: FetchLike = async (url) => {
      requested.push(url);
      return jsonResponse(validBuildingsPayload());
    };
    const data = await loadChunkBuildings("fixture-dev", "c_0_0", fetcher);
    expect(requested).toEqual(["/world/fixture-dev/chunks/c_0_0/buildings.json"]);
    expect(data.chunkId).toBe("c_0_0");
    expect(data.buildings).toHaveLength(1);
    expect(data.buildings[0]?.footprint).toHaveLength(4);
    expect(data.buildings[0]?.archetype).toBe("residential_house");
    expect(data.buildings[0]?.roofStyle).toBe("gabled");
  });

  it("rejects a wrong schemaVersion", async () => {
    const payload = validBuildingsPayload();
    payload["schemaVersion"] = "9.9.9";
    const fetcher: FetchLike = async () => jsonResponse(payload);
    await expect(loadChunkBuildings("fixture-dev", "c_0_0", fetcher)).rejects.toThrow(
      /schemaVersion/,
    );
  });

  it("rejects an outer ring with fewer than 3 points", async () => {
    const payload = validBuildingsPayload();
    const buildings = payload["buildings"] as Record<string, unknown>[];
    const first = buildings[0];
    if (first !== undefined) {
      first["footprint"] = [
        [0, 0],
        [10, 0],
      ];
    }
    const fetcher: FetchLike = async () => jsonResponse(payload);
    await expect(loadChunkBuildings("fixture-dev", "c_0_0", fetcher)).rejects.toThrow(
      /at least 3 points/,
    );
  });
});

function validVegetationPayload(): Record<string, unknown> {
  return {
    schemaVersion: "1.0.0",
    chunkId: "c_0_0",
    trees: [
      {
        id: "t_0001",
        kind: "tropical_broadleaf",
        x: 64,
        z: -84,
        elevationMeters: 6.4,
        heightMeters: 9.5,
        canopyRadiusMeters: 4.2,
        rotationDeg: 15,
        rgb: [64, 112, 56],
      },
      {
        id: "t_0002",
        kind: "palm",
        x: -32,
        z: 38,
        elevationMeters: 5.1,
        heightMeters: 8.2,
        canopyRadiusMeters: 2.8,
        rotationDeg: 80,
        rgb: [88, 128, 62],
      },
    ],
  };
}

describe("loadChunkVegetation", () => {
  it("loads and validates vegetation from the expected URL", async () => {
    const requested: string[] = [];
    const fetcher: FetchLike = async (url) => {
      requested.push(url);
      return jsonResponse(validVegetationPayload());
    };
    const data = await loadChunkVegetation("fixture-dev", "c_0_0", fetcher);
    expect(requested).toEqual(["/world/fixture-dev/chunks/c_0_0/vegetation.json"]);
    expect(data.chunkId).toBe("c_0_0");
    expect(data.trees).toHaveLength(2);
    expect(data.trees[0]?.kind).toBe("tropical_broadleaf");
    expect(data.trees[1]?.canopyRadiusMeters).toBe(2.8);
  });

  it("rejects an unknown tree kind and a wrong schemaVersion", async () => {
    const badKind = validVegetationPayload();
    const trees = badKind["trees"] as Record<string, unknown>[];
    const first = trees[0];
    if (first !== undefined) {
      first["kind"] = "baobab";
    }
    const kindFetcher: FetchLike = async () => jsonResponse(badKind);
    await expect(loadChunkVegetation("fixture-dev", "c_0_0", kindFetcher)).rejects.toThrow(
      /not a known tree kind/,
    );

    const badSchema = validVegetationPayload();
    badSchema["schemaVersion"] = "9.9.9";
    const schemaFetcher: FetchLike = async () => jsonResponse(badSchema);
    await expect(loadChunkVegetation("fixture-dev", "c_0_0", schemaFetcher)).rejects.toThrow(
      /schemaVersion/,
    );
  });
});

function validWaterPayload(): Record<string, unknown> {
  return {
    schemaVersion: "1.0.0",
    chunkId: "c_0_0",
    polygons: [
      {
        id: "w_0001",
        kind: "creek",
        rings: [
          [
            [0, 0],
            [10, 0],
            [10, 10],
            [0, 10],
          ],
        ],
        waterLevelMeters: 0.4,
      },
    ],
  };
}

describe("loadChunkWater", () => {
  it("loads and validates water polygons from the expected URL", async () => {
    const requested: string[] = [];
    const fetcher: FetchLike = async (url) => {
      requested.push(url);
      return jsonResponse(validWaterPayload());
    };
    const data = await loadChunkWater("fixture-dev", "c_0_0", fetcher);
    expect(requested).toEqual(["/world/fixture-dev/chunks/c_0_0/water.json"]);
    expect(data.chunkId).toBe("c_0_0");
    expect(data.polygons).toHaveLength(1);
    expect(data.polygons[0]?.kind).toBe("creek");
    expect(data.polygons[0]?.rings[0]).toHaveLength(4);
    expect(data.polygons[0]?.waterLevelMeters).toBe(0.4);
  });

  it("rejects an invalid water kind and an outer ring with fewer than 3 points", async () => {
    const badKind = validWaterPayload();
    const polygons = badKind["polygons"] as Record<string, unknown>[];
    const first = polygons[0];
    if (first !== undefined) {
      first["kind"] = "lava";
    }
    const kindFetcher: FetchLike = async () => jsonResponse(badKind);
    await expect(loadChunkWater("fixture-dev", "c_0_0", kindFetcher)).rejects.toThrow(
      /not a known water kind/,
    );

    const badRing = validWaterPayload();
    const badPolygons = badRing["polygons"] as Record<string, unknown>[];
    const badFirst = badPolygons[0];
    if (badFirst !== undefined) {
      badFirst["rings"] = [
        [
          [0, 0],
          [10, 0],
        ],
      ];
    }
    const ringFetcher: FetchLike = async () => jsonResponse(badRing);
    await expect(loadChunkWater("fixture-dev", "c_0_0", ringFetcher)).rejects.toThrow(
      /at least 3 points/,
    );
  });
});

describe("Pass 4.3 V2 loader fields and road/prop chunks", () => {
  it("accepts optional V2 building and tree metadata while staying backwards compatible", async () => {
    const buildings = validBuildingsPayload();
    const buildingList = buildings["buildings"] as Record<string, unknown>[];
    const firstBuilding = buildingList[0];
    if (firstBuilding !== undefined) {
      firstBuilding["roofVariant"] = "flat_deck";
      firstBuilding["roofCondition"] = "weathered";
      firstBuilding["wallTone"] = "dusty_peach";
      firstBuilding["hasRooftopWaterTank"] = true;
      firstBuilding["hasSolarHeater"] = true;
      firstBuilding["hasPerimeterFence"] = true;
      firstBuilding["isFuelCanopy"] = false;
      firstBuilding["isCoveredCourt"] = false;
    }
    const buildingData = await loadChunkBuildings("pilot", "c_0_0", async () =>
      jsonResponse(buildings),
    );
    expect(buildingData.buildings[0]?.roofVariant).toBe("flat_deck");
    expect(buildingData.buildings[0]?.roofCondition).toBe("weathered");
    expect(buildingData.buildings[0]?.wallTone).toBe("dusty_peach");
    expect(buildingData.buildings[0]?.hasRooftopWaterTank).toBe(true);
    expect(buildingData.buildings[0]?.hasSolarHeater).toBe(true);
    expect(buildingData.buildings[0]?.hasPerimeterFence).toBe(true);

    const legacyBuildings = await loadChunkBuildings("fixture-dev", "c_0_0", async () =>
      jsonResponse(validBuildingsPayload()),
    );
    expect(legacyBuildings.buildings[0]?.roofVariant).toBeUndefined();

    const vegetation = validVegetationPayload();
    const treeList = vegetation["trees"] as Record<string, unknown>[];
    const firstTree = treeList[0];
    if (firstTree !== undefined) {
      firstTree["species"] = "flame_tree";
    }
    const vegetationData = await loadChunkVegetation("pilot", "c_0_0", async () =>
      jsonResponse(vegetation),
    );
    expect(vegetationData.trees[0]?.species).toBe("flame_tree");
    expect(vegetationData.trees[1]?.species).toBeUndefined();
  });

  it("loads and validates roads.json from the expected URL", async () => {
    const payload = {
      schemaVersion: "1.0.0",
      chunkId: "c_0_0",
      roads: [
        {
          id: "r_0001",
          source_id: "way/1",
          part_index: 0,
          class: "trunk",
          name: "Alabang-Zapote Road",
          widthMeters: 18,
          lanes: 4,
          hasMedian: true,
          hasSidewalk: true,
          speedLimitMps: 13.9,
          points: [[0, 0], [20, 4]],
          elevationMeters: [5, 5.4],
        },
      ],
      trafficLanes: [
        {
          id: "l_r_0001_f0",
          roadId: "r_0001",
          class: "trunk",
          direction: "forward",
          laneIndex: 0,
          speedLimitMps: 13.9,
          points: [[0, 0, 5], [20, 4, 5.4]],
        },
      ],
      intersections: [
        {
          id: "i_0001",
          x: 10,
          z: 2,
          y: 5.2,
          hasTrafficSignal: true,
          radiusMeters: 9,
          roadClasses: ["trunk"],
        },
      ],
      crosswalks: [
        {
          id: "c_0001",
          roadId: "r_0001",
          roadSourceId: "way/1",
          x: 5,
          z: 1,
          y: 5.1,
          yawRad: 2.07,
          widthMeters: 3.4,
          lengthMeters: 18,
        },
      ],
      parkingAreas: [
        {
          id: "pa_0001",
          kind: "osm",
          sourceId: "way/2",
          areaM2: 220,
          rings: [
            [[0, 0], [20, 0], [20, 11], [0, 11]],
          ],
        },
      ],
    };
    const requested: string[] = [];
    const fetcher: FetchLike = async (url) => {
      requested.push(url);
      return jsonResponse(payload);
    };
    const data = await loadChunkRoads("pilot", "c_0_0", fetcher);
    expect(requested).toEqual(["/world/pilot/chunks/c_0_0/roads.json"]);
    expect(data.chunkId).toBe("c_0_0");
    expect(data.roads).toHaveLength(1);
    expect(data.roads[0]?.class).toBe("trunk");
    expect(data.roads[0]?.widthMeters).toBe(18);
    expect(data.crosswalks).toHaveLength(1);
    expect(data.crosswalks[0]?.yawRad).toBeCloseTo(2.07, 5);
    expect(data.trafficLanes).toHaveLength(1);
    expect(data.intersections).toHaveLength(1);
    expect(data.intersections[0]?.hasTrafficSignal).toBe(true);
    expect(data.parkingAreas).toHaveLength(1);
    expect(data.parkingAreas[0]?.rings[0]).toHaveLength(4);

    const bad = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
    const badRoads = bad["roads"] as Record<string, unknown>[];
    const badFirst = badRoads[0];
    if (badFirst !== undefined) {
      badFirst["points"] = [[0, 0], ["bad", 2]];
    }
    await expect(
      loadChunkRoads("pilot", "c_0_0", async () => jsonResponse(bad)),
    ).rejects.toThrow(/finite/);
  });

  it("loads and validates props.json from the expected URL", async () => {
    const payload = {
      schemaVersion: "1.0.0",
      chunkId: "c_0_0",
      props: [
        {
          id: "p_0001",
          kind: "gas_station_canopy",
          x: 4,
          z: -2,
          groundElevation: 5.2,
          yawRad: 0,
          variant: "canopy",
          name: "Petron",
        },
        {
          id: "p_0002",
          kind: "parked_car",
          x: 10,
          z: 3,
          groundElevation: 5,
          yawRad: 1.2,
          variant: "sedan",
          colorKey: "white",
          lengthMeters: 4.4,
          widthMeters: 1.8,
          areaId: "pa_0001",
        },
      ],
    };
    const requested: string[] = [];
    const fetcher: FetchLike = async (url) => {
      requested.push(url);
      return jsonResponse(payload);
    };
    const data = await loadChunkProps("pilot", "c_0_0", fetcher);
    expect(requested).toEqual(["/world/pilot/chunks/c_0_0/props.json"]);
    expect(data.chunkId).toBe("c_0_0");
    expect(data.props).toHaveLength(2);
    expect(data.props[0]?.kind).toBe("gas_station_canopy");
    expect(data.props[0]?.name).toBe("Petron");
    expect(data.props[1]?.kind).toBe("parked_car");
    expect(data.props[1]?.lengthMeters).toBe(4.4);

    const bad = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
    const badProps = bad["props"] as Record<string, unknown>[];
    const badFirst = badProps[0];
    if (badFirst !== undefined) {
      badFirst["kind"] = "flying_saucer";
    }
    await expect(
      loadChunkProps("pilot", "c_0_0", async () => jsonResponse(bad)),
    ).rejects.toThrow(/not a known prop kind/);
  });
});
