import {
  CatalogCategory,
  CatalogItemRef,
  GeminiExtraction,
  ValidatedExtraction,
} from "./ai-search.types";

const MAX_PRICE_AMOUNT = 1_000_000_000_000;
const MAX_DAYS = 365;

function cleanString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/\s+/g, " ").slice(0, maxLength);
  return cleaned ? cleaned : null;
}

function cleanStringArray(
  value: unknown,
  maxItems: number,
  maxLength: number,
): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const entry of value) {
    const cleaned = cleanString(entry, maxLength);
    if (cleaned && !result.includes(cleaned)) result.push(cleaned);
    if (result.length >= maxItems) break;
  }
  return result;
}

function cleanPositiveInteger(value: unknown, max: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (!Number.isInteger(value) || value <= 0 || value > max) return null;
  return value;
}

/** Parses Gemini JSON defensively; returns null for anything unusable. */
export function parseGeminiExtraction(
  text: string | undefined | null,
): GeminiExtraction | null {
  if (!text?.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const raw = parsed as Record<string, unknown>;
  if (typeof raw.isRentalSearch !== "boolean") return null;

  return {
    isRentalSearch: raw.isRentalSearch,
    categorySlug: cleanString(raw.categorySlug, 100),
    brand: cleanString(raw.brand, 100),
    requestedModel: cleanString(raw.requestedModel, 120),
    catalogItemSlug: cleanString(raw.catalogItemSlug, 160),
    minPriceAmount: cleanPositiveInteger(raw.minPriceAmount, MAX_PRICE_AMOUNT),
    maxPriceAmount: cleanPositiveInteger(raw.maxPriceAmount, MAX_PRICE_AMOUNT),
    priceUnit:
      raw.priceUnit === "toman" || raw.priceUnit === "rial"
        ? raw.priceUnit
        : null,
    priceScope:
      raw.priceScope === "daily" || raw.priceScope === "total"
        ? raw.priceScope
        : null,
    days: cleanPositiveInteger(raw.days, MAX_DAYS),
    searchKeywords: cleanStringArray(raw.searchKeywords, 8, 60),
    ambiguities: cleanStringArray(raw.ambiguities, 5, 200),
  };
}

/** Deterministic money conversion. 1 Toman = 10 Rial; integers only. */
export function amountToRial(amount: number, unit: "toman" | "rial"): number {
  return unit === "toman" ? amount * 10 : amount;
}

function dailyFromTotal(
  totalRial: number,
  days: number,
  kind: "min" | "max",
): number {
  // A max total budget must not round up past the budget; a min total must
  // not round down below it.
  return kind === "max"
    ? Math.floor(totalRial / days)
    : Math.ceil(totalRial / days);
}

/**
 * Validates model output against the real catalog and converts money in
 * backend code. Unknown category/brand/item values are nulled, never
 * silently applied as filters.
 */
export function validateExtraction(
  extraction: GeminiExtraction,
  categories: CatalogCategory[],
  items: CatalogItemRef[],
): ValidatedExtraction {
  const ambiguities = [...extraction.ambiguities];

  if (!extraction.isRentalSearch) {
    return {
      catalogItemSlug: null,
      searchKeywords: [],
      interpreted: {
        isRentalSearch: false,
        category: null,
        brand: null,
        requestedModel: null,
        catalogItem: null,
        requestedModelNotInCatalog: false,
        minDailyPriceRial: null,
        maxDailyPriceRial: null,
        minDailyPriceToman: null,
        maxDailyPriceToman: null,
        days: null,
        ambiguities,
      },
    };
  }

  const categoryBySlug = new Map(categories.map((c) => [c.slug, c]));
  const itemBySlug = new Map(items.map((i) => [i.slug, i]));
  const brands = [
    ...new Set(
      items
        .map((i) => i.brand?.trim())
        .filter((brand): brand is string => Boolean(brand)),
    ),
  ];

  let catalogItem = extraction.catalogItemSlug
    ? (itemBySlug.get(extraction.catalogItemSlug) ?? null)
    : null;
  if (extraction.catalogItemSlug && !catalogItem) {
    ambiguities.push("مدل انتخاب‌شده در کاتالوگ فعلی وجود ندارد.");
  }

  let category = extraction.categorySlug
    ? (categoryBySlug.get(extraction.categorySlug) ?? null)
    : null;
  if (extraction.categorySlug && !category) {
    ambiguities.push("دسته‌بندی استخراج‌شده در کاتالوگ وجود ندارد.");
  }

  let brand =
    brands.find(
      (candidate) =>
        candidate.toLowerCase() === extraction.brand?.toLowerCase(),
    ) ?? null;
  if (extraction.brand && !brand) {
    ambiguities.push("برند استخراج‌شده در کاتالوگ فعلی وجود ندارد.");
  }

  // A genuine catalog item is authoritative for its own category/brand.
  if (catalogItem) {
    category = categoryBySlug.get(catalogItem.categorySlug) ?? category;
    brand = catalogItem.brand ?? brand;
  }

  const days = extraction.days;
  let minDailyPriceRial: number | null = null;
  let maxDailyPriceRial: number | null = null;

  const hasPrice =
    extraction.minPriceAmount !== null || extraction.maxPriceAmount !== null;
  if (hasPrice && !extraction.priceUnit) {
    ambiguities.push("واحد قیمت مشخص نیست؛ فیلتر قیمت اعمال نشد.");
  } else if (hasPrice && !extraction.priceScope) {
    ambiguities.push(
      "مشخص نیست قیمت روزانه است یا بودجهٔ کل؛ فیلتر قیمت اعمال نشد.",
    );
  } else if (hasPrice && extraction.priceUnit && extraction.priceScope) {
    const convert = (amount: number | null, kind: "min" | "max") => {
      if (amount === null || !extraction.priceUnit) return null;
      const rial = amountToRial(amount, extraction.priceUnit);
      if (extraction.priceScope === "daily") return rial;
      if (!days) return null;
      return dailyFromTotal(rial, days, kind);
    };
    minDailyPriceRial = convert(extraction.minPriceAmount, "min");
    maxDailyPriceRial = convert(extraction.maxPriceAmount, "max");
    if (extraction.priceScope === "total" && !days) {
      ambiguities.push("بودجهٔ کل بدون تعداد روز به قیمت روزانه تبدیل نشد.");
    } else if (extraction.priceScope === "total" && days) {
      ambiguities.push(
        `سقف روزانه از تقسیم بودجهٔ کل بر ${days} روز محاسبه شد.`,
      );
    }
  }

  if (
    minDailyPriceRial !== null &&
    maxDailyPriceRial !== null &&
    minDailyPriceRial > maxDailyPriceRial
  ) {
    ambiguities.push("بازهٔ قیمت نامعتبر بود و فیلتر قیمت اعمال نشد.");
    minDailyPriceRial = null;
    maxDailyPriceRial = null;
  }

  const requestedModel = extraction.requestedModel;
  // If the model named a catalog item but no requested model text, the item
  // name is the requested model. If it named a model with no catalog item,
  // that model is honestly reported as not in the catalog.
  const requestedModelNotInCatalog = Boolean(requestedModel && !catalogItem);
  if (requestedModelNotInCatalog) {
    catalogItem = null;
  }

  return {
    catalogItemSlug: catalogItem?.slug ?? null,
    searchKeywords: extraction.searchKeywords,
    interpreted: {
      isRentalSearch: true,
      category: category ? { slug: category.slug, name: category.name } : null,
      brand,
      requestedModel: requestedModel ?? catalogItem?.name ?? null,
      catalogItem: catalogItem
        ? { slug: catalogItem.slug, name: catalogItem.name }
        : null,
      requestedModelNotInCatalog,
      minDailyPriceRial,
      maxDailyPriceRial,
      minDailyPriceToman:
        minDailyPriceRial === null ? null : Math.floor(minDailyPriceRial / 10),
      maxDailyPriceToman:
        maxDailyPriceRial === null ? null : Math.floor(maxDailyPriceRial / 10),
      days,
      ambiguities: [...new Set(ambiguities)].slice(0, 6),
    },
  };
}
