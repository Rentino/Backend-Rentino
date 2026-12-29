import { Body, Controller, Post, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request } from "express";
import { AiSearchService } from "./ai-search.service";
import { AiSearchDto } from "./dto/ai-search.dto";
import { AiSearchRateLimiter } from "./rate-limiter";

@ApiTags("gear")
@Controller("gear")
export class AiSearchController {
  constructor(
    private readonly aiSearchService: AiSearchService,
    private readonly rateLimiter: AiSearchRateLimiter,
  ) {}

  @Post("ai-search")
  @ApiOperation({
    summary: "Natural-language AI search over active listings (public)",
    description:
      "Gemini extracts structured filters server-side; the backend validates them against the catalog, converts Toman/Rial deterministically, and returns exact results plus separately labeled alternatives.",
  })
  search(@Body() dto: AiSearchDto, @Req() request: Request) {
    this.rateLimiter.assertAllowed(request.ip ?? "unknown");
    return this.aiSearchService.search(dto.query);
  }
}
