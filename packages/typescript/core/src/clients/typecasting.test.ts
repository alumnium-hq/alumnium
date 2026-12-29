import { describe, expect, it } from "vitest";
import { looselyTypecast } from "./typecasting.ts";

describe("looselyTypecast", () => {
  it.each([
    ["0", 0],
    ["42", 42],
    ["9007199254740991", Number.MAX_SAFE_INTEGER],
  ])("converts safe integer %s to a number", (input, expected) => {
    expect(looselyTypecast(input)).toBe(expected);
  });

  it.each([
    "9007199254740992",
    "9007199254740993",
    "1234567890123456789",
    "18446744073709551615",
  ])("preserves unsafe integer %s as a string", (input) => {
    const result = looselyTypecast(input);

    expect(result).toBe(input);
    expect(JSON.parse(JSON.stringify(result))).toBe(input);
  });

  it("trims whitespace without rounding an unsafe integer", () => {
    expect(looselyTypecast("  1234567890123456789\n")).toBe(
      "1234567890123456789",
    );
  });

  it("preserves unsafe integers in lists alongside other retrieved values", () => {
    expect(
      looselyTypecast(["1234567890123456789", "42", "3.5", "true", "text"]),
    ).toEqual(["1234567890123456789", 42, 3.5, true, "text"]);
  });

  it.each([
    ["-42", -42],
    ["-0", 0],
    ["-42.50", -42.5],
    ["  -7\n", -7],
    ["-9007199254740991", -Number.MAX_SAFE_INTEGER],
  ])("converts negative number %s to a number", (input, expected) => {
    expect(looselyTypecast(input)).toBe(expected);
  });

  it.each(["-9007199254740992", "-1234567890123456789"])(
    "preserves unsafe negative integer %s as a string",
    (input) => {
      expect(looselyTypecast(input)).toBe(input);
    },
  );

  it("converts negative numbers in lists", () => {
    expect(looselyTypecast(["-42", "42", "-3.5", "3.5"])).toEqual([
      -42, 42, -3.5, 3.5,
    ]);
  });

  it.each(["-", "--5", "5-", "- 5", "-1.2.3", "3-5", "2024-01-02"])(
    "keeps %s as a string",
    (input) => {
      expect(looselyTypecast(input)).toBe(input);
    },
  );

  it.each([
    ["3.5", 3.5],
    ["true", true],
    ["FALSE", false],
    ["NOOP", null],
    ['"text"', "text"],
  ])("keeps existing conversion for %s", (input, expected) => {
    expect(looselyTypecast(input)).toBe(expected);
  });
});
