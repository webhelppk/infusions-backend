import dotenv from "dotenv";
import pg from "pg";
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

dotenv.config();

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("Missing required environment variable: DATABASE_URL");
}

const { Pool } = pg;
const pool = new Pool({ connectionString: databaseUrl });
const legacyRootCandidates = [
  join(process.cwd(), "..", "infusion-dash-legacy-backup"),
  join(process.cwd(), "..", "infusion-dash"),
];
const legacyRoot = legacyRootCandidates.find((path) => existsSync(path));

if (!legacyRoot) {
  throw new Error("Could not find a legacy backup folder to seed from.");
}

const legacyBase = join(legacyRoot, "local-sync-server", "data");
const uploadDir = join(process.cwd(), "data", "uploads");

function readJson(path, fallback) {
  if (!existsSync(path)) {
    return fallback;
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
}

mkdirSync(uploadDir, { recursive: true });
const legacyImages = join(legacyBase, "images");
if (existsSync(legacyImages)) {
  cpSync(legacyImages, uploadDir, { recursive: true, force: true });
}

const users = readJson(join(legacyBase, "users.json"), []);
const coupons = readJson(join(legacyBase, "coupons.json"), []);
const products = readJson(join(legacyBase, "products.json"), []);
const deletedProducts = readJson(join(legacyBase, "deleted-products.json"), []);
const orders = readJson(join(legacyBase, "orders.json"), []);

try {
  for (const user of users) {
    await pool.query(
      `
        INSERT INTO users (id, google_id, email, name, given_name, family_name, picture, email_verified, last_login_at, created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT (email) DO UPDATE SET
          google_id = EXCLUDED.google_id,
          name = EXCLUDED.name,
          given_name = EXCLUDED.given_name,
          family_name = EXCLUDED.family_name,
          picture = EXCLUDED.picture,
          email_verified = EXCLUDED.email_verified,
          last_login_at = EXCLUDED.last_login_at
      `,
      [
        String(user.id),
        String(user.googleId ?? ""),
        String(user.email ?? ""),
        String(user.name ?? ""),
        String(user.givenName ?? ""),
        String(user.familyName ?? ""),
        String(user.picture ?? ""),
        Boolean(user.emailVerified),
        String(user.lastLoginAt ?? new Date().toISOString()),
        String(user.createdAt ?? new Date().toISOString()),
      ],
    );
  }

  for (const coupon of coupons) {
    await pool.query(
      `
        INSERT INTO coupons (
          code, description, discount_type, value, min_order_amount, max_order_amount,
          usage_limit, used_count, is_active, expires_at, created_at, updated_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        ON CONFLICT (code) DO UPDATE SET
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
      `,
      [
        String(coupon.code),
        String(coupon.description ?? ""),
        String(coupon.discountType ?? "percentage"),
        Number(coupon.value ?? 0),
        coupon.minOrderAmount == null ? null : Number(coupon.minOrderAmount),
        coupon.maxOrderAmount == null ? null : Number(coupon.maxOrderAmount),
        coupon.usageLimit == null ? null : Number(coupon.usageLimit),
        Number(coupon.usedCount ?? 0),
        coupon.isActive !== false,
        coupon.expiresAt ? String(coupon.expiresAt) : null,
        String(coupon.createdAt ?? new Date().toISOString()),
        String(coupon.updatedAt ?? new Date().toISOString()),
      ],
    );
  }

  for (const product of products) {
    await pool.query(
      `
        INSERT INTO products (
          id, name, description, short_description, full_description, price, stock, original_price,
          category, concerns, image, rating, reviews, source, created_at, updated_at,
          images, hover_image, benefits, weight, weight_prices, status
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,$17::jsonb,$18,$19::jsonb,$20,$21::jsonb,$22)
        ON CONFLICT (id) DO UPDATE SET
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
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at,
          images = EXCLUDED.images,
          hover_image = EXCLUDED.hover_image,
          benefits = EXCLUDED.benefits,
          weight = EXCLUDED.weight,
          weight_prices = EXCLUDED.weight_prices,
          status = EXCLUDED.status
      `,
      [
        String(product.id),
        String(product.name ?? ""),
        String(product.description ?? product.shortDescription ?? ""),
        String(product.shortDescription ?? product.description ?? ""),
        String(product.fullDescription ?? product.description ?? ""),
        Number(product.price ?? 0),
        Math.max(0, Math.trunc(Number(product.stock ?? 0))),
        product.originalPrice == null || product.originalPrice === "" ? null : Number(product.originalPrice),
        String(product.category ?? ""),
        JSON.stringify(Array.isArray(product.concerns) ? product.concerns : []),
        String(product.image ?? ""),
        Number(product.rating ?? 0),
        Number(product.reviews ?? 0),
        String(product.source ?? "dashboard"),
        String(product.createdAt ?? new Date().toISOString()),
        String(product.updatedAt ?? product.createdAt ?? new Date().toISOString()),
        JSON.stringify(Array.isArray(product.images) ? product.images : []),
        String(product.hoverImage ?? ""),
        JSON.stringify(Array.isArray(product.benefits) ? product.benefits : []),
        String(product.weight ?? ""),
        JSON.stringify(Array.isArray(product.weightPrices) ? product.weightPrices : []),
        String(product.status ?? "active"),
      ],
    );
  }

  for (const productId of deletedProducts) {
    await pool.query(
      `
        INSERT INTO deleted_products (product_id, name, deleted_at)
        VALUES ($1,$2,NOW())
        ON CONFLICT (product_id) DO NOTHING
      `,
      [String(productId), String(productId)],
    );
  }

  for (const order of orders) {
    await pool.query(
      `
        INSERT INTO orders (
          id, customer_name, customer_email, customer_phone, address, city, postal_code, notes,
          payment_method, payment_status, merchant_wallet_number, payment_proof, payment_verified_at,
          payment_verified_by, status, total_amount, subtotal_amount, coupon_code, discount_amount,
          fee_amount, shipping_amount, tax_amount, currency, origin, created_at, items
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          customer_name = EXCLUDED.customer_name,
          customer_email = EXCLUDED.customer_email,
          customer_phone = EXCLUDED.customer_phone,
          address = EXCLUDED.address,
          city = EXCLUDED.city,
          postal_code = EXCLUDED.postal_code,
          notes = EXCLUDED.notes,
          payment_method = EXCLUDED.payment_method,
          payment_status = EXCLUDED.payment_status,
          merchant_wallet_number = EXCLUDED.merchant_wallet_number,
          payment_proof = EXCLUDED.payment_proof,
          payment_verified_at = EXCLUDED.payment_verified_at,
          payment_verified_by = EXCLUDED.payment_verified_by,
          status = EXCLUDED.status,
          total_amount = EXCLUDED.total_amount,
          subtotal_amount = EXCLUDED.subtotal_amount,
          coupon_code = EXCLUDED.coupon_code,
          discount_amount = EXCLUDED.discount_amount,
          fee_amount = EXCLUDED.fee_amount,
          shipping_amount = EXCLUDED.shipping_amount,
          tax_amount = EXCLUDED.tax_amount,
          currency = EXCLUDED.currency,
          origin = EXCLUDED.origin,
          created_at = EXCLUDED.created_at,
          items = EXCLUDED.items
      `,
      [
        String(order.id),
        String(order.customerName ?? ""),
        String(order.customerEmail ?? ""),
        String(order.customerPhone ?? ""),
        String(order.address ?? ""),
        String(order.city ?? ""),
        String(order.postalCode ?? ""),
        String(order.notes ?? ""),
        String(order.paymentMethod ?? "cod"),
        String(order.paymentStatus ?? "pending"),
        String(order.merchantWalletNumber ?? ""),
        JSON.stringify(order.paymentProof ?? null),
        order.paymentVerifiedAt ? String(order.paymentVerifiedAt) : null,
        order.paymentVerifiedBy ? String(order.paymentVerifiedBy) : null,
        String(order.status ?? "Pending payment"),
        Number(order.totalAmount ?? 0),
        Number(order.subtotalAmount ?? order.totalAmount ?? 0),
        order.couponCode ? String(order.couponCode) : null,
        Number(order.discountAmount ?? 0),
        Number(order.feeAmount ?? 0),
        Number(order.shippingAmount ?? 0),
        Number(order.taxAmount ?? 0),
        String(order.currency ?? "PKR"),
        String(order.origin ?? "Infusion Store"),
        String(order.createdAt ?? new Date().toISOString()),
        JSON.stringify(Array.isArray(order.items) ? order.items : []),
      ],
    );
  }

  console.log("Legacy data seeded into PostgreSQL.");
} finally {
  await pool.end();
}
