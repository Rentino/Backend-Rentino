import { AiSearchService } from "./ai-search.service";
import { GeminiExtraction } from "./ai-search.types";
import { AiSearchRateLimiter } from "./rate-limiter";

const now = new Date("2026-12-28T00:00:00.000Z");

function gear(overrides: Record<string, unknown> = {}) {
  return {
    id: "gear-1",
    providerId: "provider-1",
    categoryId: "cat-cameras",
    name: "Fujifilm X-T4",
    slug: "fujifilm-x-t4",
    description: "دوربین",
    brand: "Fujifilm",
    images: [],
    pricePerDay: 4_200_000,
    stock: 1,
    availableStock: 1,
    specifications: {},
    availability: "AVAILABLE",
    unavailableReason: null,
    isActive: true,
    avgRating: 4.5,
    reviewCount: 3,
    createdAt: now,
    updatedAt: now,
    category: {
      id: "cat-cameras",
      name: "دوربین",
      slug: "cameras",
      icon: null,
      description: null,
      createdAt: now,
      updatedAt: now,
    },
    provider: {
      id: "provider-1",
      name: "ارائه‌دهنده",
      email: "provider@example.com",
      avatarUrl: null,
    },
    ...overrides,
  };
}

const catalog = [
  gear(),
  gear({
    id: "gear-2",
    name: "Canon EOS R6",
    slug: "canon-eos-r6",
    brand: "Canon",
    pricePerDay: 7_000_000,
  }),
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

function makeService(
  geminiResult: () => Promise<{ text?: string }>,
  env: Record<string, string> = {
    AI_SEARCH_ENABLED: "true",
    GEMINI_API_KEY: "test-key-not-real",
  },
) {
  const prisma = {
    category: {
      findMany: jest.fn().mockResolvedValue([
        { id: "cat-cameras", name: "دوربین", slug: "cameras" },
        { id: "cat-laptops", name: "لپ‌تاپ", slug: "laptops" },
      ]),
    },
    gearItem: { findMany: jest.fn().mockResolvedValue(catalog) },
  };
  const config = { get: (key: string) => env[key] };
  const gemini = { extract: jest.fn(geminiResult) };
  const service = new AiSearchService(
    prisma as never,
    config as never,
    gemini as never,
  );
  return { service, prisma, gemini };
}

describe("AiSearchService (mocked Gemini)", () => {
  it("Canon 330: no fake exact result, labeled alternatives only", async () => {
    const { service } = makeService(async () => ({
      text: JSON.stringify(extraction()),
    }));
    const result = await service.search(
      "سلام من یه دوربین canon مدل 330 با قیمت اجاره روزانه حداکثر 500 هزار تومن می‌خوام برای اجاره به مدت 8 روز.",
    );
    expect(result.interpreted.requestedModelNotInCatalog).toBe(true);
    expect(result.interpreted.maxDailyPriceRial).toBe(5_000_000);
    expect(result.exactResults).toEqual([]);
    expect(result.alternatives.length).toBeGreaterThan(0);
    expect(result.alternatives[0].reason).toContain("در کاتالوگ نیست");
    // Provider email must never leak in public results.
    expect(JSON.stringify(result)).not.toContain("provider@example.com");
  });

  it("Fujifilm X-T4 within budget is an exact result with estimate", async () => {
    const { service } = makeService(async () => ({
      text: JSON.stringify(
        extraction({
          brand: "Fujifilm",
          requestedModel: "Fujifilm X-T4",
          catalogItemSlug: "fujifilm-x-t4",
          maxPriceAmount: 450_000,
          days: 3,
          searchKeywords: ["Fujifilm", "X-T4"],
        }),
      ),
    }));
    const result = await service.search(
      "یه دوربین فوجی‌فیلم X-T4 برای سه روز می‌خوام، روزی حداکثر ۴۵۰ هزار تومان",
    );
    expect(result.exactResults).toHaveLength(1);
    expect(result.exactResults[0].slug).toBe("fujifilm-x-t4");
    expect(result.exactResults[0].estimatedTotalToman).toBe(1_260_000);
    expect(result.alternatives).toEqual([]);
  });

  it("exact search respects the Rial price ceiling", async () => {
    const { service } = makeService(async () => ({
      text: JSON.stringify(
        extraction({
          requestedModel: null,
          maxPriceAmount: 500_000,
        }),
      ),
    }));
    const result = await service.search("یه دوربین کانن زیر ۵۰۰ هزار تومن");
    // Canon EOS R6 is 700,000 Toman/day, so it must not be exact.
    expect(result.exactResults).toEqual([]);
    expect(
      result.alternatives.some((alt) => alt.item.slug === "canon-eos-r6"),
    ).toBe(true);
  });

  it("non-rental query returns no catalog filters or results", async () => {
    const { service } = makeService(async () => ({
      text: JSON.stringify(extraction({ isRentalSearch: false })),
    }));
    const result = await service.search("امروز هوا چطوره؟");
    expect(result.interpreted.isRentalSearch).toBe(false);
    expect(result.exactResults).toEqual([]);
    expect(result.alternatives).toEqual([]);
  });

  it("disabled/unconfigured AI returns AI_SEARCH_DISABLED", async () => {
    const { service, gemini } = makeService(async () => ({ text: "{}" }), {
      AI_SEARCH_ENABLED: "false",
    });
    await expect(service.search("دوربین می‌خوام")).rejects.toMatchObject({
      response: { code: "AI_SEARCH_DISABLED" },
      status: 503,
    });
    expect(gemini.extract).not.toHaveBeenCalled();
  });

  it("provider failure and malformed JSON return AI_SEARCH_UNAVAILABLE", async () => {
    const failing = makeService(async () => {
      throw new Error("network down");
    });
    await expect(failing.service.search("دوربین")).rejects.toMatchObject({
      response: { code: "AI_SEARCH_UNAVAILABLE" },
      status: 503,
    });

    const malformed = makeService(async () => ({ text: "not json" }));
    await expect(malformed.service.search("دوربین")).rejects.toMatchObject({
      response: { code: "AI_SEARCH_UNAVAILABLE" },
      status: 503,
    });
  });

  it("provider quota error maps to AI_SEARCH_RATE_LIMITED", async () => {
    const { service } = makeService(async () => {
      throw Object.assign(new Error("quota"), { status: 429 });
    });
    await expect(service.search("دوربین")).rejects.toMatchObject({
      response: { code: "AI_SEARCH_RATE_LIMITED" },
      status: 429,
    });
  });
});

describe("AiSearchRateLimiter", () => {
  it("allows 10 requests per minute per IP, then 429s", () => {
    const limiter = new AiSearchRateLimiter();
    for (let i = 0; i < 10; i += 1) {
      limiter.assertAllowed("1.2.3.4", 1_000 + i);
    }
    expect(() => limiter.assertAllowed("1.2.3.4", 2_000)).toThrow(
      expect.objectContaining({ status: 429 }),
    );
    // A different IP is unaffected; the window resets after a minute.
    limiter.assertAllowed("5.6.7.8", 2_000);
    limiter.assertAllowed("1.2.3.4", 62_000);
  });
});
