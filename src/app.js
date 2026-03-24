import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import pg from "pg";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

dotenv.config();

const { Pool } = pg;
const app = express();
const port = Number(process.env.PORT || 5000);
const frontendUrl = process.env.FRONTEND_URL?.trim() || "*";
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("Missing required environment variable: DATABASE_URL");
}

const pool = new Pool({ connectionString: databaseUrl });
const uploadsDir = join(process.cwd(), "data", "uploads");

function ensureUploadsDir() {
  if (!existsSync(uploadsDir)) {
    mkdirSync(uploadsDir, { recursive: true });
  }
}

ensureUploadsDir();

app.use(cors({ origin: frontendUrl === "*" ? true : frontendUrl }));
app.use(express.json({ limit: "20mb" }));

function toArray(value) {
  return Array.isArray(value) ? value : [];
}

function normalizeSlug(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function normalizeCouponCode(code) {
  return String(code ?? "").trim().toUpperCase();
}

function sanitizeCouponType(type) {
  return type === "fixed" ? "fixed" : "percentage";
}

function sanitizeStatus(status) {
  const allowed = ["Pending payment", "Processing", "Completed", "Cancelled"];
  return allowed.includes(status) ? status : "Pending payment";
}

function sanitizePaymentMethod(method) {
  const value = String(method ?? "").trim().toLowerCase();
  if (["easypaisa_jazzcash", "easypaisa", "jazzcash"].includes(value)) {
    return "easypaisa_jazzcash";
  }
  return "cod";
}

function sanitizePaymentStatus(status, fallback = "pending") {
  const value = String(status ?? fallback).trim().toLowerCase();
  const allowed = ["pending", "pending_verification", "paid", "cash_on_delivery"];
  return allowed.includes(value) ? value : fallback;
}

function sanitizeMoney(value, fallback = 0) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(0, Number(parsed.toFixed(2)));
}

function parseJsonArray(value) {
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseJsonObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value;
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function serializeProduct(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    shortDescription: row.short_description,
    fullDescription: row.full_description,
    price: Number(row.price ?? 0),
    stock: Number(row.stock ?? 0),
    originalPrice: row.original_price == null ? undefined : Number(row.original_price),
    category: row.category,
    concerns: parseJsonArray(row.concerns),
    image: row.image,
    rating: Number(row.rating ?? 0),
    reviews: Number(row.reviews ?? 0),
    source: row.source,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    images: parseJsonArray(row.images),
    hoverImage: row.hover_image,
    benefits: parseJsonArray(row.benefits),
    weight: row.weight,
    weightPrices: parseJsonArray(row.weight_prices),
    status: row.status,
  };
}

function serializeCoupon(row) {
  return {
    code: row.code,
    description: row.description,
    discountType: row.discount_type,
    value: Number(row.value ?? 0),
    minOrderAmount: row.min_order_amount == null ? null : Number(row.min_order_amount),
    maxOrderAmount: row.max_order_amount == null ? null : Number(row.max_order_amount),
    usageLimit: row.usage_limit == null ? null : Number(row.usage_limit),
    usedCount: Number(row.used_count ?? 0),
    isActive: Boolean(row.is_active),
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function serializeUser(row) {
  return {
    id: row.id,
    googleId: row.google_id,
    email: row.email,
    name: row.name,
    givenName: row.given_name,
    familyName: row.family_name,
    picture: row.picture,
    emailVerified: Boolean(row.email_verified),
    lastLoginAt: new Date(row.last_login_at).toISOString(),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function serializeOrder(row) {
  return {
    id: row.id,
    customerName: row.customer_name,
    customerEmail: row.customer_email,
    customerPhone: row.customer_phone,
    address: row.address,
    city: row.city,
    postalCode: row.postal_code,
    notes: row.notes,
    paymentMethod: row.payment_method,
    paymentStatus: row.payment_status,
    merchantWalletNumber: row.merchant_wallet_number,
    paymentProof: parseJsonObject(row.payment_proof),
    paymentVerifiedAt: row.payment_verified_at ? new Date(row.payment_verified_at).toISOString() : null,
    paymentVerifiedBy: row.payment_verified_by ?? null,
    status: row.status,
    totalAmount: Number(row.total_amount ?? 0),
    subtotalAmount: Number(row.subtotal_amount ?? 0),
    couponCode: row.coupon_code ?? null,
    discountAmount: Number(row.discount_amount ?? 0),
    feeAmount: Number(row.fee_amount ?? 0),
    shippingAmount: Number(row.shipping_amount ?? 0),
    taxAmount: Number(row.tax_amount ?? 0),
    currency: row.currency,
    origin: row.origin,
    createdAt: new Date(row.created_at).toISOString(),
    items: parseJsonArray(row.items),
  };
}

function saveBase64Image(dataUrl, prefix = "img") {
  if (!dataUrl || !dataUrl.startsWith("data:")) {
    return dataUrl;
  }
  const matches = dataUrl.match(/^data:([A-Za-z-+/]+);base64,(.+)$/);
  if (!matches) {
    throw new Error("Invalid image payload");
  }
  const type = matches[1];
  const buffer = Buffer.from(matches[2], "base64");
  const ext = type.split("/")[1] || "png";
  const filename = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  writeFileSync(join(uploadsDir, filename), buffer);
  return filename;
}

async function withTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function getNextOrderId(client) {
  const result = await client.query("SELECT MAX(CAST(id AS INTEGER)) AS max_id FROM orders WHERE id ~ '^[0-9]+$'");
  const maxId = Number(result.rows[0]?.max_id ?? 5939);
  return String(maxId + 1);
}

async function upsertProduct(payload) {
  const id = String(payload.id ?? "").trim() || `custom-${normalizeSlug(payload.name) || "product"}-${Date.now()}`;
  const now = new Date().toISOString();
  const result = await pool.query(
    `
      INSERT INTO products (
        id, name, description, short_description, full_description, price, stock, original_price,
        category, concerns, image, rating, reviews, source, created_at, updated_at, images,
        hover_image, benefits, weight, weight_prices, status
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,$17::jsonb,$18,$19::jsonb,$20,$21::jsonb,$22)
      ON CONFLICT (id)
      DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        short_description = EXCLUDED.short_description,
        full_description = EXCLUDED.full_description,
        price = EXCLUDED.price,
        stock = EXCLUDED.stock,
        original_price = EXCLUDED.original_price,
        category = EXCLUDED.category,
        concerns = EXCLUDED.concerns,
        image = EXCLUDED.image,
        rating = EXCLUDED.rating,
        reviews = EXCLUDED.reviews,
        source = EXCLUDED.source,
        updated_at = EXCLUDED.updated_at,
        images = EXCLUDED.images,
        hover_image = EXCLUDED.hover_image,
        benefits = EXCLUDED.benefits,
        weight = EXCLUDED.weight,
        weight_prices = EXCLUDED.weight_prices,
        status = EXCLUDED.status
      RETURNING *
    `,
    [
      id,
      String(payload.name ?? "").trim(),
      String(payload.description ?? payload.shortDescription ?? "").trim(),
      String(payload.shortDescription ?? payload.description ?? "").trim(),
      String(payload.fullDescription ?? "No description provided.").trim(),
      Number(payload.price ?? 0),
      Math.max(0, Math.trunc(Number(payload.stock ?? 0))),
      payload.originalPrice == null || payload.originalPrice === "" ? null : Number(payload.originalPrice),
      String(payload.category ?? "").trim(),
      JSON.stringify(toArray(payload.concerns).map((value) => String(value).trim()).filter(Boolean)),
      String(payload.image ?? "").trim(),
      Number(payload.rating ?? 0),
      Number(payload.reviews ?? 0),
      String(payload.source ?? "dashboard"),
      String(payload.createdAt ?? now),
      now,
      JSON.stringify(toArray(payload.images).map((value) => String(value).trim()).filter(Boolean)),
      String(payload.hoverImage ?? "").trim(),
      JSON.stringify(toArray(payload.benefits).map((value) => String(value).trim()).filter(Boolean)),
      String(payload.weight ?? ""),
      JSON.stringify(
        toArray(payload.weightPrices)
          .map((item) => ({
            weight: String(item?.weight ?? "").trim(),
            price: Number(item?.price ?? 0),
            unit: String(item?.unit ?? "").trim() || "gm",
          }))
          .filter((item) => item.weight),
      ),
      String(payload.status ?? "active"),
    ],
  );

  await pool.query("DELETE FROM deleted_products WHERE product_id = $1", [id]);
  return serializeProduct(result.rows[0]);
}

function calculateCouponDiscount(coupon, subtotal) {
  const rawDiscount =
    coupon.discount_type === "fixed"
      ? Number(coupon.value)
      : (Number(subtotal) * Number(coupon.value)) / 100;
  return Math.min(Math.max(rawDiscount, 0), Number(subtotal));
}

function isCouponExpired(coupon) {
  if (!coupon.expires_at) {
    return false;
  }
  const expiresAt = new Date(coupon.expires_at);
  return !Number.isNaN(expiresAt.getTime()) && Date.now() > expiresAt.getTime();
}

function validateCoupon(coupon, subtotal) {
  if (!coupon.is_active) {
    return { valid: false, message: "Coupon is inactive" };
  }
  if (isCouponExpired(coupon)) {
    return { valid: false, message: "Coupon has expired" };
  }
  if (coupon.usage_limit !== null && Number(coupon.used_count) >= Number(coupon.usage_limit)) {
    return { valid: false, message: "Coupon usage limit reached" };
  }
  if (coupon.min_order_amount !== null && Number(subtotal) < Number(coupon.min_order_amount)) {
    return { valid: false, message: `Minimum order is ${coupon.min_order_amount}` };
  }
  if (coupon.max_order_amount !== null && Number(subtotal) > Number(coupon.max_order_amount)) {
    return { valid: false, message: `Maximum order is ${coupon.max_order_amount}` };
  }
  return { valid: true, discountAmount: calculateCouponDiscount(coupon, subtotal) };
}

app.get("/api/health", async (_req, res, next) => {
  try {
    const result = await pool.query("SELECT NOW() AS now");
    res.json({ ok: true, service: "infusions-backend", database: "postgres", port, time: result.rows[0].now });
  } catch (error) {
    next(error);
  }
});

app.get("/api/users", async (_req, res, next) => {
  try {
    const result = await pool.query("SELECT * FROM users ORDER BY last_login_at DESC");
    res.json(result.rows.map(serializeUser));
  } catch (error) {
    next(error);
  }
});

app.post("/api/users", async (req, res, next) => {
  try {
    const email = String(req.body.email ?? "").trim().toLowerCase();
    const googleId = String(req.body.googleId ?? "").trim();
    if (!email || !googleId) {
      return res.status(400).json({ message: "email and googleId are required" });
    }

    const now = new Date().toISOString();
    const result = await pool.query(
      `
        INSERT INTO users (id, google_id, email, name, given_name, family_name, picture, email_verified, last_login_at, created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT (email)
        DO UPDATE SET
          google_id = EXCLUDED.google_id,
          name = EXCLUDED.name,
          given_name = EXCLUDED.given_name,
          family_name = EXCLUDED.family_name,
          picture = EXCLUDED.picture,
          email_verified = EXCLUDED.email_verified,
          last_login_at = EXCLUDED.last_login_at
        RETURNING *
      `,
      [
        String(req.body.id ?? `usr_${Date.now()}`),
        googleId,
        email,
        String(req.body.name ?? ""),
        String(req.body.givenName ?? ""),
        String(req.body.familyName ?? ""),
        String(req.body.picture ?? ""),
        Boolean(req.body.emailVerified),
        now,
        String(req.body.createdAt ?? now),
      ],
    );

    res.status(201).json(serializeUser(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

app.get("/api/coupons", async (_req, res, next) => {
  try {
    const result = await pool.query("SELECT * FROM coupons ORDER BY code ASC");
    res.json(result.rows.map(serializeCoupon));
  } catch (error) {
    next(error);
  }
});

app.get("/api/coupons/:code", async (req, res, next) => {
  try {
    const result = await pool.query("SELECT * FROM coupons WHERE code = $1", [normalizeCouponCode(req.params.code)]);
    if (result.rowCount === 0) {
      return res.status(404).json({ message: "Coupon not found" });
    }
    res.json(serializeCoupon(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

app.post("/api/coupons", async (req, res, next) => {
  try {
    const code = normalizeCouponCode(req.body.code);
    const value = Number(req.body.value ?? 0);
    if (!code || code.length < 3) {
      return res.status(400).json({ message: "Coupon code must be at least 3 characters" });
    }
    if (!Number.isFinite(value) || value <= 0) {
      return res.status(400).json({ message: "Coupon value must be greater than 0" });
    }

    const now = new Date().toISOString();
    const result = await pool.query(
      `
        INSERT INTO coupons (
          code, description, discount_type, value, min_order_amount, max_order_amount,
          usage_limit, used_count, is_active, expires_at, created_at, updated_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        ON CONFLICT (code)
        DO UPDATE SET
          description = EXCLUDED.description,
          discount_type = EXCLUDED.discount_type,
          value = EXCLUDED.value,
          min_order_amount = EXCLUDED.min_order_amount,
          max_order_amount = EXCLUDED.max_order_amount,
          usage_limit = EXCLUDED.usage_limit,
          used_count = EXCLUDED.used_count,
          is_active = EXCLUDED.is_active,
          expires_at = EXCLUDED.expires_at,
          updated_at = EXCLUDED.updated_at
        RETURNING *
      `,
      [
        code,
        String(req.body.description ?? ""),
        sanitizeCouponType(req.body.discountType),
        value,
        req.body.minOrderAmount == null || req.body.minOrderAmount === "" ? null : Number(req.body.minOrderAmount),
        req.body.maxOrderAmount == null || req.body.maxOrderAmount === "" ? null : Number(req.body.maxOrderAmount),
        req.body.usageLimit == null || req.body.usageLimit === "" ? null : Number(req.body.usageLimit),
        Number(req.body.usedCount ?? 0),
        req.body.isActive !== false,
        req.body.expiresAt ? String(req.body.expiresAt) : null,
        now,
        now,
      ],
    );

    res.status(201).json(serializeCoupon(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

app.post("/api/coupons/validate", async (req, res, next) => {
  try {
    const code = normalizeCouponCode(req.body.code);
    const subtotal = Number(req.body.subtotal ?? 0);
    if (!code) {
      return res.status(400).json({ valid: false, message: "Coupon code is required" });
    }

    const result = await pool.query("SELECT * FROM coupons WHERE code = $1", [code]);
    if (result.rowCount === 0) {
      return res.status(404).json({ valid: false, message: "Invalid coupon code" });
    }

    const coupon = result.rows[0];
    const validation = validateCoupon(coupon, subtotal);
    if (!validation.valid) {
      return res.status(400).json({ valid: false, message: validation.message });
    }

    res.json({
      valid: true,
      coupon: serializeCoupon(coupon),
      discountAmount: validation.discountAmount,
      finalTotal: Math.max(subtotal - validation.discountAmount, 0),
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/products", async (_req, res, next) => {
  try {
    const result = await pool.query("SELECT * FROM products ORDER BY updated_at DESC, created_at DESC");
    res.json(result.rows.map(serializeProduct));
  } catch (error) {
    next(error);
  }
});

app.get("/api/products/deleted", async (_req, res, next) => {
  try {
    const result = await pool.query("SELECT product_id FROM deleted_products ORDER BY deleted_at DESC");
    res.json(result.rows.map((row) => row.product_id));
  } catch (error) {
    next(error);
  }
});

app.get("/api/products/stock", async (_req, res, next) => {
  try {
    const result = await pool.query("SELECT id, stock FROM products");
    res.json(Object.fromEntries(result.rows.map((row) => [row.id, Number(row.stock) <= 0])));
  } catch (error) {
    next(error);
  }
});

app.post("/api/products/stock", async (req, res, next) => {
  try {
    const productId = String(req.body.productId ?? "").trim();
    const isOutOfStock = Boolean(req.body.isOutOfStock);
    if (!productId) {
      return res.status(400).json({ message: "productId is required" });
    }

    const existing = await pool.query("SELECT stock FROM products WHERE id = $1", [productId]);
    if (existing.rowCount === 0) {
      return res.status(404).json({ message: "Product not found" });
    }

    const currentStock = Number(existing.rows[0].stock ?? 0);
    const nextStock = isOutOfStock ? 0 : Math.max(1, currentStock);
    await pool.query("UPDATE products SET stock = $2, updated_at = NOW() WHERE id = $1", [productId, nextStock]);
    res.json({ productId, isOutOfStock });
  } catch (error) {
    next(error);
  }
});

app.get("/api/products/:id", async (req, res, next) => {
  try {
    const result = await pool.query("SELECT * FROM products WHERE id = $1", [req.params.id]);
    if (result.rowCount === 0) {
      return res.status(404).json(null);
    }
    res.json(serializeProduct(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

app.post("/api/products", async (req, res, next) => {
  try {
    const product = await upsertProduct(req.body);
    res.status(201).json(product);
  } catch (error) {
    next(error);
  }
});

app.patch("/api/products/:id", async (req, res, next) => {
  try {
    const current = await pool.query("SELECT * FROM products WHERE id = $1", [req.params.id]);
    if (current.rowCount === 0) {
      return res.status(404).json({ message: "Product not found" });
    }

    const existing = serializeProduct(current.rows[0]);
    const product = await upsertProduct({
      id: req.params.id,
      name: req.body.name ?? existing.name,
      description: req.body.description ?? existing.description,
      shortDescription: req.body.shortDescription ?? existing.shortDescription,
      fullDescription: req.body.fullDescription ?? existing.fullDescription,
      price: req.body.price ?? existing.price,
      stock: req.body.stock ?? existing.stock,
      originalPrice: req.body.originalPrice ?? existing.originalPrice ?? null,
      category: req.body.category ?? existing.category,
      concerns: req.body.concerns ?? existing.concerns,
      image: req.body.image ?? existing.image,
      rating: req.body.rating ?? existing.rating,
      reviews: req.body.reviews ?? existing.reviews,
      source: req.body.source ?? existing.source,
      createdAt: existing.createdAt,
      images: req.body.images ?? existing.images,
      hoverImage: req.body.hoverImage ?? existing.hoverImage,
      benefits: req.body.benefits ?? existing.benefits,
      weight: req.body.weight ?? existing.weight,
      weightPrices: req.body.weightPrices ?? existing.weightPrices,
      status: req.body.status ?? existing.status,
    });

    res.json(product);
  } catch (error) {
    next(error);
  }
});

app.delete("/api/products/:id", async (req, res, next) => {
  try {
    const payload = await withTransaction(async (client) => {
      const existing = await client.query("SELECT id, name FROM products WHERE id = $1", [req.params.id]);
      const removedName = existing.rows[0]?.name ?? req.params.id;
      await client.query("DELETE FROM products WHERE id = $1", [req.params.id]);
      await client.query(
        `
          INSERT INTO deleted_products (product_id, name, deleted_at)
          VALUES ($1,$2,NOW())
          ON CONFLICT (product_id)
          DO UPDATE SET name = EXCLUDED.name, deleted_at = EXCLUDED.deleted_at
        `,
        [req.params.id, removedName],
      );
      return { id: req.params.id, name: removedName, deleted: true };
    });

    res.json(payload);
  } catch (error) {
    next(error);
  }
});

app.post("/api/images/upload", (req, res, next) => {
  try {
    const image = String(req.body.image ?? "");
    if (!image.startsWith("data:")) {
      return res.status(400).json({ message: "image (base64 data URL) is required" });
    }
    const filename = saveBase64Image(image, String(req.body.prefix ?? "img").slice(0, 20));
    res.json({ filename, url: `/api/images/${filename}` });
  } catch (error) {
    next(error);
  }
});

app.get("/api/images/:filename", (req, res) => {
  const filePath = join(uploadsDir, req.params.filename);
  if (!existsSync(filePath)) {
    return res.status(404).json({ message: "Image not found" });
  }

  const ext = req.params.filename.split(".").pop()?.toLowerCase();
  const contentType =
    ext === "webp"
      ? "image/webp"
      : ext === "png"
        ? "image/png"
        : ext === "jpg" || ext === "jpeg"
          ? "image/jpeg"
          : "application/octet-stream";

  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  res.send(readFileSync(filePath));
});

app.get("/api/orders", async (_req, res, next) => {
  try {
    const result = await pool.query("SELECT * FROM orders ORDER BY created_at DESC");
    res.json(result.rows.map(serializeOrder));
  } catch (error) {
    next(error);
  }
});

app.get("/api/orders/:id", async (req, res, next) => {
  try {
    const result = await pool.query("SELECT * FROM orders WHERE id = $1", [req.params.id]);
    if (result.rowCount === 0) {
      return res.status(404).json({ message: "Order not found" });
    }
    res.json(serializeOrder(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

app.post("/api/orders", async (req, res, next) => {
  try {
    if (!req.body.customerName || !req.body.totalAmount) {
      return res.status(400).json({ message: "customerName and totalAmount are required" });
    }

    const created = await withTransaction(async (client) => {
      const items = toArray(req.body.items).map((item) => ({
        productId: String(item?.productId ?? ""),
        name: String(item?.name ?? ""),
        image: String(item?.image ?? ""),
        quantity: Number(item?.quantity ?? 1),
        unitPrice: Number(item?.unitPrice ?? 0),
        lineTotal: Number(item?.lineTotal ?? 0),
      }));

      for (const item of items) {
        if (!item.productId) {
          continue;
        }
        const productResult = await client.query("SELECT stock, name FROM products WHERE id = $1 FOR UPDATE", [item.productId]);
        if (productResult.rowCount === 0) {
          continue;
        }
        const requestedQty = Math.max(1, Math.trunc(Number(item.quantity ?? 1)));
        const currentStock = Math.max(0, Number(productResult.rows[0].stock ?? 0));
        if (requestedQty > currentStock) {
          throw new Error(`Only ${currentStock} item(s) left for ${productResult.rows[0].name || item.productId}`);
        }
        await client.query("UPDATE products SET stock = $2, updated_at = NOW() WHERE id = $1", [item.productId, currentStock - requestedQty]);
      }

      const paymentMethod = sanitizePaymentMethod(req.body.paymentMethod);
      const walletPayment = paymentMethod === "easypaisa_jazzcash";
      const proofInput = req.body.paymentProof && typeof req.body.paymentProof === "object" ? req.body.paymentProof : {};
      const transactionId = String(req.body.transactionId ?? proofInput.transactionId ?? "").trim();
      const payerPhone = String(req.body.payerPhone ?? proofInput.payerPhone ?? req.body.customerPhone ?? "").trim();
      const screenshotDataUrl = String(req.body.screenshotDataUrl ?? proofInput.screenshotDataUrl ?? "").trim();
      const paidAmount = sanitizeMoney(req.body.paidAmount ?? proofInput.paidAmount ?? req.body.totalAmount, Number(req.body.totalAmount));
      const paidAt = String(req.body.paidAt ?? proofInput.paidAt ?? new Date().toISOString());

      if (walletPayment && (!transactionId || !payerPhone || !screenshotDataUrl)) {
        throw new Error("transactionId, payerPhone and payment screenshot are required for Easypaisa/JazzCash payments");
      }

      const orderId = await getNextOrderId(client);
      const createdAt = new Date().toISOString();
      const result = await client.query(
        `
          INSERT INTO orders (
            id, customer_name, customer_email, customer_phone, address, city, postal_code, notes,
            payment_method, payment_status, merchant_wallet_number, payment_proof, payment_verified_at,
            payment_verified_by, status, total_amount, subtotal_amount, coupon_code, discount_amount,
            fee_amount, shipping_amount, tax_amount, currency, origin, created_at, items
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26::jsonb)
          RETURNING *
        `,
        [
          orderId,
          String(req.body.customerName),
          String(req.body.customerEmail ?? ""),
          String(req.body.customerPhone ?? ""),
          String(req.body.address ?? ""),
          String(req.body.city ?? ""),
          String(req.body.postalCode ?? ""),
          String(req.body.notes ?? ""),
          paymentMethod,
          walletPayment ? "pending_verification" : "cash_on_delivery",
          "03168056420",
          JSON.stringify(walletPayment ? { transactionId, payerPhone, paidAmount, paidAt, screenshotDataUrl } : null),
          null,
          null,
          sanitizeStatus(req.body.status),
          Number(req.body.totalAmount),
          Number(req.body.subtotalAmount ?? req.body.totalAmount),
          req.body.couponCode ? normalizeCouponCode(req.body.couponCode) : null,
          Number(req.body.discountAmount ?? 0),
          sanitizeMoney(req.body.feeAmount ?? 0),
          sanitizeMoney(req.body.shippingAmount ?? 0),
          sanitizeMoney(req.body.taxAmount ?? 0),
          String(req.body.currency ?? "PKR"),
          String(req.body.origin ?? "Infusion Store"),
          createdAt,
          JSON.stringify(items),
        ],
      );

      return serializeOrder(result.rows[0]);
    });

    res.status(201).json(created);
  } catch (error) {
    next(error);
  }
});

app.patch("/api/orders/:id/status", async (req, res, next) => {
  try {
    const result = await pool.query("UPDATE orders SET status = $2 WHERE id = $1 RETURNING *", [req.params.id, sanitizeStatus(req.body.status)]);
    if (result.rowCount === 0) {
      return res.status(404).json({ message: "Order not found" });
    }
    res.json(serializeOrder(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

app.patch("/api/orders/:id", async (req, res, next) => {
  try {
    const existing = await pool.query("SELECT * FROM orders WHERE id = $1", [req.params.id]);
    if (existing.rowCount === 0) {
      return res.status(404).json({ message: "Order not found" });
    }

    const current = serializeOrder(existing.rows[0]);
    const nextProof =
      req.body.paymentProof && typeof req.body.paymentProof === "object"
        ? {
            transactionId: String(req.body.paymentProof.transactionId ?? current.paymentProof?.transactionId ?? "").trim(),
            payerPhone: String(req.body.paymentProof.payerPhone ?? current.paymentProof?.payerPhone ?? "").trim(),
            paidAmount: sanitizeMoney(req.body.paymentProof.paidAmount ?? current.paymentProof?.paidAmount ?? current.totalAmount),
            paidAt: String(req.body.paymentProof.paidAt ?? current.paymentProof?.paidAt ?? ""),
            screenshotDataUrl: String(req.body.paymentProof.screenshotDataUrl ?? current.paymentProof?.screenshotDataUrl ?? "").trim(),
          }
        : current.paymentProof;

    const result = await pool.query(
      `
        UPDATE orders
        SET
          status = $2,
          payment_method = $3,
          payment_status = $4,
          payment_proof = $5::jsonb,
          payment_verified_at = $6,
          payment_verified_by = $7,
          fee_amount = $8,
          shipping_amount = $9,
          tax_amount = $10,
          total_amount = $11,
          subtotal_amount = $12,
          items = $13::jsonb
        WHERE id = $1
        RETURNING *
      `,
      [
        req.params.id,
        req.body.status ? sanitizeStatus(req.body.status) : current.status,
        req.body.paymentMethod ? sanitizePaymentMethod(req.body.paymentMethod) : current.paymentMethod,
        req.body.paymentStatus ? sanitizePaymentStatus(req.body.paymentStatus, sanitizePaymentStatus(current.paymentStatus, "pending")) : sanitizePaymentStatus(current.paymentStatus, "pending"),
        JSON.stringify(nextProof),
        req.body.paymentVerifiedAt ? String(req.body.paymentVerifiedAt) : current.paymentVerifiedAt,
        req.body.paymentVerifiedBy ? String(req.body.paymentVerifiedBy) : current.paymentVerifiedBy,
        sanitizeMoney(req.body.feeAmount ?? current.feeAmount ?? 0),
        sanitizeMoney(req.body.shippingAmount ?? current.shippingAmount ?? 0),
        sanitizeMoney(req.body.taxAmount ?? current.taxAmount ?? 0),
        sanitizeMoney(req.body.totalAmount ?? current.totalAmount, current.totalAmount),
        sanitizeMoney(req.body.subtotalAmount ?? current.subtotalAmount, current.subtotalAmount),
        JSON.stringify(toArray(req.body.items).length ? req.body.items : current.items),
      ],
    );

    res.json(serializeOrder(result.rows[0]));
  } catch (error) {
    next(error);
  }
});

app.use((error, _req, res, _next) => {
  const message = error instanceof Error ? error.message : "Unexpected server error";
  res.status(400).json({ message });
});

export { port };
export default app;
