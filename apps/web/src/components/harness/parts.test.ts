import { expect, it } from "vite-plus/test";
import { rate } from "./parts";

it("shows a missing or non-finite speed as unknown", () => {
  expect(rate(null)).toBe("—");
  expect(rate(undefined)).toBe("—");
  expect(rate(Number.NaN)).toBe("—");
  expect(rate(5.25)).toBe("≈5.3 tok/s");
  expect(rate(12.5)).toBe("≈13 tok/s");
});
