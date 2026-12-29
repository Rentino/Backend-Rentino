import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../app.module";
import { API_PREFIX } from "../common/constants";
import { validationExceptionFactory } from "../common/pipes/validation-exception.factory";
import { PrismaService } from "../prisma/prisma.service";
import { GEMINI_CLIENT } from "./gemini.client";

const now = new Date("2026-12-28T00:00:00.000Z");

const prismaMock = {
  $connect: jest.fn(),
  $disconnect: jest.fn(),
  category: {
    findMany: jest
      .fn()
      .mockResolvedValue([
        { id: "cat-cameras", name: "دوربین", slug: "cameras" },
      ]),
  },
  gearItem: {
    findMany: jest.fn().mockResolvedValue([
      {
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
      },
    ]),
  },
};

describe("POST /api/v1/gear/ai-search (mocked Gemini + Prisma)", () => {
  let app: INestApplication;
  const geminiMock = {
    extract: jest.fn().mockResolvedValue({
      text: JSON.stringify({
        isRentalSearch: true,
        categorySlug: "cameras",
        brand: "Fujifilm",
        requestedModel: "Fujifilm X-T4",
        catalogItemSlug: "fujifilm-x-t4",
        minPriceAmount: null,
        maxPriceAmount: 450_000,
        priceUnit: "toman",
        priceScope: "daily",
        days: 3,
        searchKeywords: ["Fujifilm", "X-T4"],
        ambiguities: [],
      }),
    }),
  };

  beforeAll(async () => {
    process.env.AI_SEARCH_ENABLED = "true";
    process.env.GEMINI_API_KEY = "test-key-not-real";
    process.env.JWT_ACCESS_SECRET = "test-access-secret";
    process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .overrideProvider(GEMINI_CLIENT)
      .useValue(geminiMock)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix(API_PREFIX, { exclude: ["health"] });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: false,
        exceptionFactory: validationExceptionFactory,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AI_SEARCH_ENABLED;
    delete process.env.GEMINI_API_KEY;
  });

  it("returns the envelope shape the frontend consumes", async () => {
    const response = await request(app.getHttpServer())
      .post("/api/v1/gear/ai-search")
      .send({
        query:
          "یه دوربین فوجی‌فیلم X-T4 برای سه روز می‌خوام، روزی حداکثر ۴۵۰ هزار تومان",
      })
      .expect(201);
    expect(response.body.success).toBe(true);
    expect(response.body.data.interpreted.catalogItem.slug).toBe(
      "fujifilm-x-t4",
    );
    expect(response.body.data.exactResults).toHaveLength(1);
    expect(response.body.data.exactResults[0].estimatedTotalToman).toBe(
      1_260_000,
    );
    expect(JSON.stringify(response.body)).not.toContain("provider@example.com");
  });

  it("rejects an empty query with 400", async () => {
    await request(app.getHttpServer())
      .post("/api/v1/gear/ai-search")
      .send({ query: "   " })
      .expect(400);
  });
});
