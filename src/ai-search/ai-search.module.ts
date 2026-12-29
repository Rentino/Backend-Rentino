import { Module } from "@nestjs/common";
import { AiSearchController } from "./ai-search.controller";
import { AiSearchService } from "./ai-search.service";
import { GEMINI_CLIENT, GoogleGeminiClient } from "./gemini.client";
import { AiSearchRateLimiter } from "./rate-limiter";

@Module({
  controllers: [AiSearchController],
  providers: [
    AiSearchService,
    AiSearchRateLimiter,
    { provide: GEMINI_CLIENT, useClass: GoogleGeminiClient },
  ],
})
export class AiSearchModule {}
