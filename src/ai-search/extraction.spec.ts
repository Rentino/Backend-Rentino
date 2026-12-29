import { GeminiExtraction } from "./ai-search.types";
import {
  amountToRial,
  parseGeminiExtraction,
  validateExtraction,
} from "./extraction";

const categories = [
  { id: "cat-cameras", name: "دوربین", slug: "cameras" },
  { id: "cat-laptops", name: "لپ‌تاپ", slug: "laptops" },
];
const items = [
  {
    slug: "canon-eos-r6",
    name: "Canon EOS R6",
    brand: "Canon",
    categorySlug: "cameras",
    pricePerDay: 7_000_000,
  },
  {
    slug: "fujifilm-x-t4",
    name: "Fujifilm X-T4",
    brand: "Fujifilm",
    categorySlug: "cameras",
    pricePerDay: 4_200_000,
  },
];

function extraction(
  overrides: Partial<GeminiExtraction> = {},
): GeminiExtraction {
  return {
    isRentalSearch: true,
    categorySlug: "cameras",
    brand: "Canon",
    requestedModel: "Canon 330",
    catalogItemSlug: null,
    minPriceAmount: null,
    maxPriceAmount: 500_000,
    priceUnit: "toman",
    priceScope: "daily",
    days: 8,
    searchKeywords: ["Canon", "330"],
    ambiguities: [],
    ...overrides,
  };
}

describe("parseGeminiExtraction", () => {
  it("parses valid structured JSON", () => {
    const parsed = parseGeminiExtraction(JSON.stringify(extraction()));
    expect(parsed?.requestedModel).toBe("Canon 330");
    expect(parsed?.maxPriceAmount).toBe(500_000);
  });

  it("returns null for malformed JSON or missing output", () => {
    expect(parseGeminiExtraction("not json")).toBeNull();
    expect(parseGeminiExtraction("")).toBeNull();
    expect(parseGeminiExtraction(undefined)).toBeNull();
    expect(parseGeminiExtraction('{"foo":1}')).toBeNull();
  });
});

describe("money conversion", () => {
  it("converts Toman to Rial with integer arithmetic", () => {
    expect(amountToRial(500_000, "toman")).toBe(5_000_000);
  });

  it("keeps explicit Rial unchanged", () => {
    expect(amountToRial(5_000_000, "rial")).toBe(5_000_000);
    const { interpreted } = validateExtraction(
      extraction({ maxPriceAmount: 5_000_000, priceUnit: "rial" }),
      categories,
      items,
    );
    expect(interpreted.maxDailyPriceRial).toBe(5_000_000);
    expect(interpreted.maxDailyPriceToman).toBe(500_000);
  });

  it("derives a daily cap from a total budget and days", () => {
    const { interpreted } = validateExtraction(
      extraction({
        maxPriceAmount: 4_000_000,
        priceScope: "total",
        days: 8,
      }),
      categories,
      items,
    );
    expect(interpreted.maxDailyPriceToman).toBe(500_000);
    expect(interpreted.maxDailyPriceRial).toBe(5_000_000);
    expect(interpreted.ambiguities.join(" ")).toContain("بودجهٔ کل");
  });

  it("does not invent a daily filter from a total budget without days", () => {
    const { interpreted } = validateExtraction(
      extraction({ priceScope: "total", days: null }),
      categories,
      items,
    );
    expect(interpreted.maxDailyPriceRial).toBeNull();
    expect(interpreted.ambiguities.length).toBeGreaterThan(0);
  });

  it("does not apply a price filter when scope is unclear", () => {
    const { interpreted } = validateExtraction(
      extraction({ priceScope: null }),
      categories,
      items,
    );
    expect(interpreted.maxDailyPriceRial).toBeNull();
  });
});

describe("validateExtraction", () => {
  it("keeps Canon 330 honest: requested model not in catalog", () => {
    const { interpreted, catalogItemSlug } = validateExtraction(
      extraction(),
      categories,
      items,
    );
    expect(interpreted.category).toEqual({ slug: "cameras", name: "دوربین" });
    expect(interpreted.brand).toBe("Canon");
    expect(interpreted.requestedModel).toBe("Canon 330");
    expect(interpreted.catalogItem).toBeNull();
    expect(interpreted.requestedModelNotInCatalog).toBe(true);
    expect(interpreted.maxDailyPriceRial).toBe(5_000_000);
    expect(interpreted.days).toBe(8);
    expect(catalogItemSlug).toBeNull();
  });

  it("nulls unknown category, brand and catalog item", () => {
    const { interpreted, catalogItemSlug } = validateExtraction(
      extraction({
        categorySlug: "spaceships",
        brand: "Nokia",
        catalogItemSlug: "canon-330",
        requestedModel: null,
      }),
      categories,
      items,
    );
    expect(interpreted.category).toBeNull();
    expect(interpreted.brand).toBeNull();
    expect(interpreted.catalogItem).toBeNull();
    expect(catalogItemSlug).toBeNull();
  });

  it("canonicalises brand case and a genuine catalog item", () => {
    const { interpreted, catalogItemSlug } = validateExtraction(
      extraction({
        brand: "fujifilm",
        requestedModel: "Fujifilm X-T4",
        catalogItemSlug: "fujifilm-x-t4",
        maxPriceAmount: 450_000,
        days: 3,
      }),
      categories,
      items,
    );
    expect(interpreted.brand).toBe("Fujifilm");
    expect(interpreted.catalogItem).toEqual({
      slug: "fujifilm-x-t4",
      name: "Fujifilm X-T4",
    });
    expect(interpreted.requestedModelNotInCatalog).toBe(false);
    expect(catalogItemSlug).toBe("fujifilm-x-t4");
  });

  it("returns no filters for non-rental text", () => {
    const { interpreted } = validateExtraction(
      extraction({ isRentalSearch: false }),
      categories,
      items,
    );
    expect(interpreted.isRentalSearch).toBe(false);
    expect(interpreted.category).toBeNull();
    expect(interpreted.brand).toBeNull();
    expect(interpreted.days).toBeNull();
  });
});
