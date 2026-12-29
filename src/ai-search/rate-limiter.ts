import { HttpException, HttpStatus, Injectable } from "@nestjs/common";

/**
 * Small in-memory per-IP limiter for the public AI endpoint.
 * Limitation: counters are per process, so with multiple API instances the
 * effective limit is multiplied by the instance count. Acceptable for the
 * single-instance demo deployment; move to Redis if the API scales out.
 */
@Injectable()
export class AiSearchRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly limit = 10;
  private readonly windowMs = 60_000;

  assertAllowed(ip: string, now = Date.now()): void {
    const recent = (this.hits.get(ip) ?? []).filter(
      (at) => now - at < this.windowMs,
    );
    if (recent.length >= this.limit) {
      this.hits.set(ip, recent);
      throw new HttpException(
        {
          code: "AI_SEARCH_RATE_LIMITED",
          message:
            "تعداد درخواست‌های جستجوی هوشمند زیاد شده است؛ کمی صبر کنید و دوباره تلاش کنید.",
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    recent.push(now);
    this.hits.set(ip, recent);
    // Opportunistic cleanup so the map cannot grow unboundedly.
    if (this.hits.size > 10_000) {
      for (const [key, value] of this.hits) {
        if (value.every((at) => now - at >= this.windowMs)) {
          this.hits.delete(key);
        }
      }
    }
  }
}
