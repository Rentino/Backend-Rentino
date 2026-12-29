import { GearDto } from "../gear/gear.serializer";

export interface CatalogCategory {
  id: string;
  name: string;
  slug: string;
}

export interface CatalogItemRef {
  slug: string;
  name: string;
  brand: string | null;
  categorySlug: string;
  pricePerDay: number;
}

/** Raw shape Gemini is asked to return; never trusted without validation. */
export interface GeminiExtraction {
  isRentalSearch: boolean;
  categorySlug: string | null;
  brand: string | null;
  requestedModel: string | null;
  catalogItemSlug: string | null;
  minPriceAmount: number | null;
  maxPriceAmount: number | null;
  priceUnit: "toman" | "rial" | null;
  priceScope: "daily" | "total" | null;
  days: number | null;
  searchKeywords: string[];
  ambiguities: string[];
}

export interface InterpretedAiSearch {
  isRentalSearch: boolean;
  category: { slug: string; name: string } | null;
  brand: string | null;
  requestedModel: string | null;
  catalogItem: { slug: string; name: string } | null;
  requestedModelNotInCatalog: boolean;
  minDailyPriceRial: number | null;
  maxDailyPriceRial: number | null;
  minDailyPriceToman: number | null;
  maxDailyPriceToman: number | null;
  days: number | null;
  ambiguities: string[];
}

export type AiGearDto = GearDto & {
  estimatedTotalRial: number | null;
  estimatedTotalToman: number | null;
};

export interface AiSearchResponse {
  query: string;
  interpreted: InterpretedAiSearch;
  exactResults: AiGearDto[];
  alternatives: Array<{ reason: string; item: AiGearDto }>;
}

export interface ValidatedExtraction {
  interpreted: InterpretedAiSearch;
  catalogItemSlug: string | null;
  searchKeywords: string[];
}

export const GEMINI_EXTRACTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "isRentalSearch",
    "categorySlug",
    "brand",
    "requestedModel",
    "catalogItemSlug",
    "minPriceAmount",
    "maxPriceAmount",
    "priceUnit",
    "priceScope",
    "days",
    "searchKeywords",
    "ambiguities",
  ],
  properties: {
    isRentalSearch: { type: "boolean" },
    categorySlug: { type: ["string", "null"] },
    brand: { type: ["string", "null"] },
    requestedModel: { type: ["string", "null"] },
    catalogItemSlug: { type: ["string", "null"] },
    minPriceAmount: { type: ["integer", "null"] },
    maxPriceAmount: { type: ["integer", "null"] },
    priceUnit: { type: ["string", "null"], enum: ["toman", "rial", null] },
    priceScope: { type: ["string", "null"], enum: ["daily", "total", null] },
    days: { type: ["integer", "null"] },
    searchKeywords: {
      type: "array",
      items: { type: "string" },
      maxItems: 8,
    },
    ambiguities: {
      type: "array",
      items: { type: "string" },
      maxItems: 5,
    },
  },
} as const;
