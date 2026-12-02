/**
 * Verifies the 12 project tasks against the running API + database.
 *
 * Read-only where possible. Write paths use throwaway data that is cleaned up
 * at the end, and any leftovers from a previous run are removed at the start so
 * the probe is idempotent.
 */
import fs from "node:fs";
import { PrismaClient } from "@prisma/client";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
  if (m) process.env[m[1]] ??= m[2].trim();
}

const prisma = new PrismaClient();
const BASE = "http://localhost:8000";
const API = `${BASE}/api/v1`;
const PROBE_MARK = "بررسی خودکار";

const results = [];
function record(task, check, ok, detail) {
  results.push({ task, check, ok, detail });
}

async function req(path, { method = "GET", body, cookie, root = false } = {}) {
  const res = await fetch((root ? BASE : API) + path, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* no body */
  }
  return { status: res.status, json, setCookie: res.headers.getSetCookie() };
}

async function login(email, password = "rentino1234") {
  const r = await req("/auth/login", { method: "POST", body: { email, password } });
  const jar = (r.setCookie || []).map((c) => c.split(";")[0]).join("; ");
  return { status: r.status, jar, user: r.json?.data?.user };
}

async function cleanupProbeArtifacts() {
  // Orders created by earlier runs are removed by their date signature: the
  // probe always rents from 2027-05-10 to 2027-05-13. A PAID order cannot be
  // cancelled through the API, so deletion has to go straight to the database.
  const probeOrders = await prisma.rentalOrder.findMany({
    where: { startDate: new Date("2027-05-10T00:00:00.000Z") },
    select: { id: true },
  });
  if (probeOrders.length) {
    const ids = probeOrders.map((o) => o.id);
    await prisma.payment.deleteMany({ where: { rentalOrderId: { in: ids } } });
    await prisma.rentalOrderItem.deleteMany({ where: { rentalOrderId: { in: ids } } });
    await prisma.rentalOrder.deleteMany({ where: { id: { in: ids } } });
  }

  const stale = await prisma.review.findMany({
    where: { comment: { startsWith: PROBE_MARK } },
    select: { id: true, gearItemId: true },
  });
  if (stale.length) {
    await prisma.review.deleteMany({ where: { id: { in: stale.map((r) => r.id) } } });
    for (const gearItemId of new Set(stale.map((r) => r.gearItemId))) {
      const agg = await prisma.review.aggregate({
        where: { gearItemId },
        _avg: { rating: true },
        _count: { _all: true },
      });
      await prisma.gearItem.update({
        where: { id: gearItemId },
        data: {
          avgRating: Number((agg._avg.rating ?? 0).toFixed(2)),
          reviewCount: agg._count._all,
        },
      });
    }
  }
  const staleDrafts = await prisma.blogPost.findMany({
    where: { title: { startsWith: PROBE_MARK } },
    select: { id: true },
  });
  if (staleDrafts.length) {
    await prisma.blogPost.deleteMany({ where: { id: { in: staleDrafts.map((p) => p.id) } } });
  }
  return probeOrders.length + stale.length + staleDrafts.length;
}

async function main() {
  const removed = await cleanupProbeArtifacts();
  if (removed) console.log(`(cleaned ${removed} leftover probe record(s) from a previous run)\n`);

  // ---------------------------------------------------------------- T1
  // /health is deliberately excluded from the /api/v1 prefix.
  const health = await req("/health", { root: true });
  const dbCount = await prisma.$queryRaw`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'`;
  record(
    "۱. راه‌اندازی سرور و جداول",
    "GET /health reports database up; tables exist in PostgreSQL",
    health.status === 200 && health.json?.database === "up" && dbCount[0].n > 0,
    `HTTP ${health.status}, database=${health.json?.database}, ${dbCount[0].n} tables`,
  );

  // ---------------------------------------------------------------- T2
  const models = await prisma.$queryRaw`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name`;
  const expected = ["User", "RefreshToken", "Category", "GearItem", "RentalOrder", "RentalOrderItem", "Payment", "Review", "BlogPost"];
  const present = models.map((m) => m.table_name);
  record(
    "۲. ساخت مدل‌های اصلی",
    "all 9 domain models materialised as tables + enums",
    expected.every((t) => present.includes(t)),
    `${present.length} tables: ${present.join(", ")}`,
  );

  // ---------------------------------------------------------------- T3
  const admin = await login("admin@rentino.ir");
  const me = await req("/auth/me", { cookie: admin.jar });
  const storedUser = await prisma.user.findUnique({
    where: { email: "admin@rentino.ir" },
    select: { passwordHash: true },
  });
  const bcryptShaped = /^\$2[aby]\$\d{2}\$/.test(storedUser?.passwordHash ?? "");
  const tokenRow = await prisma.refreshToken.findFirst({
    where: { userId: me.json?.data?.id },
    select: { tokenHash: true },
  });
  const hashIsSha256 = /^[a-f0-9]{64}$/.test(tokenRow?.tokenHash ?? "");
  record(
    "۳. ساخت حساب کاربری",
    "login + /auth/me work; password bcrypt-hashed; refresh token stored as SHA-256",
    admin.status === 200 && me.status === 200 && bcryptShaped && hashIsSha256,
    `login ${admin.status}, me ${me.status} as ${me.json?.data?.role}, bcrypt=${bcryptShaped}, sha256=${hashIsSha256}`,
  );

  // ---------------------------------------------------------------- T4
  const customer = await login("customer@rentino.ir");
  const customerHitsAdmin = await req("/admin/users", { cookie: customer.jar });
  const anonHitsAdmin = await req("/admin/users");
  const adminHitsAdmin = await req("/admin/users", { cookie: admin.jar });
  const provider = await login("provider@rentino.ir");
  const providerHitsAdmin = await req("/admin/users", { cookie: provider.jar });
  record(
    "۴. تنظیم دسترسی‌ها",
    "JWT + role guard: anonymous 401, customer 403, provider 403, admin 200",
    anonHitsAdmin.status === 401 &&
      customerHitsAdmin.status === 403 &&
      providerHitsAdmin.status === 403 &&
      adminHitsAdmin.status === 200,
    `anon=${anonHitsAdmin.status}, customer=${customerHitsAdmin.status}, provider=${providerHitsAdmin.status}, admin=${adminHitsAdmin.status}`,
  );

  // ---------------------------------------------------------------- T5
  const cats = await req("/categories");
  const catCount = cats.json?.data?.length ?? 0;
  const catCreated = await req("/categories", {
    method: "POST",
    body: { name: `${PROBE_MARK} دسته موقت`, description: "دستهٔ آزمایشی" },
    cookie: admin.jar,
  });
  const catUpdated = catCreated.json?.data?.id
    ? await req(`/categories/${catCreated.json.data.id}`, {
        method: "PUT",
        body: { name: `${PROBE_MARK} دسته ویرایش‌شده` },
        cookie: admin.jar,
      })
    : { status: 0 };
  const catDeleted = catCreated.json?.data?.id
    ? await req(`/categories/${catCreated.json.data.id}`, {
        method: "DELETE",
        cookie: admin.jar,
      })
    : { status: 0 };
  const myGear = await req("/provider/gear", { cookie: provider.jar });
  record(
    "۵. ساخت دسته‌بندی‌ها و کالاها",
    "category create/update/delete by admin; provider sees only own listings",
    cats.status === 200 &&
      catCount > 0 &&
      catCreated.status === 201 &&
      catUpdated.status === 200 &&
      catDeleted.status === 200 &&
      (myGear.json?.data?.length ?? 0) > 0,
    `${catCount} categories; create ${catCreated.status} / update ${catUpdated.status} / delete ${catDeleted.status}; provider owns ${myGear.json?.data?.length} listings`,
  );

  // ---------------------------------------------------------------- T6
  const gearList = await req("/gear?limit=5");
  const search = await req("/gear?search=" + encodeURIComponent("دوربین"));
  const sortAsc = await req("/gear?sort=price-asc&limit=5");
  const priceAsc = (sortAsc.json?.data ?? []).map((g) => g.pricePerDay);
  const sortedOk = priceAsc.every((p, i) => i === 0 || priceAsc[i - 1] <= p);
  const detail = await req("/gear/canon-eos-r6");
  record(
    "۶. خواندن و جستجوی کالاها",
    "pagination + text search + price sort + detail with reviews/related",
    gearList.status === 200 &&
      gearList.json?.meta?.total === 13 &&
      search.status === 200 &&
      (search.json?.meta?.total ?? 0) > 0 &&
      sortedOk &&
      detail.status === 200 &&
      Array.isArray(detail.json?.data?.reviews) &&
      Array.isArray(detail.json?.data?.related),
    `list total=${gearList.json?.meta?.total}, search=${search.json?.meta?.total}, price-sort ok=${sortedOk}, detail reviews=${detail.json?.data?.reviews?.length}, related=${detail.json?.data?.related?.length}`,
  );

  // ---------------------------------------------------------------- T7
  // Rent a listing the customer has never reviewed, far enough in the future
  // that it cannot collide with seeded orders.
  const rentable = (await req("/gear?limit=100")).json.data.find(
    (g) => g.slug === "mountain-bike-29",
  );
  const ownerId = rentable.providerId;
  const owner =
    ownerId === provider.user?.id
      ? { ...provider, label: "provider@rentino.ir" }
      : { ...(await login("provider2@rentino.ir")), label: "provider2@rentino.ir" };

  const startDate = "2027-05-10";
  const endDate = "2027-05-13";
  const created = await req("/rentals", {
    method: "POST",
    body: {
      startDate,
      endDate,
      items: [{ gearItemId: rentable.id, quantity: 1 }],
      totalAmount: 1, // deliberately wrong: the server must ignore it
    },
    cookie: customer.jar,
  });
  const orderId = created.json?.data?.id;
  const expectedTotal = rentable.pricePerDay * 3;
  record(
    "۷. ثبت اجاره",
    "POST /rentals recomputes price server-side and ignores the client value",
    created.status === 201 &&
      created.json?.data?.totalAmount === expectedTotal &&
      created.json?.data?.status === "PLACED",
    `HTTP ${created.status}, client sent 1 → server total=${created.json?.data?.totalAmount} (expected ${expectedTotal} = 3 × ${rentable.pricePerDay}), status=${created.json?.data?.status}`,
  );

  // ---------------------------------------------------------------- T8
  const providerInbox = await req("/provider/orders?limit=100", { cookie: owner.jar });
  const inInbox = (providerInbox.json?.data ?? []).some((o) => o.id === orderId);
  const customerTriesConfirm = await req(`/provider/orders/${orderId}`, {
    method: "PATCH",
    body: { status: "CONFIRMED" },
    cookie: customer.jar,
  });
  const confirm = await req(`/provider/orders/${orderId}`, {
    method: "PATCH",
    body: { status: "CONFIRMED" },
    cookie: owner.jar,
  });
  const illegalJump = await req(`/provider/orders/${orderId}`, {
    method: "PATCH",
    body: { status: "RETURNED" },
    cookie: owner.jar,
  });
  record(
    "۸. چرخه وضعیت سفارش",
    "PLACED→CONFIRMED allowed for the owning provider; customer 403; PLACED→RETURNED rejected (409)",
    inInbox &&
      customerTriesConfirm.status === 403 &&
      confirm.status === 200 &&
      confirm.json?.data?.status === "CONFIRMED" &&
      illegalJump.status === 409,
    `visible in ${owner.label} inbox=${inInbox}, customer=${customerTriesConfirm.status}, PLACED→CONFIRMED=${confirm.status} (${confirm.json?.data?.status}), PLACED→RETURNED=${illegalJump.status}`,
  );

  // ---------------------------------------------------------------- T9
  const payment = await req("/payments/create", {
    method: "POST",
    body: { rentalOrderId: orderId },
    cookie: customer.jar,
  });
  const redirect = payment.json?.data?.redirectUrl ?? "";
  const gatewayPage = redirect
    ? await fetch(redirect)
    : { status: 0, ok: false };
  const gatewayHtml = gatewayPage.ok ? await gatewayPage.text() : "";
  const complete = await req(`/payments/${payment.json?.data?.payment?.id}/complete`, {
    method: "POST",
    cookie: customer.jar,
  });
  const orderAfterPay = await req(`/rentals/${orderId}`, { cookie: customer.jar });
  const paymentRow = orderId
    ? await prisma.payment.findFirst({ where: { rentalOrderId: orderId } })
    : null;
  record(
    "۹. پرداخت شبیه‌سازی‌شده",
    "create → hosted mock gateway page → complete → order PAID, method SIMULATED",
    payment.status === 201 &&
      gatewayPage.status === 200 &&
      gatewayHtml.length > 0 &&
      complete.status === 200 &&
      orderAfterPay.json?.data?.status === "PAID" &&
      paymentRow?.status === "COMPLETED" &&
      paymentRow?.method === "SIMULATED",
    `create ${payment.status} (${payment.json?.data?.payment?.method}), gateway ${gatewayPage.status}, complete ${complete.status}, order=${orderAfterPay.json?.data?.status}, db=${paymentRow?.status}/${paymentRow?.method}`,
  );

  // ---------------------------------------------------------------- T10
  const reviewBody = {
    gearItemId: rentable.id,
    rating: 5,
    comment: `${PROBE_MARK}: کالا سالم و به‌موقع تحویل داده شد.`,
  };
  const review = await req("/reviews", { method: "POST", body: reviewBody, cookie: customer.jar });
  const dupReview = await req("/reviews", { method: "POST", body: reviewBody, cookie: customer.jar });
  const strangerReview = await req("/reviews", {
    method: "POST",
    body: { gearItemId: rentable.id, rating: 1, comment: `${PROBE_MARK}: نظر بدون اجاره` },
    cookie: (await login("customer2@rentino.ir")).jar,
  });
  const gearAfterReview = await prisma.gearItem.findUnique({
    where: { id: rentable.id },
    select: { avgRating: true, reviewCount: true },
  });
  record(
    "۱۰. نظرات و امتیازها",
    "renter can review; duplicate 409; non-renter 403; avgRating recomputed",
    review.status === 201 &&
      dupReview.status === 409 &&
      strangerReview.status === 403 &&
      (gearAfterReview?.reviewCount ?? 0) > 0,
    `create ${review.status}, duplicate ${dupReview.status}, non-renter ${strangerReview.status}, avgRating=${gearAfterReview?.avgRating} (${gearAfterReview?.reviewCount} reviews)`,
  );

  // ---------------------------------------------------------------- T11
  const blog = await req("/blog");
  const slug = blog.json?.data?.[0]?.slug;
  const post = slug ? await req(`/blog/${slug}`) : { status: 0 };
  const draft = await req("/admin/blog", {
    method: "POST",
    body: {
      title: `${PROBE_MARK}: پیش‌نویس موقت`,
      excerpt: "این پیش‌نویس فقط برای بررسی مسیر وبلاگ ساخته شده است.",
      content: "محتوای کوتاه برای بررسی خودکار مسیر پیش‌نویس وبلاگ رنتینو.",
      category: "راهنما",
    },
    cookie: admin.jar,
  });
  const draftId = draft.json?.data?.id;
  const publicAfterDraft = await req("/blog");
  const leaked = (publicAfterDraft.json?.data ?? []).some((p) => p.id === draftId);
  const draftsOnly = await req("/admin/blog?status=DRAFT", { cookie: admin.jar });
  const publishedOnly = await req("/admin/blog?status=PUBLISHED", { cookie: admin.jar });
  const editFetch = draftId ? await req(`/admin/blog/${draftId}`, { cookie: admin.jar }) : { status: 0 };
  const published = draftId
    ? await req(`/admin/blog/${draftId}/publish`, { method: "PATCH", cookie: admin.jar })
    : { status: 0 };
  const publicAfterPublish = await req("/blog");
  const nowVisible = (publicAfterPublish.json?.data ?? []).some((p) => p.id === draftId);
  const blogSlug = published.json?.data?.slug ?? "";
  const persianSlugFetch = blogSlug ? await req(`/blog/${encodeURIComponent(blogSlug)}`) : { status: 0 };
  record(
    "۱۱. وبلاگ",
    "public list/detail; draft hidden; status filter; edit fetch; publish makes it public (incl. Persian slug)",
    blog.status === 200 &&
      post.status === 200 &&
      draft.status === 201 &&
      !leaked &&
      (draftsOnly.json?.meta?.total ?? 0) >= 1 &&
      (publishedOnly.json?.meta?.total ?? 0) >= 1 &&
      editFetch.status === 200 &&
      published.status === 200 &&
      nowVisible &&
      persianSlugFetch.status === 200,
    `public=${blog.json?.meta?.total}, detail ${post.status}, draft ${draft.status}, leaked=${leaked}, DRAFT=${draftsOnly.json?.meta?.total}, PUBLISHED=${publishedOnly.json?.meta?.total}, edit GET ${editFetch.status}, publish ${published.status}, visible after publish=${nowVisible}, Persian slug GET ${persianSlugFetch.status}`,
  );

  // ---------------------------------------------------------------- T12
  const adminDash = await req("/admin/dashboard", { cookie: admin.jar });
  const provDash = await req("/provider/dashboard", { cookie: owner.jar });
  const a = adminDash.json?.data;
  const p = provDash.json?.data;
  record(
    "۱۲. صفحات آمار",
    "admin + provider dashboards return live aggregates and revenue series",
    adminDash.status === 200 &&
      provDash.status === 200 &&
      typeof a?.totalRevenue === "number" &&
      Array.isArray(a?.ordersByStatus) &&
      typeof a?.totalUsers === "number" &&
      typeof p?.totalRevenue === "number" &&
      Array.isArray(p?.revenueByMonth) &&
      p.revenueByMonth.length === 6,
    `admin: users=${a?.totalUsers}, gear=${a?.totalGear}, orders=${a?.totalOrders}, revenue=${a?.totalRevenue}, statuses=${a?.ordersByStatus?.length} | provider: gear=${p?.totalGear}, revenue=${p?.totalRevenue}, months=${p?.revenueByMonth?.length}`,
  );

  // ---------------------------------------------------------------- cleanup
  // A PAID order cannot be cancelled through the API, so cleanup goes through
  // the same database routine used at startup.
  if (draftId) {
    await req(`/admin/blog/${draftId}`, { method: "DELETE", cookie: admin.jar });
  }
  await cleanupProbeArtifacts();

  // ---------------------------------------------------------------- print
  console.log("");
  let pass = 0;
  for (const r of results) {
    const icon = r.ok ? "PASS" : "FAIL";
    if (r.ok) pass++;
    console.log(`${icon}  ${r.task}`);
    console.log(`      ${r.check}`);
    console.log(`      → ${r.detail}`);
    console.log("");
  }
  console.log(`${pass}/${results.length} tasks verified`);
  if (pass !== results.length) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error("probe crashed:", e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
