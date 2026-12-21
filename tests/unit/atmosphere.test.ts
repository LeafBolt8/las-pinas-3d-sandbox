import { describe, expect, it } from "vitest";
import {
  computePhilippineAtmosphere,
  formatTimeOfDay,
} from "../../src/lib/scene/atmosphere";
import {
  TIME_OF_DAY_MAX_HOURS,
  TIME_OF_DAY_MIN_HOURS,
} from "../../src/lib/constants/world";

describe("computePhilippineAtmosphere", () => {
  it("moves the sun east to west with a high midday peak", () => {
    const morning = computePhilippineAtmosphere(7);
    const midday = computePhilippineAtmosphere(12.5);
    const afternoon = computePhilippineAtmosphere(17.5);
    expect(morning.sunDirection.x).toBeGreaterThan(0);
    expect(midday.sunDirection.y).toBeGreaterThan(0.85);
    expect(afternoon.sunDirection.x).toBeLessThan(0);
    expect(Math.abs(midday.sunDirection.x)).toBeLessThan(0.2);
  });

  it("clamps out-of-range and non-finite times to the 05:30-19:30 window", () => {
    const low = computePhilippineAtmosphere(1);
    const min = computePhilippineAtmosphere(TIME_OF_DAY_MIN_HOURS);
    expect(low.hours).toBe(TIME_OF_DAY_MIN_HOURS);
    expect(low).toEqual(min);

    const high = computePhilippineAtmosphere(23);
    const max = computePhilippineAtmosphere(TIME_OF_DAY_MAX_HOURS);
    expect(high.hours).toBe(TIME_OF_DAY_MAX_HOURS);
    expect(high).toEqual(max);

    const nan = computePhilippineAtmosphere(Number.NaN);
    expect(nan.hours).toBe(12);
  });

  it("produces warm golden-hour sun tint and balanced deterministic output", () => {
    const golden = computePhilippineAtmosphere(17.25);
    expect(golden.sunColor.r).toBeGreaterThan(golden.sunColor.b);
    expect(golden.skyHorizonColor.r).toBeGreaterThan(golden.skyHorizonColor.b);
    expect(golden.sunIntensity).toBeGreaterThan(0);
    expect(golden.hemiIntensity).toBeGreaterThan(0);
    expect(golden.fogDensity).toBeGreaterThan(0);
    expect(golden.exposure).toBeGreaterThan(0.8);

    const morning = computePhilippineAtmosphere(9.5);
    expect(morning.sunColor.r).toBeGreaterThan(0.5);
    expect(morning).toEqual(computePhilippineAtmosphere(9.5));
  });
});

describe("formatTimeOfDay", () => {
  it("formats decimal hours as a 24-hour clock", () => {
    expect(formatTimeOfDay(9.5)).toBe("09:30");
    expect(formatTimeOfDay(17.25)).toBe("17:15");
    expect(formatTimeOfDay(5.5)).toBe("05:30");
    expect(formatTimeOfDay(19.5)).toBe("19:30");
    expect(formatTimeOfDay(12.5)).toBe("12:30");
  });
});
