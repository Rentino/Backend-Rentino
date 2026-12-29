import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { GoogleGenAI } from "@google/genai";
import { GEMINI_EXTRACTION_SCHEMA } from "./ai-search.types";

export const GEMINI_CLIENT = Symbol("GEMINI_CLIENT");

export interface GeminiExtractionResult {
  text: string | undefined;
  usage?: unknown;
}

/** Seam for tests: the service depends on this, never on the SDK directly. */
export interface GeminiClient {
  extract(prompt: string): Promise<GeminiExtractionResult>;
}

@Injectable()
export class GoogleGeminiClient implements GeminiClient {
  constructor(private readonly config: ConfigService) {}

  async extract(prompt: string): Promise<GeminiExtractionResult> {
    const apiKey = this.config.get<string>("GEMINI_API_KEY")?.trim();
    const model =
      this.config.get<string>("GEMINI_MODEL")?.trim() ||
      "gemini-3.5-flash-lite";
    const ai = new GoogleGenAI({ apiKey });
    const interaction = await ai.interactions.create({
      model,
      input: prompt,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: GEMINI_EXTRACTION_SCHEMA,
      },
    });
    return {
      text: interaction.output_text,
      usage: (interaction as { usage?: unknown }).usage,
    };
  }
}
