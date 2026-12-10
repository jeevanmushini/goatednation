import postgres from 'postgres';
import crypto from 'crypto';
import { UserRole } from '../../types/auth';
import { Product } from '../../types/product';
import { Ticket, TicketMessage, TicketMetrics } from '../../types/ticket';

// Authoritative Aiven Managed PostgreSQL SQL Client
type SqlClient = ReturnType<typeof postgres>;
const globalForPg = globalThis as unknown as {
  __GLOBAL_PG_SQL__?: SqlClient;
};
let schemaInitialized = false;
let initPromise: Promise<boolean> | null = null;

/**
 * Returns a configured SQL client for Aiven/Neon PostgreSQL.
 * Stored on globalThis so Next.js route bundles & HMR share a single pool.
 */
export function getDb(): SqlClient | null {
  let dbUrl =
    process.env.AIVEN_DATABASE_URL ||
    process.env.DATABASE_URL;

  if (!dbUrl) {
    return null;
  }

  // Strip wrapping quotes if string was copied with quotes into Vercel dashboard
  dbUrl = dbUrl.trim().replace(/^["']|["']$/g, '');

  if (!globalForPg.__GLOBAL_PG_SQL__) {
    const caCert = process.env.DATABASE_CA_CERT?.replace(/\\n/g, '\n');
    const isLocalDb = dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1');
    const sslConfig = caCert
      ? { ca: caCert, rejectUnauthorized: true }
      : isLocalDb
      ? false
      : ('require' as const);

    globalForPg.__GLOBAL_PG_SQL__ = postgres(dbUrl, {
      ssl: sslConfig,
      max: 5,
      idle_timeout: 15,
      connect_timeout: 5,
      prepare: false,
    });
  }
  return globalForPg.__GLOBAL_PG_SQL__;
}

/**
 * Ensures required database tables exist in Neon Postgres.
 * Creates app_cms_state, app_users, app_shipping_orders, app_orders, and app_settings if they do not exist.
 */
export async function initDatabaseSchema(): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;
  if (schemaInitialized) return true;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      // 1. CMS State Table
      await sql`
      CREATE TABLE IF NOT EXISTS app_cms_state (
        key TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;

      // 2. Users Table
      await sql`
      CREATE TABLE IF NOT EXISTS app_users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        role TEXT NOT NULL DEFAULT 'CUSTOMER',
        avatar TEXT,
        provider TEXT NOT NULL DEFAULT 'credentials',
        salt TEXT,
        password_hash TEXT,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;

      // 3. Shipping Orders Table
      await sql`
      CREATE TABLE IF NOT EXISTS app_shipping_orders (
        order_id TEXT PRIMARY KEY,
        tracking_data JSONB NOT NULL,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;

      // 4. Production Orders Table (PROD-04)
      await sql`
      CREATE TABLE IF NOT EXISTS app_orders (
        id TEXT PRIMARY KEY,
        user_email TEXT,
        razorpay_order_id TEXT,
        razorpay_payment_id TEXT,
        shiprocket_order_id TEXT,
        awb_code TEXT,
        status TEXT DEFAULT 'PENDING',
        items JSONB NOT NULL,
        shipping_address JSONB,
        total_amount NUMERIC(10, 2),
        discount_amount NUMERIC(10, 2) DEFAULT 0,
        coupon_code TEXT,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;

      // 5. System & Integration Settings Table (BUG-07)
      await sql`
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;

      // 6. Product Reviews Table
      await sql`
      CREATE TABLE IF NOT EXISTS app_reviews (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        author_email TEXT,
        rating INTEGER NOT NULL,
        title TEXT NOT NULL,
        comment TEXT NOT NULL,
        fit_feedback TEXT DEFAULT 'TRUE_TO_SIZE',
        verified_purchase BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;

      // 7. Dedicated Products Table
      await sql`
      CREATE TABLE IF NOT EXISTS app_products (
        id TEXT PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        title TEXT NOT NULL,
        anime TEXT NOT NULL,
        category TEXT NOT NULL,
        price NUMERIC NOT NULL,
        original_price NUMERIC NOT NULL,
        discount_percent INTEGER DEFAULT 0,
        rating NUMERIC DEFAULT 4.9,
        review_count INTEGER DEFAULT 0,
        badge TEXT,
        is_new_drop BOOLEAN DEFAULT FALSE,
        images JSONB NOT NULL DEFAULT '[]'::jsonb,
        description TEXT,
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        sizes JSONB NOT NULL DEFAULT '["S","M","L","XL","XXL"]'::jsonb,
        colors JSONB NOT NULL DEFAULT '[]'::jsonb,
        in_stock BOOLEAN DEFAULT TRUE,
        stock_count INTEGER DEFAULT 10,
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;

      await sql`CREATE INDEX IF NOT EXISTS idx_products_category ON app_products(category);`;
      await sql`CREATE INDEX IF NOT EXISTS idx_products_slug ON app_products(slug);`;
      await sql`CREATE INDEX IF NOT EXISTS idx_products_is_new_drop ON app_products(is_new_drop);`;

      // 8. Password Reset OTP Table
      await sql`
      CREATE TABLE IF NOT EXISTS app_password_resets (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        otp_hash TEXT NOT NULL,
        attempts INTEGER DEFAULT 0,
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
        used BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;

      await sql`CREATE INDEX IF NOT EXISTS idx_pwd_resets_email ON app_password_resets(email);`;

      // 9. Customer Support Tickets Table
      await sql`
      CREATE TABLE IF NOT EXISTS app_tickets (
        id TEXT PRIMARY KEY,
        ticket_number TEXT UNIQUE NOT NULL,
        customer_name TEXT NOT NULL,
        customer_email TEXT NOT NULL,
        customer_phone TEXT,
        order_id TEXT,
        category TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'MEDIUM',
        status TEXT NOT NULL DEFAULT 'OPEN',
        subject TEXT NOT NULL,
        initial_message TEXT NOT NULL,
        attachments JSONB DEFAULT '[]'::jsonb,
        telemetry JSONB DEFAULT '{}'::jsonb,
        exchange_details JSONB DEFAULT '{}'::jsonb,
        payment_details JSONB DEFAULT '{}'::jsonb,
        shiprocket_awb TEXT,
        resolution_notes TEXT,
        customer_rating INTEGER,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        resolved_at TIMESTAMP WITH TIME ZONE
      );
    `;

      await sql`CREATE INDEX IF NOT EXISTS idx_tickets_email ON app_tickets(customer_email);`;
      await sql`CREATE INDEX IF NOT EXISTS idx_tickets_status ON app_tickets(status);`;
      await sql`CREATE INDEX IF NOT EXISTS idx_tickets_priority ON app_tickets(priority);`;
      await sql`CREATE INDEX IF NOT EXISTS idx_tickets_order_id ON app_tickets(order_id);`;

      // 10. Threaded Ticket Messages Table
      await sql`
      CREATE TABLE IF NOT EXISTS app_ticket_messages (
        id TEXT PRIMARY KEY,
        ticket_id TEXT NOT NULL REFERENCES app_tickets(id) ON DELETE CASCADE,
        sender_type TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        sender_email TEXT,
        message TEXT NOT NULL,
        attachments JSONB DEFAULT '[]'::jsonb,
        is_internal BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;

      await sql`CREATE INDEX IF NOT EXISTS idx_ticket_messages_ticket_id ON app_ticket_messages(ticket_id);`;

      // 11. Delivery, Review, Shipping Metadata & Discount Columns on Orders & Users
      await sql`
      ALTER TABLE app_orders 
      ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMP WITH TIME ZONE,
      ADD COLUMN IF NOT EXISTS review_email_sent BOOLEAN DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(10, 2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS coupon_code TEXT,
      ADD COLUMN IF NOT EXISTS shipment_id TEXT,
      ADD COLUMN IF NOT EXISTS courier_name TEXT,
      ADD COLUMN IF NOT EXISTS label_url TEXT,
      ADD COLUMN IF NOT EXISTS manifest_url TEXT,
      ADD COLUMN IF NOT EXISTS pickup_status TEXT,
      ADD COLUMN IF NOT EXISTS shipping_charge NUMERIC(10, 2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS package_weight NUMERIC(6, 2) DEFAULT 0.5,
      ADD COLUMN IF NOT EXISTS tracking_synced_at TIMESTAMP WITH TIME ZONE,
      ADD COLUMN IF NOT EXISTS last_shipping_error TEXT,
      ADD COLUMN IF NOT EXISTS coupon_counted BOOLEAN DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS stock_restored BOOLEAN DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS coupon_restored BOOLEAN DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS refund_id TEXT,
      ADD COLUMN IF NOT EXISTS refund_amount NUMERIC(10, 2) DEFAULT 0,
      ADD COLUMN IF NOT EXISTS refund_status TEXT,
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;
    `;
      await sql`
      ALTER TABLE app_orders
      ALTER COLUMN total_amount TYPE NUMERIC(10, 2);
    `.catch(() => { });
      await sql`
      ALTER TABLE app_users
      ADD COLUMN IF NOT EXISTS notification_prefs JSONB DEFAULT '{"orderUpdates":true,"newDrops":true,"promotions":false}'::jsonb;
    `;

      // 12. Abandoned Checkouts Table
      await sql`
      CREATE TABLE IF NOT EXISTS app_abandoned_checkouts (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        customer_name TEXT,
        phone TEXT,
        items JSONB NOT NULL,
        total_amount NUMERIC NOT NULL,
        recovery_email_sent BOOLEAN DEFAULT FALSE,
        recovered BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;
      await sql`
      ALTER TABLE app_abandoned_checkouts
      ADD COLUMN IF NOT EXISTS recovery_email_sent BOOLEAN DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS recovered BOOLEAN DEFAULT FALSE;
    `.catch(() => { });

      // 13. Discount Coupons Table (CPN-02)
      await sql`
      CREATE TABLE IF NOT EXISTS app_coupons (
        id TEXT PRIMARY KEY,
        code TEXT UNIQUE NOT NULL,
        discount_type TEXT NOT NULL DEFAULT 'PERCENT',
        discount_value NUMERIC NOT NULL,
        min_order_amount NUMERIC DEFAULT 0,
        max_discount_amount NUMERIC,
        usage_limit INTEGER,
        used_count INTEGER DEFAULT 0,
        expires_at TIMESTAMP WITH TIME ZONE,
        is_active BOOLEAN DEFAULT TRUE,
        description TEXT,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;

      // Seed default coupons idempotently
      await sql`
      INSERT INTO app_coupons (id, code, discount_type, discount_value, min_order_amount, is_active, description)
      VALUES
        ('cpn_welcome10', 'WELCOME10', 'PERCENT', 10, 0, TRUE, '10% off your first Syndicate drop'),
        ('cpn_diwali10', 'DIWALI10', 'PERCENT', 10, 0, TRUE, '10% festive drop discount'),
        ('cpn_cult15', 'CULT15', 'PERCENT', 15, 1999, TRUE, '15% off orders above ₹1,999')
      ON CONFLICT (code) DO NOTHING;
    `;

      // 14. Newsletter Subscribers Table
      await sql`
      CREATE TABLE IF NOT EXISTS app_newsletter_subscribers (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;

      // 14b. Distributed Rate Limits Table
      await sql`
      CREATE TABLE IF NOT EXISTS app_rate_limits (
        key TEXT PRIMARY KEY,
        count INTEGER NOT NULL DEFAULT 1,
        reset_at TIMESTAMP WITH TIME ZONE NOT NULL
      );
    `;

      // 15. Secondary & Functional Indexes
      await sql`CREATE INDEX IF NOT EXISTS idx_abandoned_email ON app_abandoned_checkouts(email);`;
      await sql`CREATE INDEX IF NOT EXISTS idx_abandoned_email_lower ON app_abandoned_checkouts(LOWER(email));`;
      await sql`CREATE INDEX IF NOT EXISTS idx_abandoned_sent ON app_abandoned_checkouts(recovery_email_sent);`;
      await sql`CREATE INDEX IF NOT EXISTS idx_orders_razorpay_order_id ON app_orders(razorpay_order_id);`;
      await sql`CREATE INDEX IF NOT EXISTS idx_orders_awb_code ON app_orders(awb_code);`;
      await sql`CREATE INDEX IF NOT EXISTS idx_orders_shiprocket_order_id ON app_orders(shiprocket_order_id);`;
      await sql`CREATE INDEX IF NOT EXISTS idx_orders_user_email_lower ON app_orders(LOWER(user_email));`;
      await sql`CREATE INDEX IF NOT EXISTS idx_orders_status_created ON app_orders(status, created_at DESC);`;
      await sql`CREATE INDEX IF NOT EXISTS idx_orders_review_nudge ON app_orders(status, delivered_at, review_email_sent);`;
      await sql`CREATE INDEX IF NOT EXISTS idx_reviews_product_id ON app_reviews(product_id);`;
      await sql`CREATE INDEX IF NOT EXISTS idx_products_is_active ON app_products(is_active);`;
      await sql`CREATE INDEX IF NOT EXISTS idx_users_email_lower ON app_users(LOWER(email));`;
      await sql`CREATE INDEX IF NOT EXISTS idx_pwd_resets_email_lower ON app_password_resets(LOWER(email));`;
      await sql`CREATE INDEX IF NOT EXISTS idx_tickets_email_lower ON app_tickets(LOWER(customer_email));`;
      await sql`CREATE INDEX IF NOT EXISTS idx_tickets_status_priority_created ON app_tickets(status, priority, created_at DESC);`;

      schemaInitialized = true;
      return true;
    } catch (error) {
      console.error('[Neon Postgres] Schema initialization error:', error);
      return false;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

export function parseJsonField<T>(field: unknown, defaultValue: T): T {
  if (field === null || field === undefined) return defaultValue;
  if (typeof field === 'string') {
    try {
      const parsed = JSON.parse(field);
      return (typeof parsed === 'string' ? JSON.parse(parsed) : parsed) as T;
    } catch {
      return defaultValue;
    }
  }
  return field as T;
}

/**
 * Fetches published CMS state directly from Neon Postgres.
 */
export async function getCmsDataFromNeon<T = Record<string, unknown>>(): Promise<T | null> {
  const sql = getDb();
  if (!sql) return null;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      SELECT data FROM app_cms_state WHERE key = 'published_cms' LIMIT 1;
    `;
    if (rows && rows.length > 0 && rows[0].data) {
      return parseJsonField<T>(rows[0].data, {} as T);
    }
    return null;
  } catch (error) {
    console.error('[Neon Postgres] Error reading CMS state:', error);
    return null;
  }
}

/**
 * Persists published CMS state directly into Neon Postgres.
 */
export async function saveCmsDataToNeon(data: unknown): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const payloadObject = typeof data === 'string' ? JSON.parse(data) : data;
    await sql`
      INSERT INTO app_cms_state (key, data, updated_at)
      VALUES ('published_cms', ${sql.json(payloadObject as object)}, CURRENT_TIMESTAMP)
      ON CONFLICT (key)
      DO UPDATE SET data = EXCLUDED.data, updated_at = CURRENT_TIMESTAMP;
    `;
    return true;
  } catch (error) {
    console.error('[Neon Postgres] Error saving CMS state:', error);
    return false;
  }
}

/**
 * Fetches all user records from Neon Postgres.
 */
export async function getUsersFromNeon<T = unknown>(): Promise<T[]> {
  const sql = getDb();
  if (!sql) return [];

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      SELECT id, name, email, role, avatar, provider, salt, password_hash as "passwordHash", notification_prefs as "notificationPrefs", created_at as "createdAt"
      FROM app_users
      ORDER BY created_at ASC;
    `;
    return rows.map((r) => ({
      ...r,
      notificationPrefs: parseJsonField(r.notificationPrefs, undefined),
    })) as unknown as T[];
  } catch (error) {
    console.error('[Neon Postgres] Error reading users:', error);
    return [];
  }
}

/**
 * Fetches a single user by email from Neon Postgres.
 */
export async function getSingleUserByEmailFromNeon<T = unknown>(email: string): Promise<T | null> {
  const sql = getDb();
  if (!sql) return null;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      SELECT id, name, email, role, avatar, provider, salt, password_hash as "passwordHash", created_at as "createdAt"
      FROM app_users
      WHERE LOWER(email) = ${email.toLowerCase().trim()}
      LIMIT 1;
    `;
    if (rows && rows.length > 0) {
      return rows[0] as unknown as T;
    }
    return null;
  } catch (error) {
    console.error('[Neon Postgres] Error reading user by email:', error);
    return null;
  }
}

export async function getSingleUserByIdFromNeon<T = unknown>(id: string): Promise<T | null> {
  const sql = getDb();
  if (!sql || !id) return null;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      SELECT id, name, email, role, avatar, provider, salt, password_hash as "passwordHash", created_at as "createdAt"
      FROM app_users
      WHERE id = ${id}
      LIMIT 1;
    `;
    if (rows && rows.length > 0) {
      return rows[0] as unknown as T;
    }
    return null;
  } catch (error) {
    console.error('[Neon Postgres] Error reading user by id:', error);
    return null;
  }
}

/**
 * Inserts or updates a user in Neon Postgres.
 */
export async function upsertUserInNeon(user: {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatar?: string;
  provider?: string;
  salt?: string;
  passwordHash?: string;
  createdAt?: string;
}): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql`
      INSERT INTO app_users (id, name, email, role, avatar, provider, salt, password_hash, created_at)
      VALUES (
        ${user.id},
        ${user.name},
        ${user.email.toLowerCase().trim()},
        ${user.role || 'CUSTOMER'},
        ${user.avatar || ''},
        ${user.provider || 'credentials'},
        ${user.salt || null},
        ${user.passwordHash || null},
        ${user.createdAt ? new Date(user.createdAt).toISOString() : new Date().toISOString()}
      )
      ON CONFLICT (email)
      DO UPDATE SET
        name = EXCLUDED.name,
        role = EXCLUDED.role,
        avatar = EXCLUDED.avatar,
        provider = EXCLUDED.provider,
        salt = COALESCE(EXCLUDED.salt, app_users.salt),
        password_hash = COALESCE(EXCLUDED.password_hash, app_users.password_hash);
    `;
    return true;
  } catch (error) {
    console.error('[Neon Postgres] Error upserting user:', error);
    return false;
  }
}

const localOrders = new Map<string, AdminOrderRecord>();

/**
 * Saves or updates an order in Neon Postgres (PROD-04).
 */
export async function saveOrderToNeon(order: {
  id: string;
  userEmail?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  shiprocketOrderId?: string;
  shipmentId?: string;
  awbCode?: string;
  courierName?: string;
  labelUrl?: string;
  manifestUrl?: string;
  pickupStatus?: string;
  shippingCharge?: number;
  packageWeight?: number;
  trackingSyncedAt?: string;
  lastShippingError?: string | null;
  refundId?: string;
  refundAmount?: number;
  refundStatus?: string;
  status?: string;
  items: unknown;
  shippingAddress?: unknown;
  totalAmount?: number;
  discountAmount?: number;
  couponCode?: string;
}): Promise<boolean> {
  const existingLocal = localOrders.get(order.id);
  const incomingItems = Array.isArray(order.items) ? order.items : [];
  const incomingAddr =
    order.shippingAddress && typeof order.shippingAddress === 'object'
      ? (order.shippingAddress as Record<string, unknown>)
      : {};
  const normalizedEmail = order.userEmail ? order.userEmail.toLowerCase().trim() : undefined;

  const PROTECTED_POST_PAID = new Set([
    'CONFIRMED',
    'MANIFESTED',
    'IN_TRANSIT',
    'OUT_FOR_DELIVERY',
    'NDR',
    'DELIVERED',
    'RETURN_REQUESTED',
    'REFUNDED',
    'RTO',
    'CANCELLED',
  ]);
  const nextLocalStatus =
    existingLocal?.status &&
      PROTECTED_POST_PAID.has(existingLocal.status.toUpperCase()) &&
      (order.status === 'PENDING' || order.status === 'PAID')
      ? existingLocal.status
      : order.status || existingLocal?.status || 'PENDING';

  localOrders.set(order.id, {
    id: order.id,
    userEmail: normalizedEmail || existingLocal?.userEmail,
    razorpayOrderId: order.razorpayOrderId || existingLocal?.razorpayOrderId,
    razorpayPaymentId: order.razorpayPaymentId || existingLocal?.razorpayPaymentId,
    shiprocketOrderId: order.shiprocketOrderId || existingLocal?.shiprocketOrderId,
    shipmentId: order.shipmentId || existingLocal?.shipmentId,
    awbCode: order.awbCode || existingLocal?.awbCode,
    courierName: order.courierName || existingLocal?.courierName,
    labelUrl: order.labelUrl || existingLocal?.labelUrl,
    manifestUrl: order.manifestUrl || existingLocal?.manifestUrl,
    pickupStatus: order.pickupStatus || existingLocal?.pickupStatus,
    shippingCharge:
      order.shippingCharge !== undefined ? order.shippingCharge : existingLocal?.shippingCharge,
    packageWeight:
      order.packageWeight !== undefined ? order.packageWeight : existingLocal?.packageWeight,
    trackingSyncedAt: order.trackingSyncedAt || existingLocal?.trackingSyncedAt,
    lastShippingError:
      order.lastShippingError !== undefined
        ? order.lastShippingError ?? undefined
        : existingLocal?.lastShippingError,
    status: nextLocalStatus,
    items: incomingItems.length > 0 ? incomingItems : existingLocal?.items || [],
    shippingAddress:
      Object.keys(incomingAddr).length > 0 ? incomingAddr : existingLocal?.shippingAddress || {},
    totalAmount:
      order.totalAmount !== undefined ? order.totalAmount : existingLocal?.totalAmount || 0,
    discountAmount:
      order.discountAmount !== undefined ? order.discountAmount : existingLocal?.discountAmount || 0,
    couponCode: order.couponCode || existingLocal?.couponCode,
    createdAt: existingLocal?.createdAt || new Date().toISOString(),
  });

  const sql = getDb();
  if (!sql) return process.env.NODE_ENV !== 'production';

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const itemsJson = JSON.stringify(incomingItems);
    const addressJson = JSON.stringify(incomingAddr);
    const shouldClearShippingError = order.lastShippingError === '';
    const hasTotalAmount = order.totalAmount !== undefined;
    const hasDiscountAmount = order.discountAmount !== undefined;
    const hasShippingCharge = order.shippingCharge !== undefined;
    const hasPackageWeight = order.packageWeight !== undefined;
    await sql`
      INSERT INTO app_orders (
        id, user_email, razorpay_order_id, razorpay_payment_id,
        shiprocket_order_id, shipment_id, awb_code, courier_name,
        label_url, manifest_url, pickup_status, shipping_charge,
        package_weight, tracking_synced_at, last_shipping_error,
        refund_id, refund_amount, refund_status,
        status, items, shipping_address,
        total_amount, discount_amount, coupon_code, created_at, updated_at
      )
      VALUES (
        ${order.id},
        ${normalizedEmail || null},
        ${order.razorpayOrderId || null},
        ${order.razorpayPaymentId || null},
        ${order.shiprocketOrderId || null},
        ${order.shipmentId || null},
        ${order.awbCode || null},
        ${order.courierName || null},
        ${order.labelUrl || null},
        ${order.manifestUrl || null},
        ${order.pickupStatus || null},
        ${order.shippingCharge ?? 0},
        ${order.packageWeight ?? 0.5},
        ${order.trackingSyncedAt || null},
        ${order.lastShippingError || null},
        ${order.refundId || null},
        ${order.refundAmount ?? 0},
        ${order.refundStatus || null},
        ${order.status || 'PENDING'},
        ${itemsJson}::jsonb,
        ${addressJson}::jsonb,
        ${order.totalAmount ?? 0},
        ${order.discountAmount ?? 0},
        ${order.couponCode || null},
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP
      )
      ON CONFLICT (id)
      DO UPDATE SET
        user_email = COALESCE(NULLIF(EXCLUDED.user_email, ''), app_orders.user_email),
        razorpay_order_id = COALESCE(NULLIF(EXCLUDED.razorpay_order_id, ''), app_orders.razorpay_order_id),
        razorpay_payment_id = COALESCE(NULLIF(EXCLUDED.razorpay_payment_id, ''), app_orders.razorpay_payment_id),
        shiprocket_order_id = COALESCE(NULLIF(EXCLUDED.shiprocket_order_id, ''), app_orders.shiprocket_order_id),
        shipment_id = COALESCE(NULLIF(EXCLUDED.shipment_id, ''), app_orders.shipment_id),
        awb_code = COALESCE(NULLIF(EXCLUDED.awb_code, ''), app_orders.awb_code),
        courier_name = COALESCE(NULLIF(EXCLUDED.courier_name, ''), app_orders.courier_name),
        label_url = COALESCE(NULLIF(EXCLUDED.label_url, ''), app_orders.label_url),
        manifest_url = COALESCE(NULLIF(EXCLUDED.manifest_url, ''), app_orders.manifest_url),
        pickup_status = COALESCE(NULLIF(EXCLUDED.pickup_status, ''), app_orders.pickup_status),
        shipping_charge = CASE WHEN ${hasShippingCharge} THEN EXCLUDED.shipping_charge ELSE app_orders.shipping_charge END,
        package_weight = CASE WHEN ${hasPackageWeight} THEN EXCLUDED.package_weight ELSE app_orders.package_weight END,
        tracking_synced_at = COALESCE(EXCLUDED.tracking_synced_at, app_orders.tracking_synced_at),
        last_shipping_error = CASE
          WHEN ${shouldClearShippingError} THEN NULL
          WHEN EXCLUDED.last_shipping_error IS NOT NULL AND EXCLUDED.last_shipping_error <> '' THEN EXCLUDED.last_shipping_error
          ELSE app_orders.last_shipping_error
        END,
        refund_id = COALESCE(NULLIF(EXCLUDED.refund_id, ''), app_orders.refund_id),
        refund_amount = CASE WHEN EXCLUDED.refund_amount > 0 THEN EXCLUDED.refund_amount ELSE app_orders.refund_amount END,
        refund_status = COALESCE(NULLIF(EXCLUDED.refund_status, ''), app_orders.refund_status),
        items = CASE WHEN jsonb_array_length(EXCLUDED.items) > 0 THEN EXCLUDED.items ELSE app_orders.items END,
        shipping_address = CASE WHEN EXCLUDED.shipping_address <> '{}'::jsonb THEN EXCLUDED.shipping_address ELSE app_orders.shipping_address END,
        total_amount = CASE WHEN ${hasTotalAmount} THEN EXCLUDED.total_amount ELSE app_orders.total_amount END,
        discount_amount = CASE WHEN ${hasDiscountAmount} THEN EXCLUDED.discount_amount ELSE app_orders.discount_amount END,
        coupon_code = COALESCE(NULLIF(EXCLUDED.coupon_code, ''), app_orders.coupon_code),
        status = CASE
          WHEN EXCLUDED.status IN ('PENDING', 'PAID')
           AND UPPER(COALESCE(app_orders.status, 'PENDING')) IN ('CONFIRMED', 'MANIFESTED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'NDR', 'DELIVERED', 'RETURN_REQUESTED', 'REFUNDED', 'RTO', 'CANCELLED')
          THEN app_orders.status
          ELSE EXCLUDED.status
        END,
        updated_at = CURRENT_TIMESTAMP;
    `;
    return true;
  } catch (error) {
    console.error('[Neon Postgres] Error saving order:', error);
    return false;
  }
}

/**
 * Atomically transitions an order from PENDING -> PAID so concurrent verify/webhook calls
 * only trigger fulfillment/emails/stock decrement once.
 */
export async function claimOrderPaidTransition(
  orderId: string,
  razorpayPaymentId: string
): Promise<boolean> {
  const local = localOrders.get(orderId);
  const sql = getDb();
  if (!sql) {
    if (!local) return false;
    if (local.status !== 'PENDING') return false;
    local.status = 'PAID';
    local.razorpayPaymentId = razorpayPaymentId;
    return true;
  }

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      UPDATE app_orders
      SET status = 'PAID',
          razorpay_payment_id = COALESCE(NULLIF(${razorpayPaymentId}, ''), razorpay_payment_id),
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ${orderId} AND status = 'PENDING'
      RETURNING id;
    `;
    return Boolean(rows && rows.length > 0);
  } catch (error) {
    console.error(`[Neon Postgres] Error claiming PAID transition for ${orderId}:`, error);
    return false;
  }
}

/**
 * Atomically locks an order into CANCELLING state to prevent concurrent double refunds.
 */
export async function claimOrderCancelling(orderId: string): Promise<string | null> {
  const sql = getDb();
  if (!sql) {
    const local = localOrders.get(orderId);
    if (!local) return null;
    const prev = local.status || 'CONFIRMED';
    if (['CANCELLING', 'CANCELLED', 'REFUNDED', 'DELIVERED', 'RETURN_REQUESTED', 'RTO'].includes(prev.toUpperCase())) {
      return null;
    }
    local.status = 'CANCELLING';
    return prev;
  }

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      UPDATE app_orders
      SET status = 'CANCELLING',
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ${orderId}
        AND UPPER(COALESCE(status, 'CONFIRMED')) NOT IN ('CANCELLING', 'CANCELLED', 'REFUNDED', 'DELIVERED', 'RETURN_REQUESTED', 'RTO')
      RETURNING id;
    `;
    return rows && rows.length > 0 ? orderId : null;
  } catch (error) {
    console.error(`[Neon Postgres] Error claiming CANCELLING lock for ${orderId}:`, error);
    return null;
  }
}

export async function claimOrderReturnRequested(orderId: string): Promise<boolean> {
  const sql = getDb();
  if (!sql) {
    const local = localOrders.get(orderId);
    if (!local || (local.status || '').toUpperCase() !== 'DELIVERED') return false;
    local.status = 'RETURN_REQUESTED';
    return true;
  }

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      UPDATE app_orders
      SET status = 'RETURN_REQUESTED',
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ${orderId}
        AND UPPER(COALESCE(status, '')) = 'DELIVERED'
      RETURNING id;
    `;
    return Boolean(rows && rows.length > 0);
  } catch (error) {
    console.error(`[Neon Postgres] Error claiming RETURN_REQUESTED lock for ${orderId}:`, error);
    return false;
  }
}

/**
 * Atomically marks coupon_counted = TRUE on an order so coupon usage is counted at most once.
 */
export async function claimOrderCouponCounted(orderId: string): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;
  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      UPDATE app_orders
      SET coupon_counted = TRUE
      WHERE id = ${orderId} AND (coupon_counted IS FALSE OR coupon_counted IS NULL)
      RETURNING id;
    `;
    return Boolean(rows && rows.length > 0);
  } catch {
    return false;
  }
}

export async function claimOrderStockRestored(orderId: string): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;
  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      UPDATE app_orders
      SET stock_restored = TRUE
      WHERE id = ${orderId} AND (stock_restored IS FALSE OR stock_restored IS NULL)
      RETURNING id;
    `;
    return Boolean(rows && rows.length > 0);
  } catch {
    return false;
  }
}

export async function claimOrderCouponRestored(orderId: string): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;
  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      UPDATE app_orders
      SET coupon_restored = TRUE
      WHERE id = ${orderId} AND (coupon_restored IS FALSE OR coupon_restored IS NULL)
      RETURNING id;
    `;
    return Boolean(rows && rows.length > 0);
  } catch {
    return false;
  }
}

export async function restoreOrderInventoryAndCoupon(order: {
  id: string;
  items?: unknown[];
  couponCode?: string;
}): Promise<void> {
  const orderItems = (order.items || []) as Array<{
    productId?: string;
    sku?: string;
    quantity?: number;
    units?: number;
  }>;
  if (orderItems.length > 0) {
    const canRestoreStock = await claimOrderStockRestored(order.id).catch(() => false);
    if (canRestoreStock) {
      await restoreProductStock(
        orderItems.map((i) => ({
          productId: i.productId ? String(i.productId) : undefined,
          sku: i.sku ? String(i.sku) : undefined,
          quantity: Number(i.quantity || i.units || 1),
        }))
      ).catch(() => {});
    }
  }
  if (order.couponCode) {
    const canRestoreCoupon = await claimOrderCouponRestored(order.id).catch(() => false);
    if (canRestoreCoupon) {
      await decrementCouponUsageInNeon(order.couponCode).catch(() => {});
    }
  }
}

export async function decrementCouponUsageInNeon(rawCode: string): Promise<void> {
  const code = rawCode.trim().toUpperCase();
  if (!code) return;
  const local = localCoupons.get(code);
  if (local && local.usedCount > 0) local.usedCount -= 1;

  const sql = getDb();
  if (!sql) return;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql`
      UPDATE app_coupons
      SET used_count = GREATEST(0, used_count - 1)
      WHERE UPPER(code) = ${code};
    `;
  } catch (error) {
    console.error(`[Neon Postgres] Error decrementing coupon usage for ${code}:`, error);
  }
}

/**
 * Atomically decrements product stock inside a DB transaction.
 * Rejects if any product has insufficient stock.
 */
export async function decrementProductStock(
  items: Array<{ productId?: string; sku?: string; quantity?: number; units?: number }>
): Promise<{ success: boolean; error?: string }> {
  const sql = getDb();
  if (!sql) return { success: process.env.NODE_ENV !== 'production' };
  if (!items || items.length === 0) return { success: true };

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    return await sql.begin(async (tx) => {
      for (const item of items) {
        const pid =
          item.productId ||
          (item.sku && item.sku.includes('-') ? item.sku.split('-').slice(0, -1).join('-') : item.sku);
        const qty = Math.max(1, Math.floor(Number(item.quantity ?? item.units ?? 1)));
        if (!pid) continue;

        const existing = await tx`
          SELECT id, stock_count as "stockCount" FROM app_products WHERE id = ${pid} FOR UPDATE;
        `;
        if (!existing || existing.length === 0) continue; // CMS-only or static product

        const updated = await tx`
          UPDATE app_products
          SET stock_count = stock_count - ${qty},
              in_stock = (stock_count - ${qty}) > 0,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ${pid} AND stock_count >= ${qty}
          RETURNING stock_count;
        `;
        if (!updated || updated.length === 0) {
          throw new Error(`Insufficient stock for product ${pid}`);
        }
      }
      return { success: true };
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Stock reservation failed';
    return { success: false, error: msg };
  }
}

/**
 * Restores product stock when an order is cancelled or payment fails.
 */
export async function restoreProductStock(
  items: Array<{ productId?: string; sku?: string; quantity?: number; units?: number }>
): Promise<void> {
  const sql = getDb();
  if (!sql || !items || items.length === 0) return;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql.begin(async (tx) => {
      for (const item of items) {
        const pid =
          item.productId ||
          (item.sku && item.sku.includes('-') ? item.sku.split('-').slice(0, -1).join('-') : item.sku);
        const qty = Math.max(1, Math.floor(Number(item.quantity ?? item.units ?? 1)));
        if (!pid) continue;
        await tx`
          UPDATE app_products
          SET stock_count = stock_count + ${qty},
              in_stock = TRUE,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ${pid};
        `;
      }
    });
  } catch (error) {
    console.warn('[Neon Postgres] Error restoring stock:', error);
  }
}

/**
 * Retrieves a setting value from Neon Postgres app_settings (BUG-07).
 */
export async function getSettingFromNeon(key: string): Promise<string | null> {
  const sql = getDb();
  if (!sql) return null;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      SELECT value FROM app_settings WHERE key = ${key} LIMIT 1;
    `;
    if (rows && rows.length > 0) {
      return rows[0].value as string;
    }
    return null;
  } catch (error) {
    console.error(`[Neon Postgres] Error reading setting ${key}:`, error);
    return null;
  }
}

/**
 * Persists a setting value to Neon Postgres app_settings (BUG-07).
 */
export async function saveSettingToNeon(key: string, value: string): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql`
      INSERT INTO app_settings (key, value, updated_at)
      VALUES (${key}, ${value}, CURRENT_TIMESTAMP)
      ON CONFLICT (key)
      DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP;
    `;
    return true;
  } catch (error) {
    console.error(`[Neon Postgres] Error saving setting ${key}:`, error);
    return false;
  }
}

/**
 * Persists shipping order and tracking state to Neon Postgres (BUG-08).
 */
export async function saveShippingOrderToNeon(orderId: string, trackingData: unknown): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const dataJson = JSON.stringify(trackingData || {});
    await sql`
      INSERT INTO app_shipping_orders (order_id, tracking_data, updated_at)
      VALUES (${orderId}, ${dataJson}::jsonb, CURRENT_TIMESTAMP)
      ON CONFLICT (order_id)
      DO UPDATE SET tracking_data = EXCLUDED.tracking_data, updated_at = CURRENT_TIMESTAMP;
    `;
    return true;
  } catch (error) {
    console.error(`[Neon Postgres] Error saving shipping order ${orderId}:`, error);
    return false;
  }
}

/**
 * Retrieves shipping tracking record by orderId from Neon Postgres (BUG-08).
 */
export async function getShippingOrderFromNeon<T = unknown>(orderId: string): Promise<T | null> {
  const sql = getDb();
  if (!sql) return null;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      SELECT tracking_data as "trackingData"
      FROM app_shipping_orders
      WHERE order_id = ${orderId}
         OR tracking_data->>'awb' = ${orderId}
         OR tracking_data->>'shiprocketOrderId' = ${orderId}
         OR tracking_data->>'orderId' = ${orderId}
      LIMIT 1;
    `;
    if (rows && rows.length > 0) {
      return rows[0].trackingData as T;
    }
    return null;
  } catch (error) {
    console.error(`[Neon Postgres] Error reading shipping order ${orderId}:`, error);
    return null;
  }
}

export interface ReviewRecord {
  id: string;
  productId: string;
  authorName: string;
  authorEmail?: string;
  rating: number;
  title: string;
  comment: string;
  fitFeedback?: string;
  verifiedPurchase?: boolean;
  createdAt?: string;
}

/**
 * Fetches all reviews for a product from Neon Postgres.
 */
export async function getReviewsFromNeon(productId: string): Promise<ReviewRecord[]> {
  const sql = getDb();
  if (!sql) return [];

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      SELECT 
        id, 
        product_id as "productId", 
        author_name as "authorName", 
        author_email as "authorEmail", 
        rating, 
        title, 
        comment, 
        fit_feedback as "fitFeedback", 
        verified_purchase as "verifiedPurchase", 
        created_at as "createdAt"
      FROM app_reviews
      WHERE product_id = ${productId}
      ORDER BY created_at DESC;
    `;
    return rows as unknown as ReviewRecord[];
  } catch (error) {
    console.error(`[Neon Postgres] Error reading reviews for ${productId}:`, error);
    return [];
  }
}

/**
 * Inserts a new review into Neon Postgres.
 */
export async function addReviewToNeon(review: ReviewRecord): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql`
      INSERT INTO app_reviews (
        id, product_id, author_name, author_email, rating, title, comment, fit_feedback, verified_purchase, created_at
      )
      VALUES (
        ${review.id},
        ${review.productId},
        ${review.authorName},
        ${review.authorEmail || null},
        ${review.rating},
        ${review.title},
        ${review.comment},
        ${review.fitFeedback || 'TRUE_TO_SIZE'},
        ${review.verifiedPurchase ?? true},
        CURRENT_TIMESTAMP
      )
      ON CONFLICT (id) DO NOTHING;
    `;
    return true;
  } catch (error) {
    console.error(`[Neon Postgres] Error adding review for ${review.productId}:`, error);
    return false;
  }
}

/**
 * Fetches all active products directly from Neon Postgres.
 */
export async function getProductsFromNeon(): Promise<Product[]> {
  const sql = getDb();
  if (!sql) return [];

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      SELECT 
        id, 
        slug, 
        title, 
        anime, 
        category, 
        price, 
        original_price as "originalPrice", 
        discount_percent as "discountPercent", 
        rating, 
        review_count as "reviewCount", 
        badge, 
        is_new_drop as "isNewDrop", 
        images, 
        description, 
        details, 
        sizes, 
        colors, 
        in_stock as "inStock", 
        stock_count as "stockCount"
      FROM app_products
      WHERE is_active = TRUE
      ORDER BY is_new_drop DESC, created_at DESC;
    `;
    return rows.map((r: Record<string, unknown>) => ({
      ...r,
      images: parseJsonField<string[]>(r.images, []),
      details: parseJsonField<Record<string, unknown>>(r.details, {}),
      sizes: parseJsonField<string[]>(r.sizes, []),
      colors: parseJsonField<Array<Record<string, unknown>>>(r.colors, []),
      price: Number(r.price),
      originalPrice: Number(r.originalPrice),
      rating: Number(r.rating),
      reviews: [],
    })) as unknown as Product[];
  } catch (error) {
    console.error('[Neon Postgres] Error reading products:', error);
    return [];
  }
}

/**
 * Retrieves a single product by slug or id from Neon Postgres.
 */
export async function getProductBySlugFromNeon(slugOrId: string): Promise<Product | null> {
  const sql = getDb();
  if (!sql) return null;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      SELECT 
        id, 
        slug, 
        title, 
        anime, 
        category, 
        price, 
        original_price as "originalPrice", 
        discount_percent as "discountPercent", 
        rating, 
        review_count as "reviewCount", 
        badge, 
        is_new_drop as "isNewDrop", 
        images, 
        description, 
        details, 
        sizes, 
        colors, 
        in_stock as "inStock", 
        stock_count as "stockCount"
      FROM app_products
      WHERE (slug = ${slugOrId} OR id = ${slugOrId}) AND is_active = TRUE
      LIMIT 1;
    `;
    if (rows && rows.length > 0) {
      const r = rows[0];
      return {
        ...r,
        images: parseJsonField<string[]>(r.images, []),
        details: parseJsonField<Record<string, unknown>>(r.details, {}),
        sizes: parseJsonField<string[]>(r.sizes, []),
        colors: parseJsonField<Array<Record<string, unknown>>>(r.colors, []),
        price: Number(r.price),
        originalPrice: Number(r.originalPrice),
        rating: Number(r.rating),
        reviews: [],
      } as unknown as Product;
    }
    return null;
  } catch (error) {
    console.error(`[Neon Postgres] Error reading product ${slugOrId}:`, error);
    return null;
  }
}

/**
 * Inserts or updates an individual product in Neon Postgres.
 */
export async function upsertProductInNeon(product: Product): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql`
      INSERT INTO app_products (
        id, slug, title, anime, category, price, original_price, discount_percent, rating, review_count,
        badge, is_new_drop, images, description, details, sizes, colors, in_stock, stock_count, is_active, updated_at
      )
      VALUES (
        ${product.id},
        ${product.slug},
        ${product.title},
        ${product.anime},
        ${product.category},
        ${product.price},
        ${product.originalPrice ?? product.price},
        ${product.discountPercent ?? 0},
        ${product.rating ?? 4.9},
        ${product.reviewCount ?? 0},
        ${product.badge || null},
        ${product.isNewDrop ?? false},
        ${JSON.stringify(product.images || [])}::jsonb,
        ${product.description || ''},
        ${JSON.stringify(product.details || {})}::jsonb,
        ${JSON.stringify(product.sizes || ['S', 'M', 'L', 'XL'])}::jsonb,
        ${JSON.stringify(product.colors || [])}::jsonb,
        ${product.inStock ?? true},
        ${product.stockCount ?? 0},
        TRUE,
        CURRENT_TIMESTAMP
      )
      ON CONFLICT (id) DO UPDATE SET
        slug = EXCLUDED.slug,
        title = EXCLUDED.title,
        anime = EXCLUDED.anime,
        category = EXCLUDED.category,
        price = EXCLUDED.price,
        original_price = EXCLUDED.original_price,
        discount_percent = EXCLUDED.discount_percent,
        rating = EXCLUDED.rating,
        review_count = EXCLUDED.review_count,
        badge = EXCLUDED.badge,
        is_new_drop = EXCLUDED.is_new_drop,
        images = EXCLUDED.images,
        description = EXCLUDED.description,
        details = EXCLUDED.details,
        sizes = EXCLUDED.sizes,
        colors = EXCLUDED.colors,
        in_stock = EXCLUDED.in_stock,
        stock_count = EXCLUDED.stock_count,
        is_active = TRUE,
        updated_at = CURRENT_TIMESTAMP;
    `;
    return true;
  } catch (error) {
    console.error(`[Neon Postgres] Error upserting product ${product.id}:`, error);
    return false;
  }
}

/**
 * Permanently deletes or marks inactive a product in Neon Postgres.
 */
export async function deleteProductInNeon(productId: string): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql`
      DELETE FROM app_products
      WHERE id = ${productId};
    `;
    return true;
  } catch (error) {
    console.error(`[Neon Postgres] Error deleting product ${productId}:`, error);
    return false;
  }
}

/**
 * Hashes a 6-digit OTP using SHA-256 and records it in app_password_resets table.
 * Invalidates any previous unconsumed OTPs for this email.
 */
export async function createPasswordResetOtp(
  email: string,
  otp: string,
  ttlMinutes = 10
): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const normalizedEmail = email.toLowerCase().trim();
    const otpHash = crypto.createHash('sha256').update(otp).digest('hex');
    const id = `rst_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000).toISOString();

    // Atomically invalidate existing unused tokens and insert the new OTP record
    await sql`
      WITH invalidated AS (
        UPDATE app_password_resets
        SET used = TRUE
        WHERE LOWER(email) = ${normalizedEmail} AND used = FALSE
      )
      INSERT INTO app_password_resets (id, email, otp_hash, attempts, expires_at, used, created_at)
      VALUES (${id}, ${normalizedEmail}, ${otpHash}, 0, ${expiresAt}, FALSE, CURRENT_TIMESTAMP);
    `;

    return true;
  } catch (error) {
    console.error('[Neon Postgres] Error creating password reset OTP:', error);
    return false;
  }
}

/**
 * Verifies and consumes a password reset OTP.
 * Enforces expiration, attempt thresholds (max 5), and matching SHA-256 hash.
 */
export async function verifyAndConsumeOtp(
  email: string,
  rawOtp: string
): Promise<{ success: boolean; error?: string }> {
  const sql = getDb();
  if (!sql) {
    return { success: false, error: 'Database service is temporarily unavailable.' };
  }

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const normalizedEmail = email.toLowerCase().trim();
    const cleanOtp = rawOtp.trim();

    // Fetch the latest active OTP record for this email
    const rows = await sql`
      SELECT id, otp_hash as "otpHash", attempts, expires_at as "expiresAt", used
      FROM app_password_resets
      WHERE LOWER(email) = ${normalizedEmail} AND used = FALSE
      ORDER BY created_at DESC
      LIMIT 1;
    `;

    if (!rows || rows.length === 0) {
      return { success: false, error: 'No active verification code found. Please request a new code.' };
    }

    const record = rows[0] as { id: string; otpHash: string; attempts: number; expiresAt: string; used: boolean };

    // Check expiration
    if (new Date(record.expiresAt).getTime() < Date.now()) {
      await sql`UPDATE app_password_resets SET used = TRUE WHERE id = ${record.id};`;
      return { success: false, error: 'Verification code has expired. Please request a new code.' };
    }

    // Check rate limit threshold (max 5 attempts)
    if (record.attempts >= 5) {
      await sql`UPDATE app_password_resets SET used = TRUE WHERE id = ${record.id};`;
      return { success: false, error: 'Too many failed attempts. Code has been invalidated. Please request a new code.' };
    }

    // Compute incoming OTP hash
    const inputHash = crypto.createHash('sha256').update(cleanOtp).digest('hex');

    if (inputHash !== record.otpHash) {
      const updatedRows = await sql`
        UPDATE app_password_resets
        SET attempts = attempts + 1,
            used = CASE WHEN attempts + 1 >= 5 THEN TRUE ELSE used END
        WHERE id = ${record.id} AND used = FALSE AND attempts < 5
        RETURNING attempts;
      `;
      const updatedAttempts =
        updatedRows && updatedRows.length > 0 ? Number(updatedRows[0].attempts) : 5;

      const remaining = 5 - updatedAttempts;
      return {
        success: false,
        error: remaining > 0
          ? `Invalid verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
          : 'Too many failed attempts. Please request a new code.',
      };
    }

    // Atomically mark code as used only if attempts < 5 and unused
    const consumed = await sql`
      UPDATE app_password_resets
      SET used = TRUE
      WHERE id = ${record.id} AND used = FALSE AND attempts < 5
      RETURNING id;
    `;
    if (!consumed || consumed.length === 0) {
      return { success: false, error: 'Verification code is no longer valid. Please request a new code.' };
    }

    return { success: true };
  } catch (error) {
    console.error('[Neon Postgres] Error verifying OTP:', error);
    return { success: false, error: 'An error occurred while verifying the code.' };
  }
}

/**
 * Updates a user's password hash and salt in app_users table.
 */
export async function updateUserPassword(
  email: string,
  newPasswordHash: string,
  newSalt: string
): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const normalizedEmail = email.toLowerCase().trim();
    const rows = await sql`
      UPDATE app_users
      SET password_hash = ${newPasswordHash}, salt = ${newSalt}
      WHERE LOWER(email) = ${normalizedEmail}
      RETURNING id;
    `;
    return Boolean(rows && rows.length > 0);
  } catch (error) {
    console.error('[Neon Postgres] Error updating user password:', error);
    return false;
  }
}

/**
 * Retrieves an order by ID or Razorpay Order ID or AWB from Neon Postgres.
 */
export async function getOrderByIdFromNeon(
  orderIdOrAwb: string
): Promise<{
  id: string;
  userEmail?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  shiprocketOrderId?: string;
  shipmentId?: string;
  awbCode?: string;
  courierName?: string;
  labelUrl?: string;
  manifestUrl?: string;
  pickupStatus?: string;
  shippingCharge?: number;
  packageWeight?: number;
  trackingSyncedAt?: string;
  lastShippingError?: string;
  status?: string;
  items?: unknown[];
  shippingAddress?: Record<string, unknown>;
  totalAmount?: number;
  discountAmount?: number;
  couponCode?: string;
  refundId?: string;
  refundAmount?: number;
  refundStatus?: string;
  deliveredAt?: string;
  createdAt?: string;
} | null> {
  const findLocal = () =>
    localOrders.get(orderIdOrAwb) ||
    Array.from(localOrders.values()).find(
      (o) =>
        o.razorpayOrderId === orderIdOrAwb ||
        o.awbCode === orderIdOrAwb ||
        o.shiprocketOrderId === orderIdOrAwb ||
        o.shipmentId === orderIdOrAwb
    ) ||
    null;

  const sql = getDb();
  if (!sql) return findLocal();

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      SELECT 
        id, 
        user_email as "userEmail", 
        razorpay_order_id as "razorpayOrderId", 
        razorpay_payment_id as "razorpayPaymentId", 
        shiprocket_order_id as "shiprocketOrderId", 
        shipment_id as "shipmentId",
        awb_code as "awbCode", 
        courier_name as "courierName",
        label_url as "labelUrl",
        manifest_url as "manifestUrl",
        pickup_status as "pickupStatus",
        shipping_charge as "shippingCharge",
        package_weight as "packageWeight",
        tracking_synced_at as "trackingSyncedAt",
        last_shipping_error as "lastShippingError",
        status, 
        items, 
        shipping_address as "shippingAddress", 
        total_amount as "totalAmount",
        discount_amount as "discountAmount",
        coupon_code as "couponCode",
        refund_id as "refundId",
        refund_amount as "refundAmount",
        refund_status as "refundStatus",
        delivered_at as "deliveredAt",
        created_at as "createdAt"
      FROM app_orders
      WHERE id = ${orderIdOrAwb} 
         OR razorpay_order_id = ${orderIdOrAwb} 
         OR awb_code = ${orderIdOrAwb}
         OR shiprocket_order_id = ${orderIdOrAwb}
         OR shipment_id = ${orderIdOrAwb}
      LIMIT 1;
    `;
    if (rows && rows.length > 0) {
      const r = rows[0] as Record<string, unknown>;
      return {
        id: String(r.id),
        userEmail: r.userEmail ? String(r.userEmail) : undefined,
        razorpayOrderId: r.razorpayOrderId ? String(r.razorpayOrderId) : undefined,
        razorpayPaymentId: r.razorpayPaymentId ? String(r.razorpayPaymentId) : undefined,
        shiprocketOrderId: r.shiprocketOrderId ? String(r.shiprocketOrderId) : undefined,
        shipmentId: r.shipmentId ? String(r.shipmentId) : undefined,
        awbCode: r.awbCode ? String(r.awbCode) : undefined,
        courierName: r.courierName ? String(r.courierName) : undefined,
        labelUrl: r.labelUrl ? String(r.labelUrl) : undefined,
        manifestUrl: r.manifestUrl ? String(r.manifestUrl) : undefined,
        pickupStatus: r.pickupStatus ? String(r.pickupStatus) : undefined,
        shippingCharge: r.shippingCharge !== null && r.shippingCharge !== undefined ? Number(r.shippingCharge) : undefined,
        packageWeight: r.packageWeight !== null && r.packageWeight !== undefined ? Number(r.packageWeight) : undefined,
        trackingSyncedAt: r.trackingSyncedAt ? new Date(r.trackingSyncedAt as string).toISOString() : undefined,
        lastShippingError: r.lastShippingError ? String(r.lastShippingError) : undefined,
        status: r.status ? String(r.status) : undefined,
        items: parseJsonField<unknown[]>(r.items, []),
        shippingAddress: parseJsonField<Record<string, unknown>>(r.shippingAddress, {}),
        totalAmount: Number(r.totalAmount || 0),
        discountAmount: Number(r.discountAmount || 0),
        couponCode: r.couponCode ? String(r.couponCode) : undefined,
        refundId: r.refundId ? String(r.refundId) : undefined,
        refundAmount: Number(r.refundAmount || 0),
        refundStatus: r.refundStatus ? String(r.refundStatus) : undefined,
        deliveredAt: r.deliveredAt ? new Date(r.deliveredAt as string).toISOString() : undefined,
        createdAt: r.createdAt ? new Date(r.createdAt as string).toISOString() : undefined,
      };
    }
    return findLocal();
  } catch (error) {
    console.error(`[Neon Postgres] Error reading order ${orderIdOrAwb}:`, error);
    return findLocal();
  }
}

export interface AdminOrderRecord {
  id: string;
  userEmail?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  shiprocketOrderId?: string;
  shipmentId?: string;
  awbCode?: string;
  courierName?: string;
  labelUrl?: string;
  manifestUrl?: string;
  pickupStatus?: string;
  shippingCharge?: number;
  packageWeight?: number;
  trackingSyncedAt?: string;
  lastShippingError?: string;
  status: string;
  items: unknown[];
  shippingAddress: Record<string, unknown>;
  totalAmount: number;
  discountAmount: number;
  couponCode?: string;
  refundId?: string;
  refundAmount?: number;
  refundStatus?: string;
  deliveredAt?: string;
  reviewEmailSent?: boolean;
  createdAt: string;
}

/**
 * Fetches paginated orders and summary KPIs for /admin/orders (ORD-01).
 */
function isOrderPaymentSettled(order: {
  status?: string;
  razorpayPaymentId?: string;
  shippingAddress?: Record<string, unknown>;
}): boolean {
  const statusUpper = String(order.status || 'PENDING').toUpperCase();
  if (
    [
      'CANCELLED',
      'CANCELLING',
      'REFUNDED',
      'REFUND_INITIATED',
      'PENDING',
      'PAYMENT_FAILED',
      'RTO',
    ].includes(statusUpper)
  ) {
    return false;
  }

  if (order.razorpayPaymentId && order.razorpayPaymentId.trim() !== '') {
    return true;
  }

  const paymentMethod = String(order.shippingAddress?.paymentMethod || '').toUpperCase();
  // COD orders only count as paid & gross revenue once delivered (cash collected)
  if (paymentMethod === 'COD') {
    return (
      statusUpper === 'DELIVERED' ||
      statusUpper === 'RETURN_REQUESTED' ||
      statusUpper === 'PARTIALLY_REFUNDED'
    );
  }

  return (
    statusUpper === 'PAID' ||
    statusUpper === 'DELIVERED' ||
    statusUpper === 'RETURN_REQUESTED' ||
    statusUpper === 'PARTIALLY_REFUNDED'
  );
}

export async function getAllOrdersFromNeon(options?: {
  page?: number;
  limit?: number;
  status?: string;
  search?: string;
}): Promise<{
  orders: AdminOrderRecord[];
  total: number;
  metrics: {
    totalOrders: number;
    paidOrders: number;
    pendingOrders: number;
    totalRevenue: number;
  };
}> {
  const page = Math.max(1, options?.page || 1);
  const limit = Math.min(100, Math.max(1, options?.limit || 25));
  const offset = (page - 1) * limit;
  const statusFilter = options?.status && options.status !== 'ALL' ? options.status : null;
  const searchRaw = options?.search?.trim() || '';
  const searchPattern = searchRaw ? `%${searchRaw.toLowerCase()}%` : null;

  const computeMetrics = (
    list: Array<{
      status?: string;
      razorpayPaymentId?: string;
      shippingAddress?: Record<string, unknown>;
      totalAmount?: number;
      refundAmount?: number;
    }>
  ) => {
    let paidOrders = 0;
    let pendingOrders = 0;
    let totalRevenue = 0;

    for (const o of list) {
      const st = String(o.status || 'PENDING').toUpperCase();
      if (isOrderPaymentSettled(o)) {
        paidOrders++;
        totalRevenue += Math.max(0, Number(o.totalAmount || 0) - Number(o.refundAmount || 0));
      } else if (
        !['CANCELLED', 'CANCELLING', 'REFUNDED', 'REFUND_INITIATED', 'RTO', 'PAYMENT_FAILED'].includes(st)
      ) {
        pendingOrders++;
      }
    }

    return {
      totalOrders: list.length,
      paidOrders,
      pendingOrders,
      totalRevenue,
    };
  };

  const sql = getDb();
  if (!sql) {
    const all = Array.from(localOrders.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    const filtered = all.filter((o) => {
      if (statusFilter && o.status !== statusFilter) return false;
      if (searchRaw) {
        const q = searchRaw.toLowerCase();
        const hit =
          o.id.toLowerCase().includes(q) ||
          (o.userEmail || '').toLowerCase().includes(q) ||
          (o.awbCode || '').toLowerCase().includes(q) ||
          (o.shiprocketOrderId || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
    return {
      orders: filtered.slice(offset, offset + limit),
      total: filtered.length,
      metrics: computeMetrics(all),
    };
  }

  try {
    if (!schemaInitialized) await initDatabaseSchema();

    const rows = (await sql`
      SELECT
        id,
        user_email as "userEmail",
        razorpay_order_id as "razorpayOrderId",
        razorpay_payment_id as "razorpayPaymentId",
        shiprocket_order_id as "shiprocketOrderId",
        shipment_id as "shipmentId",
        awb_code as "awbCode",
        courier_name as "courierName",
        label_url as "labelUrl",
        manifest_url as "manifestUrl",
        pickup_status as "pickupStatus",
        shipping_charge as "shippingCharge",
        package_weight as "packageWeight",
        tracking_synced_at as "trackingSyncedAt",
        last_shipping_error as "lastShippingError",
        status,
        items,
        shipping_address as "shippingAddress",
        total_amount as "totalAmount",
        discount_amount as "discountAmount",
        coupon_code as "couponCode",
        refund_id as "refundId",
        refund_amount as "refundAmount",
        refund_status as "refundStatus",
        delivered_at as "deliveredAt",
        created_at as "createdAt"
      FROM app_orders
      WHERE TRUE
        ${statusFilter ? sql`AND status = ${statusFilter}` : sql``}
        ${searchPattern ? sql`AND (
          LOWER(id) LIKE ${searchPattern} OR
          LOWER(COALESCE(user_email, '')) LIKE ${searchPattern} OR
          LOWER(COALESCE(awb_code, '')) LIKE ${searchPattern} OR
          LOWER(COALESCE(shiprocket_order_id, '')) LIKE ${searchPattern} OR
          LOWER(COALESCE(razorpay_order_id, '')) LIKE ${searchPattern}
        )` : sql``}
      ORDER BY created_at DESC
      LIMIT ${limit} OFFSET ${offset};
    `) as Record<string, unknown>[];

    const countRows = await sql`
      SELECT COUNT(*)::int as count
      FROM app_orders
      WHERE TRUE
        ${statusFilter ? sql`AND status = ${statusFilter}` : sql``}
        ${searchPattern ? sql`AND (
          LOWER(id) LIKE ${searchPattern} OR
          LOWER(COALESCE(user_email, '')) LIKE ${searchPattern} OR
          LOWER(COALESCE(awb_code, '')) LIKE ${searchPattern} OR
          LOWER(COALESCE(shiprocket_order_id, '')) LIKE ${searchPattern} OR
          LOWER(COALESCE(razorpay_order_id, '')) LIKE ${searchPattern}
        )` : sql``};
    `;

    const metricRows = (await sql`
      SELECT
        COUNT(*)::int as "totalOrders",
        COUNT(*) FILTER (WHERE
          UPPER(COALESCE(status, 'PENDING')) NOT IN ('CANCELLED', 'CANCELLING', 'REFUNDED', 'REFUND_INITIATED', 'PENDING', 'PAYMENT_FAILED', 'RTO')
          AND (
            NULLIF(TRIM(COALESCE(razorpay_payment_id, '')), '') IS NOT NULL
            OR (
              UPPER(COALESCE(shipping_address->>'paymentMethod', '')) = 'COD'
              AND UPPER(COALESCE(status, 'PENDING')) IN ('DELIVERED', 'RETURN_REQUESTED', 'PARTIALLY_REFUNDED')
            )
            OR (
              UPPER(COALESCE(shipping_address->>'paymentMethod', '')) <> 'COD'
              AND UPPER(COALESCE(status, 'PENDING')) IN ('PAID', 'DELIVERED', 'RETURN_REQUESTED', 'PARTIALLY_REFUNDED')
            )
          )
        )::int as "paidOrders",
        COUNT(*) FILTER (WHERE
          UPPER(COALESCE(status, 'PENDING')) NOT IN ('CANCELLED', 'CANCELLING', 'REFUNDED', 'REFUND_INITIATED', 'PAYMENT_FAILED', 'RTO')
          AND NOT (
            UPPER(COALESCE(status, 'PENDING')) NOT IN ('CANCELLED', 'CANCELLING', 'REFUNDED', 'REFUND_INITIATED', 'PENDING', 'PAYMENT_FAILED', 'RTO')
            AND (
              NULLIF(TRIM(COALESCE(razorpay_payment_id, '')), '') IS NOT NULL
              OR (
                UPPER(COALESCE(shipping_address->>'paymentMethod', '')) = 'COD'
                AND UPPER(COALESCE(status, 'PENDING')) IN ('DELIVERED', 'RETURN_REQUESTED', 'PARTIALLY_REFUNDED')
              )
              OR (
                UPPER(COALESCE(shipping_address->>'paymentMethod', '')) <> 'COD'
                AND UPPER(COALESCE(status, 'PENDING')) IN ('PAID', 'DELIVERED', 'RETURN_REQUESTED', 'PARTIALLY_REFUNDED')
              )
            )
          )
        )::int as "pendingOrders",
        COALESCE(SUM(GREATEST(0, COALESCE(total_amount, 0) - COALESCE(refund_amount, 0))) FILTER (WHERE
          UPPER(COALESCE(status, 'PENDING')) NOT IN ('CANCELLED', 'CANCELLING', 'REFUNDED', 'REFUND_INITIATED', 'PENDING', 'PAYMENT_FAILED', 'RTO')
          AND (
            NULLIF(TRIM(COALESCE(razorpay_payment_id, '')), '') IS NOT NULL
            OR (
              UPPER(COALESCE(shipping_address->>'paymentMethod', '')) = 'COD'
              AND UPPER(COALESCE(status, 'PENDING')) IN ('DELIVERED', 'RETURN_REQUESTED', 'PARTIALLY_REFUNDED')
            )
            OR (
              UPPER(COALESCE(shipping_address->>'paymentMethod', '')) <> 'COD'
              AND UPPER(COALESCE(status, 'PENDING')) IN ('PAID', 'DELIVERED', 'RETURN_REQUESTED', 'PARTIALLY_REFUNDED')
            )
          )
        ), 0)::float8 as "totalRevenue"
      FROM app_orders;
    `) as Record<string, unknown>[];

    const mRow = metricRows?.[0] || {};
    const metrics = {
      totalOrders: Number(mRow.totalOrders || 0),
      paidOrders: Number(mRow.paidOrders || 0),
      pendingOrders: Number(mRow.pendingOrders || 0),
      totalRevenue: Number(mRow.totalRevenue || 0),
    };

    return {
      orders: (rows || []).map((r) => ({
        id: String(r.id),
        userEmail: r.userEmail ? String(r.userEmail) : undefined,
        razorpayOrderId: r.razorpayOrderId ? String(r.razorpayOrderId) : undefined,
        razorpayPaymentId: r.razorpayPaymentId ? String(r.razorpayPaymentId) : undefined,
        shiprocketOrderId: r.shiprocketOrderId ? String(r.shiprocketOrderId) : undefined,
        shipmentId: r.shipmentId ? String(r.shipmentId) : undefined,
        awbCode: r.awbCode ? String(r.awbCode) : undefined,
        courierName: r.courierName ? String(r.courierName) : undefined,
        labelUrl: r.labelUrl ? String(r.labelUrl) : undefined,
        manifestUrl: r.manifestUrl ? String(r.manifestUrl) : undefined,
        pickupStatus: r.pickupStatus ? String(r.pickupStatus) : undefined,
        shippingCharge:
          r.shippingCharge !== null && r.shippingCharge !== undefined
            ? Number(r.shippingCharge)
            : undefined,
        packageWeight:
          r.packageWeight !== null && r.packageWeight !== undefined
            ? Number(r.packageWeight)
            : undefined,
        trackingSyncedAt: r.trackingSyncedAt
          ? new Date(r.trackingSyncedAt as string).toISOString()
          : undefined,
        lastShippingError: r.lastShippingError ? String(r.lastShippingError) : undefined,
        status: String(r.status || 'PENDING'),
        items: parseJsonField<unknown[]>(r.items, []),
        shippingAddress: parseJsonField<Record<string, unknown>>(r.shippingAddress, {}),
        totalAmount: Number(r.totalAmount || 0),
        discountAmount: Number(r.discountAmount || 0),
        couponCode: r.couponCode ? String(r.couponCode) : undefined,
        refundId: r.refundId ? String(r.refundId) : undefined,
        refundAmount: Number(r.refundAmount || 0),
        refundStatus: r.refundStatus ? String(r.refundStatus) : undefined,
        deliveredAt: r.deliveredAt ? new Date(r.deliveredAt as string).toISOString() : undefined,
        createdAt: r.createdAt ? new Date(r.createdAt as string).toISOString() : new Date().toISOString(),
      })),
      total: Number(countRows?.[0]?.count || 0),
      metrics,
    };
  } catch (error) {
    console.error('[Neon Postgres] Error querying all orders:', error);
    return {
      orders: [],
      total: 0,
      metrics: { totalOrders: 0, paidOrders: 0, pendingOrders: 0, totalRevenue: 0 },
    };
  }
}

/**
 * Updates an order's logistics status (used by Shiprocket webhook for IN_TRANSIT, OUT_FOR_DELIVERY, RTO, CANCELLED).
 */
export async function updateOrderStatusInNeon(
  orderIdOrAwb: string,
  status: string,
  awbCode?: string
): Promise<boolean> {
  const local =
    localOrders.get(orderIdOrAwb) ||
    Array.from(localOrders.values()).find(
      (o) =>
        o.razorpayOrderId === orderIdOrAwb ||
        o.awbCode === orderIdOrAwb ||
        o.shiprocketOrderId === orderIdOrAwb
    );
  if (local) {
    local.status = status;
    if (awbCode) local.awbCode = awbCode;
  }

  const sql = getDb();
  if (!sql) return process.env.NODE_ENV !== 'production';

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql`
      UPDATE app_orders
      SET
        status = ${status},
        awb_code = COALESCE(NULLIF(${awbCode || ''}, ''), awb_code)
      WHERE id = ${orderIdOrAwb}
         OR awb_code = ${orderIdOrAwb}
         OR razorpay_order_id = ${orderIdOrAwb}
         OR shiprocket_order_id = ${orderIdOrAwb};
    `;
    return true;
  } catch (error) {
    console.error(`[Neon Postgres] Error updating order status for ${orderIdOrAwb}:`, error);
    return false;
  }
}

// ─── TICKETING & SUPPORT DATA HELPERS ─────────────────────────────────────────

function mapTicketRow(r: Record<string, unknown>): Ticket {
  return {
    id: String(r.id),
    ticketNumber: String(r.ticket_number),
    customerName: String(r.customer_name),
    customerEmail: String(r.customer_email),
    customerPhone: r.customer_phone ? String(r.customer_phone) : undefined,
    orderId: r.order_id ? String(r.order_id) : undefined,
    category: r.category as Ticket['category'],
    priority: r.priority as Ticket['priority'],
    status: r.status as Ticket['status'],
    subject: String(r.subject),
    initialMessage: String(r.initial_message),
    attachments: parseJsonField<string[]>(r.attachments, []),
    telemetry: parseJsonField<Ticket['telemetry']>(r.telemetry, {}),
    exchangeDetails: parseJsonField<Ticket['exchangeDetails']>(r.exchange_details, {}),
    paymentDetails: parseJsonField<Ticket['paymentDetails']>(r.payment_details, {}),
    shiprocketAwb: r.shiprocket_awb ? String(r.shiprocket_awb) : undefined,
    resolutionNotes: r.resolution_notes ? String(r.resolution_notes) : undefined,
    customerRating: r.customer_rating != null ? Number(r.customer_rating) : undefined,
    createdAt: r.created_at ? new Date(r.created_at as string).toISOString() : new Date().toISOString(),
    updatedAt: r.updated_at ? new Date(r.updated_at as string).toISOString() : new Date().toISOString(),
    resolvedAt: r.resolved_at ? new Date(r.resolved_at as string).toISOString() : undefined,
  };
}

function mapMessageRow(r: Record<string, unknown>): TicketMessage {
  return {
    id: String(r.id),
    ticketId: String(r.ticket_id),
    senderType: r.sender_type as TicketMessage['senderType'],
    senderName: String(r.sender_name),
    senderEmail: r.sender_email ? String(r.sender_email) : undefined,
    message: String(r.message),
    attachments: parseJsonField<string[]>(r.attachments, []),
    isInternal: Boolean(r.is_internal),
    createdAt: r.created_at ? new Date(r.created_at as string).toISOString() : new Date().toISOString(),
  };
}

/**
 * Creates a new support ticket and its initial customer message.
 */
export async function createTicketInNeon(ticket: Ticket): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;

  try {
    if (!schemaInitialized) await initDatabaseSchema();

    const msgId = `msg_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
    await sql.begin(async (tx) => {
      await tx`
        INSERT INTO app_tickets (
          id, ticket_number, customer_name, customer_email, customer_phone,
          order_id, category, priority, status, subject, initial_message,
          attachments, telemetry, exchange_details, payment_details,
          shiprocket_awb, resolution_notes, created_at, updated_at
        ) VALUES (
          ${ticket.id},
          ${ticket.ticketNumber},
          ${ticket.customerName},
          ${ticket.customerEmail.toLowerCase().trim()},
          ${ticket.customerPhone || null},
          ${ticket.orderId || null},
          ${ticket.category},
          ${ticket.priority || 'MEDIUM'},
          ${ticket.status || 'OPEN'},
          ${ticket.subject},
          ${ticket.initialMessage},
          ${JSON.stringify(ticket.attachments || [])}::jsonb,
          ${JSON.stringify(ticket.telemetry || {})}::jsonb,
          ${JSON.stringify(ticket.exchangeDetails || {})}::jsonb,
          ${JSON.stringify(ticket.paymentDetails || {})}::jsonb,
          ${ticket.shiprocketAwb || null},
          ${ticket.resolutionNotes || null},
          CURRENT_TIMESTAMP,
          CURRENT_TIMESTAMP
        );
      `;

      await tx`
        INSERT INTO app_ticket_messages (
          id, ticket_id, sender_type, sender_name, sender_email,
          message, attachments, is_internal, created_at
        ) VALUES (
          ${msgId},
          ${ticket.id},
          'CUSTOMER',
          ${ticket.customerName},
          ${ticket.customerEmail.toLowerCase().trim()},
          ${ticket.initialMessage},
          ${JSON.stringify(ticket.attachments || [])}::jsonb,
          FALSE,
          CURRENT_TIMESTAMP
        );
      `;
    });

    return true;
  } catch (error) {
    console.error('[Neon Postgres] Error creating ticket:', error);
    return false;
  }
}

/**
 * Fetches a single ticket by its internal ID or public ticket number.
 */
export async function getTicketByIdFromNeon(ticketIdOrNumber: string): Promise<Ticket | null> {
  const sql = getDb();
  if (!sql) return null;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      SELECT *
      FROM app_tickets
      WHERE id = ${ticketIdOrNumber} OR ticket_number = ${ticketIdOrNumber}
      LIMIT 1;
    `;

    if (rows && rows.length > 0) {
      return mapTicketRow(rows[0] as Record<string, unknown>);
    }
    return null;
  } catch (error) {
    console.error(`[Neon Postgres] Error reading ticket ${ticketIdOrNumber}:`, error);
    return null;
  }
}

/**
 * Fetches all tickets belonging to a specific customer email.
 */
export async function getTicketsForUserFromNeon(email: string): Promise<Ticket[]> {
  const sql = getDb();
  if (!sql) return [];

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      SELECT *
      FROM app_tickets
      WHERE LOWER(customer_email) = ${email.toLowerCase().trim()}
      ORDER BY created_at DESC;
    `;

    return (rows || []).map((r: Record<string, unknown>) => mapTicketRow(r));
  } catch (error) {
    console.error(`[Neon Postgres] Error reading tickets for ${email}:`, error);
    return [];
  }
}

/**
 * Fetches filtered tickets for the admin support queue.
 */
export async function getAdminTicketsFromNeon(options?: {
  status?: string;
  category?: string;
  priority?: string;
  search?: string;
  limit?: number;
  offset?: number;
}): Promise<{ tickets: Ticket[]; total: number }> {
  const sql = getDb();
  if (!sql) return { tickets: [], total: 0 };

  try {
    if (!schemaInitialized) await initDatabaseSchema();

    const limit = options?.limit || 50;
    const offset = options?.offset || 0;
    const search = options?.search ? `%${options.search.toLowerCase().trim()}%` : null;

    let rows: Record<string, unknown>[];

    if (search) {
      rows = (await sql`
        SELECT *
        FROM app_tickets
        WHERE (
          LOWER(ticket_number) LIKE ${search} OR
          LOWER(customer_name) LIKE ${search} OR
          LOWER(customer_email) LIKE ${search} OR
          LOWER(COALESCE(order_id, '')) LIKE ${search} OR
          LOWER(COALESCE(shiprocket_awb, '')) LIKE ${search}
        )
        ${options?.status && options.status !== 'ALL' ? sql`AND status = ${options.status}` : sql``}
        ${options?.category && options.category !== 'ALL' ? sql`AND category = ${options.category}` : sql``}
        ${options?.priority && options.priority !== 'ALL' ? sql`AND priority = ${options.priority}` : sql``}
        ORDER BY
          CASE WHEN priority = 'URGENT' THEN 1 WHEN priority = 'HIGH' THEN 2 WHEN priority = 'MEDIUM' THEN 3 ELSE 4 END,
          created_at DESC
        LIMIT ${limit} OFFSET ${offset};
      `) as Record<string, unknown>[];
    } else {
      rows = (await sql`
        SELECT *
        FROM app_tickets
        WHERE TRUE
        ${options?.status && options.status !== 'ALL' ? sql`AND status = ${options.status}` : sql``}
        ${options?.category && options.category !== 'ALL' ? sql`AND category = ${options.category}` : sql``}
        ${options?.priority && options.priority !== 'ALL' ? sql`AND priority = ${options.priority}` : sql``}
        ORDER BY
          CASE WHEN priority = 'URGENT' THEN 1 WHEN priority = 'HIGH' THEN 2 WHEN priority = 'MEDIUM' THEN 3 ELSE 4 END,
          created_at DESC
        LIMIT ${limit} OFFSET ${offset};
      `) as Record<string, unknown>[];
    }

    const countRows = search
      ? await sql`
          SELECT COUNT(*)::int as count
          FROM app_tickets
          WHERE (
            LOWER(ticket_number) LIKE ${search} OR
            LOWER(customer_name) LIKE ${search} OR
            LOWER(customer_email) LIKE ${search} OR
            LOWER(COALESCE(order_id, '')) LIKE ${search} OR
            LOWER(COALESCE(shiprocket_awb, '')) LIKE ${search}
          )
          ${options?.status && options.status !== 'ALL' ? sql`AND status = ${options.status}` : sql``}
          ${options?.category && options.category !== 'ALL' ? sql`AND category = ${options.category}` : sql``}
          ${options?.priority && options.priority !== 'ALL' ? sql`AND priority = ${options.priority}` : sql``};
        `
      : await sql`
          SELECT COUNT(*)::int as count
          FROM app_tickets
          WHERE TRUE
          ${options?.status && options.status !== 'ALL' ? sql`AND status = ${options.status}` : sql``}
          ${options?.category && options.category !== 'ALL' ? sql`AND category = ${options.category}` : sql``}
          ${options?.priority && options.priority !== 'ALL' ? sql`AND priority = ${options.priority}` : sql``};
        `;
    const total = countRows && countRows.length > 0 ? Number(countRows[0].count) : rows.length;

    return {
      tickets: rows.map((r) => mapTicketRow(r)),
      total,
    };
  } catch (error) {
    console.error('[Neon Postgres] Error querying admin tickets:', error);
    return { tickets: [], total: 0 };
  }
}

/**
 * Updates a ticket's status, priority, resolution notes, rating, etc.
 */
export async function updateTicketInNeon(
  id: string,
  updates: Partial<Ticket>
): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;

  try {
    if (!schemaInitialized) await initDatabaseSchema();

    const current = await getTicketByIdFromNeon(id);
    if (!current) return false;

    const newStatus = updates.status || current.status;
    const newPriority = updates.priority || current.priority;
    const newAwb = updates.shiprocketAwb !== undefined ? updates.shiprocketAwb : current.shiprocketAwb;
    const newNotes = updates.resolutionNotes !== undefined ? updates.resolutionNotes : current.resolutionNotes;
    const newRating = updates.customerRating !== undefined ? updates.customerRating : current.customerRating;
    const resolvedAt =
      newStatus === 'RESOLVED' || newStatus === 'CLOSED'
        ? current.resolvedAt || new Date().toISOString()
        : null;

    await sql.begin(async (tx) => {
      await tx`
        UPDATE app_tickets
        SET
          status = ${newStatus},
          priority = ${newPriority},
          shiprocket_awb = ${newAwb || null},
          resolution_notes = ${newNotes || null},
          customer_rating = ${newRating != null ? newRating : null},
          resolved_at = ${resolvedAt ? new Date(resolvedAt).toISOString() : null},
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ${id} OR ticket_number = ${id};
      `;
    });

    return true;
  } catch (error) {
    console.error(`[Neon Postgres] Error updating ticket ${id}:`, error);
    return false;
  }
}

/**
 * Adds a new message to a ticket thread.
 */
export async function addTicketMessageInNeon(msg: TicketMessage): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;

  try {
    if (!schemaInitialized) await initDatabaseSchema();

    await sql.begin(async (tx) => {
      await tx`
        INSERT INTO app_ticket_messages (
          id, ticket_id, sender_type, sender_name, sender_email,
          message, attachments, is_internal, created_at
        ) VALUES (
          ${msg.id},
          ${msg.ticketId},
          ${msg.senderType},
          ${msg.senderName},
          ${msg.senderEmail || null},
          ${msg.message},
          ${JSON.stringify(msg.attachments || [])}::jsonb,
          ${Boolean(msg.isInternal)},
          CURRENT_TIMESTAMP
        );
      `;

      await tx`
        UPDATE app_tickets
        SET updated_at = CURRENT_TIMESTAMP
        WHERE id = ${msg.ticketId};
      `;
    });

    return true;
  } catch (error) {
    console.error(`[Neon Postgres] Error adding message to ticket ${msg.ticketId}:`, error);
    return false;
  }
}

/**
 * Retrieves all messages for a ticket thread.
 * When includeInternal is false, hides yellow staff-only notes.
 */
export async function getTicketMessagesFromNeon(
  ticketId: string,
  includeInternal = false
): Promise<TicketMessage[]> {
  const sql = getDb();
  if (!sql) return [];

  try {
    if (!schemaInitialized) await initDatabaseSchema();

    let rows: Record<string, unknown>[];
    if (includeInternal) {
      rows = (await sql`
        SELECT *
        FROM app_ticket_messages
        WHERE ticket_id = ${ticketId}
        ORDER BY created_at ASC;
      `) as Record<string, unknown>[];
    } else {
      rows = (await sql`
        SELECT *
        FROM app_ticket_messages
        WHERE ticket_id = ${ticketId} AND is_internal = FALSE
        ORDER BY created_at ASC;
      `) as Record<string, unknown>[];
    }

    return (rows || []).map((r) => mapMessageRow(r));
  } catch (error) {
    console.error(`[Neon Postgres] Error reading messages for ticket ${ticketId}:`, error);
    return [];
  }
}

/**
 * Computes live KPI metrics for admin tickets dashboard.
 */
export async function getAdminTicketMetricsFromNeon(): Promise<TicketMetrics> {
  const sql = getDb();
  if (!sql) {
    return {
      totalOpen: 0,
      urgentSla: 0,
      inProgress: 0,
      resolvedToday: 0,
      averageCsat: 5.0,
    };
  }

  try {
    if (!schemaInitialized) await initDatabaseSchema();

    const metricsRow = await sql`
      SELECT
        COUNT(CASE WHEN status IN ('OPEN', 'WAITING_CUSTOMER') THEN 1 END)::int as "totalOpen",
        COUNT(CASE WHEN status IN ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER') AND priority = 'URGENT' THEN 1 END)::int as "urgentSla",
        COUNT(CASE WHEN status = 'IN_PROGRESS' THEN 1 END)::int as "inProgress",
        COUNT(CASE WHEN status = 'RESOLVED' AND resolved_at >= CURRENT_DATE THEN 1 END)::int as "resolvedToday",
        ROUND(AVG(customer_rating), 1)::float as "averageCsat"
      FROM app_tickets;
    `;

    if (metricsRow && metricsRow.length > 0) {
      const row = metricsRow[0];
      return {
        totalOpen: Number(row.totalOpen || 0),
        urgentSla: Number(row.urgentSla || 0),
        inProgress: Number(row.inProgress || 0),
        resolvedToday: Number(row.resolvedToday || 0),
        averageCsat: Number(row.averageCsat || 4.9),
      };
    }

    return { totalOpen: 0, urgentSla: 0, inProgress: 0, resolvedToday: 0, averageCsat: 5.0 };
  } catch (error) {
    console.error('[Neon Postgres] Error computing ticket metrics:', error);
    return { totalOpen: 0, urgentSla: 0, inProgress: 0, resolvedToday: 0, averageCsat: 5.0 };
  }
}

/**
 * Retrieves all previous orders for a customer by their email address.
 */
export async function getUserOrdersFromNeon(email: string): Promise<Array<{
  id: string;
  userEmail: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  shiprocketOrderId?: string;
  awbCode?: string;
  courierName?: string;
  pickupStatus?: string;
  labelUrl?: string;
  shippingCharge?: number;
  discountAmount?: number;
  couponCode?: string;
  status: string;
  items: unknown[];
  shippingAddress: Record<string, unknown>;
  totalAmount: number;
  deliveredAt?: string;
  createdAt: string;
}>> {
  const sql = getDb();
  if (!sql) return [];

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const normalized = email.toLowerCase().trim();

    const rows = await sql`
      SELECT
        id,
        user_email as "userEmail",
        razorpay_order_id as "razorpayOrderId",
        razorpay_payment_id as "razorpayPaymentId",
        shiprocket_order_id as "shiprocketOrderId",
        awb_code as "awbCode",
        courier_name as "courierName",
        pickup_status as "pickupStatus",
        label_url as "labelUrl",
        shipping_charge as "shippingCharge",
        discount_amount as "discountAmount",
        coupon_code as "couponCode",
        status,
        items,
        shipping_address as "shippingAddress",
        total_amount as "totalAmount",
        delivered_at as "deliveredAt",
        created_at as "createdAt"
      FROM app_orders
      WHERE LOWER(user_email) = ${normalized}
      ORDER BY created_at DESC;
    `;

    return (rows || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      userEmail: String(r.userEmail || ''),
      razorpayOrderId: r.razorpayOrderId ? String(r.razorpayOrderId) : undefined,
      razorpayPaymentId: r.razorpayPaymentId ? String(r.razorpayPaymentId) : undefined,
      shiprocketOrderId: r.shiprocketOrderId ? String(r.shiprocketOrderId) : undefined,
      awbCode: r.awbCode ? String(r.awbCode) : undefined,
      courierName: r.courierName ? String(r.courierName) : undefined,
      pickupStatus: r.pickupStatus ? String(r.pickupStatus) : undefined,
      labelUrl: r.labelUrl ? String(r.labelUrl) : undefined,
      shippingCharge: r.shippingCharge != null ? Number(r.shippingCharge) : undefined,
      discountAmount: r.discountAmount != null ? Number(r.discountAmount) : undefined,
      couponCode: r.couponCode ? String(r.couponCode) : undefined,
      status: String(r.status || 'PENDING'),
      items: parseJsonField<unknown[]>(r.items, []),
      shippingAddress: parseJsonField<Record<string, unknown>>(r.shippingAddress, {}),
      totalAmount: Number(r.totalAmount || 0),
      createdAt: r.createdAt ? new Date(r.createdAt as string).toISOString() : new Date().toISOString(),
    }));
  } catch (error) {
    console.error(`[Neon Postgres] Error reading user orders for ${email}:`, error);
    return [];
  }
}

/**
 * Updates a user's role in Neon Postgres.
 */
export async function updateUserRoleInNeon(
  email: string,
  targetRole: UserRole
): Promise<boolean> {
  const sql = getDb();
  if (!sql) return false;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const normalizedEmail = email.toLowerCase().trim();
    const rows = await sql`
      UPDATE app_users
      SET role = ${targetRole}
      WHERE LOWER(email) = ${normalizedEmail}
      RETURNING id;
    `;
    return Boolean(rows && rows.length > 0);
  } catch (error) {
    console.error('[Neon Postgres] Error updating user role:', error);
    return false;
  }
}

// ─── COMMERCE AUTOMATIONS: REVIEW NUDGES & ABANDONED CARTS ───────────────────

interface LocalAbandonedCartRecord {
  id: string;
  email: string;
  customerName?: string;
  phone?: string;
  items: unknown[];
  totalAmount: number;
  recoveryEmailSent: boolean;
  recovered: boolean;
  createdAt: string;
}

const localAbandonedCarts = new Map<string, LocalAbandonedCartRecord>();

/**
 * Marks an order as delivered with a delivered_at timestamp.
 */
export async function markOrderDelivered(orderIdOrAwb: string): Promise<boolean> {
  const local =
    localOrders.get(orderIdOrAwb) ||
    Array.from(localOrders.values()).find(
      (o) => o.razorpayOrderId === orderIdOrAwb || o.awbCode === orderIdOrAwb
    );
  if (local) {
    local.status = 'DELIVERED';
    local.deliveredAt = new Date().toISOString();
  }

  const sql = getDb();
  if (!sql) return process.env.NODE_ENV !== 'production';

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql`
      UPDATE app_orders
      SET 
        status = 'DELIVERED',
        delivered_at = COALESCE(delivered_at, CURRENT_TIMESTAMP),
        tracking_synced_at = CURRENT_TIMESTAMP
      WHERE id = ${orderIdOrAwb} 
         OR awb_code = ${orderIdOrAwb} 
         OR razorpay_order_id = ${orderIdOrAwb}
         OR shiprocket_order_id = ${orderIdOrAwb};
    `;
    return true;
  } catch (error) {
    console.error(`[Neon Postgres] Error marking order delivered ${orderIdOrAwb}:`, error);
    return false;
  }
}

/**
 * Retrieves orders delivered between 3 and 7 days ago that have not received a review nudge email.
 */
export async function getOrdersPendingReviewNudge(): Promise<
  Array<{
    id: string;
    userEmail: string;
    customerName?: string;
    items: Array<{ id?: string; title?: string; name?: string; image?: string; slug?: string }>;
    deliveredAt: string;
  }>
> {
  const sql = getDb();
  if (!sql) return [];

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = (await sql`
      SELECT 
        id, 
        user_email as "userEmail", 
        shipping_address as "shippingAddress", 
        items, 
        delivered_at as "deliveredAt"
      FROM app_orders
      WHERE status = 'DELIVERED'
        AND delivered_at <= NOW() - INTERVAL '3 days'
        AND delivered_at >= NOW() - INTERVAL '14 days'
        AND (review_email_sent IS FALSE OR review_email_sent IS NULL)
        AND user_email IS NOT NULL
      LIMIT 50;
    `) as Record<string, unknown>[];

    return (rows || []).map((r) => {
      const addr = parseJsonField<Record<string, string>>(r.shippingAddress, {});
      return {
        id: String(r.id),
        userEmail: String(r.userEmail),
        customerName: addr.customerName || addr.name || undefined,
        items: parseJsonField<Array<{ id?: string; title?: string; name?: string; image?: string; slug?: string }>>(r.items, []),
        deliveredAt: r.deliveredAt ? new Date(r.deliveredAt as string).toISOString() : new Date().toISOString(),
      };
    });
  } catch (error) {
    console.error('[Neon Postgres] Error fetching orders pending review nudge:', error);
    return [];
  }
}

/**
 * Marks review_email_sent = TRUE on an order.
 */
export async function markReviewEmailSent(orderId: string): Promise<boolean> {
  const local = localOrders.get(orderId);
  if (local) {
    local.reviewEmailSent = true;
  }

  const sql = getDb();
  if (!sql) return false;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql`
      UPDATE app_orders
      SET review_email_sent = TRUE
      WHERE id = ${orderId};
    `;
    return true;
  } catch (error) {
    console.error(`[Neon Postgres] Error marking review email sent for order ${orderId}:`, error);
    return false;
  }
}

/**
 * Captures or updates a shopper's checkout intent for abandoned cart recovery.
 */
export async function upsertAbandonedCheckout(checkout: {
  id?: string;
  email: string;
  customerName?: string;
  phone?: string;
  items: unknown[];
  totalAmount: number;
}): Promise<string> {
  const normalizedEmail = checkout.email.toLowerCase().trim();
  const existingLocal = checkout.id
    ? localAbandonedCarts.get(checkout.id)
    : Array.from(localAbandonedCarts.values()).find(
      (c) => c.email === normalizedEmail && !c.recovered
    );
  const id =
    checkout.id ||
    existingLocal?.id ||
    `cart_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

  // In-memory resilient cache
  localAbandonedCarts.set(id, {
    id,
    email: normalizedEmail,
    customerName: checkout.customerName,
    phone: checkout.phone,
    items: checkout.items || [],
    totalAmount: checkout.totalAmount || 0,
    recoveryEmailSent: existingLocal?.recoveryEmailSent || false,
    recovered: false,
    createdAt: existingLocal?.createdAt || new Date().toISOString(),
  });

  const sql = getDb();
  if (!sql) return id;

  try {
    if (!schemaInitialized) await initDatabaseSchema();

    // Reuse active unrecovered cart for the same email to avoid duplicate rows on keystrokes
    if (!checkout.id) {
      const existingRows = await sql`
        SELECT id FROM app_abandoned_checkouts
        WHERE LOWER(email) = ${normalizedEmail} AND recovered = FALSE
        ORDER BY updated_at DESC
        LIMIT 1;
      `;
      if (existingRows && existingRows.length > 0) {
        const existingId = String(existingRows[0].id);
        await sql`
          UPDATE app_abandoned_checkouts
          SET
            customer_name = COALESCE(${checkout.customerName || null}, customer_name),
            phone = COALESCE(${checkout.phone || null}, phone),
            items = ${JSON.stringify(checkout.items || [])}::jsonb,
            total_amount = ${checkout.totalAmount || 0},
            updated_at = CURRENT_TIMESTAMP
          WHERE id = ${existingId};
        `;
        return existingId;
      }
    }

    await sql`
      INSERT INTO app_abandoned_checkouts (
        id, email, customer_name, phone, items, total_amount, recovery_email_sent, recovered, created_at, updated_at
      ) VALUES (
        ${id},
        ${normalizedEmail},
        ${checkout.customerName || null},
        ${checkout.phone || null},
        ${JSON.stringify(checkout.items || [])}::jsonb,
        ${checkout.totalAmount || 0},
        FALSE,
        FALSE,
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP
      )
      ON CONFLICT (id) DO UPDATE SET
        customer_name = COALESCE(EXCLUDED.customer_name, app_abandoned_checkouts.customer_name),
        phone = COALESCE(EXCLUDED.phone, app_abandoned_checkouts.phone),
        items = EXCLUDED.items,
        total_amount = EXCLUDED.total_amount,
        updated_at = CURRENT_TIMESTAMP;
    `;
    return id;
  } catch (error) {
    console.error('[Neon Postgres] Error upserting abandoned checkout:', error);
    return id;
  }
}

/**
 * Marks all abandoned carts for an email as recovered once a payment succeeds.
 */
export async function markCheckoutRecovered(email: string): Promise<boolean> {
  const normalizedEmail = email.toLowerCase().trim();

  // Update in-memory cache
  for (const cart of localAbandonedCarts.values()) {
    if (cart.email.toLowerCase().trim() === normalizedEmail) {
      cart.recovered = true;
    }
  }

  const sql = getDb();
  if (!sql) return process.env.NODE_ENV !== 'production';

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql`
      UPDATE app_abandoned_checkouts
      SET recovered = TRUE, updated_at = CURRENT_TIMESTAMP
      WHERE LOWER(email) = ${normalizedEmail};
    `;
    return true;
  } catch (error) {
    console.error(`[Neon Postgres] Error marking checkout recovered for ${email}:`, error);
    return false;
  }
}

/**
 * Retrieves abandoned checkouts created between 2 and 24 hours ago that have not been recovered or pinged.
 */
export async function getPendingAbandonedCarts(): Promise<
  Array<{
    id: string;
    email: string;
    customerName?: string;
    phone?: string;
    items: Array<{ id?: string; title: string; price: number; quantity?: number; size?: string; color?: string; image?: string }>;
    totalAmount: number;
    createdAt: string;
  }>
> {
  const sql = getDb();
  if (!sql) return [];

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = (await sql`
      SELECT 
        id, 
        email, 
        customer_name as "customerName", 
        phone, 
        items, 
        total_amount as "totalAmount", 
        created_at as "createdAt"
      FROM app_abandoned_checkouts
      WHERE created_at <= NOW() - INTERVAL '2 hours'
        AND created_at >= NOW() - INTERVAL '48 hours'
        AND recovery_email_sent IS FALSE
        AND recovered IS FALSE
      ORDER BY created_at DESC
      LIMIT 50;
    `) as Record<string, unknown>[];

    return (rows || []).map((r: Record<string, unknown>) => ({
      id: String(r.id),
      email: String(r.email),
      customerName: r.customerName ? String(r.customerName) : undefined,
      phone: r.phone ? String(r.phone) : undefined,
      items: parseJsonField<Array<{ id?: string; title: string; price: number; quantity?: number; size?: string; color?: string; image?: string }>>(r.items, []),
      totalAmount: Number(r.totalAmount || 0),
      createdAt: r.createdAt ? new Date(r.createdAt as string).toISOString() : new Date().toISOString(),
    }));
  } catch (error) {
    console.error('[Neon Postgres] Error fetching pending abandoned carts:', error);
    return [];
  }
}

/**
 * Marks an abandoned cart as having received its recovery email.
 */
export async function markAbandonedCartEmailSent(id: string): Promise<boolean> {
  const local = localAbandonedCarts.get(id);
  if (local) {
    local.recoveryEmailSent = true;
  }

  const sql = getDb();
  if (!sql) return process.env.NODE_ENV !== 'production';

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql`
      UPDATE app_abandoned_checkouts
      SET recovery_email_sent = TRUE, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${id};
    `;
    return true;
  } catch (error) {
    console.error(`[Neon Postgres] Error marking recovery email sent for cart ${id}:`, error);
    return false;
  }
}

/**
 * Retrieves an abandoned checkout record by ID to restore cart in storefront.
 */
export async function getAbandonedCartById(id: string): Promise<{
  id: string;
  email: string;
  customerName?: string;
  phone?: string;
  items: unknown[];
  totalAmount: number;
} | null> {
  const local = localAbandonedCarts.get(id);

  const sql = getDb();
  if (!sql) {
    return local
      ? {
        id: local.id,
        email: local.email,
        customerName: local.customerName,
        phone: local.phone,
        items: local.items,
        totalAmount: local.totalAmount,
      }
      : null;
  }

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      SELECT 
        id, 
        email, 
        customer_name as "customerName", 
        phone, 
        items, 
        total_amount as "totalAmount"
      FROM app_abandoned_checkouts
      WHERE id = ${id}
      LIMIT 1;
    `;
    if (rows && rows.length > 0) {
      const r = rows[0];
      return {
        id: String(r.id),
        email: String(r.email),
        customerName: r.customerName ? String(r.customerName) : undefined,
        phone: r.phone ? String(r.phone) : undefined,
        items: parseJsonField<unknown[]>(r.items, []),
        totalAmount: Number(r.totalAmount || 0),
      };
    }
    return local
      ? {
        id: local.id,
        email: local.email,
        customerName: local.customerName,
        phone: local.phone,
        items: local.items,
        totalAmount: local.totalAmount,
      }
      : null;
  } catch (error) {
    console.error(`[Neon Postgres] Error fetching abandoned cart ${id}:`, error);
    return local
      ? {
        id: local.id,
        email: local.email,
        customerName: local.customerName,
        phone: local.phone,
        items: local.items,
        totalAmount: local.totalAmount,
      }
      : null;
  }
}


// ─── COUPONS, NEWSLETTER & USER PREFERENCES HELPERS ──────────────────────────

export interface CouponRecord {
  id: string;
  code: string;
  discountType: 'PERCENT' | 'FLAT';
  discountValue: number;
  minOrderAmount: number;
  maxDiscountAmount?: number | null;
  usageLimit?: number | null;
  usedCount: number;
  expiresAt?: string | null;
  isActive: boolean;
  description?: string;
  createdAt: string;
}

const localCoupons = new Map<string, CouponRecord>([
  [
    'WELCOME10',
    {
      id: 'cpn_welcome10',
      code: 'WELCOME10',
      discountType: 'PERCENT',
      discountValue: 10,
      minOrderAmount: 0,
      maxDiscountAmount: null,
      usageLimit: null,
      usedCount: 0,
      expiresAt: null,
      isActive: true,
      description: '10% off your first Syndicate drop',
      createdAt: new Date().toISOString(),
    },
  ],
  [
    'DIWALI10',
    {
      id: 'cpn_diwali10',
      code: 'DIWALI10',
      discountType: 'PERCENT',
      discountValue: 10,
      minOrderAmount: 0,
      maxDiscountAmount: null,
      usageLimit: null,
      usedCount: 0,
      expiresAt: null,
      isActive: true,
      description: '10% festive drop discount',
      createdAt: new Date().toISOString(),
    },
  ],
  [
    'CULT15',
    {
      id: 'cpn_cult15',
      code: 'CULT15',
      discountType: 'PERCENT',
      discountValue: 15,
      minOrderAmount: 1999,
      maxDiscountAmount: null,
      usageLimit: null,
      usedCount: 0,
      expiresAt: null,
      isActive: true,
      description: '15% off orders above ₹1,999',
      createdAt: new Date().toISOString(),
    },
  ],
]);

function mapCouponRow(r: Record<string, unknown>): CouponRecord {
  return {
    id: String(r.id),
    code: String(r.code).toUpperCase(),
    discountType: String(r.discount_type || 'PERCENT').toUpperCase() === 'FLAT' ? 'FLAT' : 'PERCENT',
    discountValue: Number(r.discount_value || 0),
    minOrderAmount: Number(r.min_order_amount || 0),
    maxDiscountAmount: r.max_discount_amount != null ? Number(r.max_discount_amount) : null,
    usageLimit: r.usage_limit != null ? Number(r.usage_limit) : null,
    usedCount: Number(r.used_count || 0),
    expiresAt: r.expires_at ? new Date(r.expires_at as string).toISOString() : null,
    isActive: Boolean(r.is_active),
    description: r.description ? String(r.description) : undefined,
    createdAt: r.created_at ? new Date(r.created_at as string).toISOString() : new Date().toISOString(),
  };
}

export async function getCouponsFromNeon(): Promise<CouponRecord[]> {
  const sql = getDb();
  if (!sql) return Array.from(localCoupons.values());

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = (await sql`
      SELECT * FROM app_coupons ORDER BY created_at DESC;
    `) as Record<string, unknown>[];
    return (rows || []).map(mapCouponRow);
  } catch (error) {
    console.error('[Neon Postgres] Error listing coupons:', error);
    return Array.from(localCoupons.values());
  }
}

export async function upsertCouponInNeon(coupon: {
  id?: string;
  code: string;
  discountType: 'PERCENT' | 'FLAT';
  discountValue: number;
  minOrderAmount?: number;
  maxDiscountAmount?: number | null;
  usageLimit?: number | null;
  expiresAt?: string | null;
  isActive?: boolean;
  description?: string;
}): Promise<CouponRecord | null> {
  const normalizedCode = coupon.code.trim().toUpperCase();
  const id = coupon.id || localCoupons.get(normalizedCode)?.id || `cpn_${Date.now().toString(36)}`;
  const record: CouponRecord = {
    id,
    code: normalizedCode,
    discountType: coupon.discountType === 'FLAT' ? 'FLAT' : 'PERCENT',
    discountValue: Number(coupon.discountValue || 0),
    minOrderAmount: Number(coupon.minOrderAmount || 0),
    maxDiscountAmount: coupon.maxDiscountAmount ?? null,
    usageLimit: coupon.usageLimit ?? null,
    usedCount: localCoupons.get(normalizedCode)?.usedCount || 0,
    expiresAt: coupon.expiresAt || null,
    isActive: coupon.isActive !== undefined ? coupon.isActive : true,
    description: coupon.description,
    createdAt: localCoupons.get(normalizedCode)?.createdAt || new Date().toISOString(),
  };
  localCoupons.set(normalizedCode, record);

  const sql = getDb();
  if (!sql) return process.env.NODE_ENV !== 'production' ? record : null;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = (await sql`
      INSERT INTO app_coupons (
        id, code, discount_type, discount_value, min_order_amount,
        max_discount_amount, usage_limit, expires_at, is_active, description, created_at
      ) VALUES (
        ${id},
        ${normalizedCode},
        ${record.discountType},
        ${record.discountValue},
        ${record.minOrderAmount},
        ${record.maxDiscountAmount ?? null},
        ${record.usageLimit ?? null},
        ${record.expiresAt ? new Date(record.expiresAt).toISOString() : null},
        ${record.isActive},
        ${record.description || null},
        CURRENT_TIMESTAMP
      )
      ON CONFLICT (code) DO UPDATE SET
        discount_type = EXCLUDED.discount_type,
        discount_value = EXCLUDED.discount_value,
        min_order_amount = EXCLUDED.min_order_amount,
        max_discount_amount = EXCLUDED.max_discount_amount,
        usage_limit = EXCLUDED.usage_limit,
        expires_at = EXCLUDED.expires_at,
        is_active = EXCLUDED.is_active,
        description = EXCLUDED.description
      RETURNING *;
    `) as Record<string, unknown>[];
    return rows && rows.length > 0 ? mapCouponRow(rows[0]) : record;
  } catch (error) {
    console.error('[Neon Postgres] Error upserting coupon:', error);
    return null;
  }
}

export async function deleteCouponFromNeon(codeOrId: string): Promise<boolean> {
  const upper = codeOrId.trim().toUpperCase();
  localCoupons.delete(upper);
  for (const [k, v] of localCoupons.entries()) {
    if (v.id === codeOrId) localCoupons.delete(k);
  }

  const sql = getDb();
  if (!sql) return process.env.NODE_ENV !== 'production';

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql`
      DELETE FROM app_coupons WHERE id = ${codeOrId} OR UPPER(code) = ${upper};
    `;
    return true;
  } catch (error) {
    console.error('[Neon Postgres] Error deleting coupon:', error);
    return false;
  }
}

export async function validateCouponInNeon(
  rawCode: string,
  subtotal: number
): Promise<{
  valid: boolean;
  code?: string;
  discountType?: 'PERCENT' | 'FLAT';
  discountValue?: number;
  discountAmount?: number;
  minOrderAmount?: number;
  maxDiscountAmount?: number;
  description?: string;
  error?: string;
}> {
  const code = rawCode.trim().toUpperCase();
  if (!code) return { valid: false, error: 'Coupon code is required.' };

  let coupon: CouponRecord | null = null;
  const sql = getDb();

  if (!sql) {
    coupon = localCoupons.get(code) || null;
  } else {
    try {
      if (!schemaInitialized) await initDatabaseSchema();
      const rows = (await sql`
        SELECT * FROM app_coupons WHERE UPPER(code) = ${code} LIMIT 1;
      `) as Record<string, unknown>[];
      if (rows && rows.length > 0) {
        coupon = mapCouponRow(rows[0]);
      }
    } catch (error) {
      console.error('[Neon Postgres] Error validating coupon:', error);
      return { valid: false, error: 'Unable to validate coupon right now. Please try again.' };
    }
  }

  if (!coupon) {
    return { valid: false, error: 'Invalid or unrecognized promo code.' };
  }
  if (!coupon.isActive) {
    return { valid: false, error: 'This promo code is currently inactive.' };
  }
  if (coupon.expiresAt && new Date(coupon.expiresAt).getTime() < Date.now()) {
    return { valid: false, error: 'This promo code has expired.' };
  }
  if (coupon.usageLimit != null && coupon.usedCount >= coupon.usageLimit) {
    return { valid: false, error: 'This promo code has reached its redemption limit.' };
  }
  if (subtotal < coupon.minOrderAmount) {
    return {
      valid: false,
      error: `Minimum order value of ₹${coupon.minOrderAmount.toLocaleString('en-IN')} required for ${coupon.code}.`,
    };
  }

  let discountAmount =
    coupon.discountType === 'PERCENT'
      ? Math.round((subtotal * coupon.discountValue) / 100)
      : Math.round(coupon.discountValue);

  if (coupon.maxDiscountAmount != null && discountAmount > coupon.maxDiscountAmount) {
    discountAmount = Math.round(coupon.maxDiscountAmount);
  }
  if (discountAmount > subtotal) {
    discountAmount = Math.max(0, Math.round(subtotal));
  }

  return {
    valid: true,
    code: coupon.code,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    discountAmount,
    minOrderAmount: coupon.minOrderAmount,
    maxDiscountAmount: coupon.maxDiscountAmount ?? undefined,
    description: coupon.description,
  };
}

export async function incrementCouponUsageInNeon(rawCode: string): Promise<void> {
  const code = rawCode.trim().toUpperCase();
  if (!code) return;
  const local = localCoupons.get(code);
  if (local) local.usedCount += 1;

  const sql = getDb();
  if (!sql) return;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql`
      UPDATE app_coupons
      SET used_count = used_count + 1
      WHERE UPPER(code) = ${code}
        AND is_active = TRUE
        AND (expires_at IS NULL OR expires_at > NOW())
        AND (usage_limit IS NULL OR used_count < usage_limit);
    `;
  } catch (error) {
    console.error(`[Neon Postgres] Error incrementing coupon usage for ${code}:`, error);
  }
}

export async function saveNewsletterSubscriber(email: string): Promise<boolean> {
  const normalized = email.toLowerCase().trim();
  const id = `sub_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
  const sql = getDb();
  if (!sql) return process.env.NODE_ENV !== 'production';

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql`
      INSERT INTO app_newsletter_subscribers (id, email, created_at)
      VALUES (${id}, ${normalized}, CURRENT_TIMESTAMP)
      ON CONFLICT (email) DO NOTHING;
    `;
    return true;
  } catch (error) {
    console.error('[Neon Postgres] Error saving newsletter subscriber:', error);
    return false;
  }
}

export async function getUserNotificationPrefs(
  email: string
): Promise<{ orderUpdates: boolean; newDrops: boolean; promotions: boolean }> {
  const defaults = { orderUpdates: true, newDrops: true, promotions: false };
  const sql = getDb();
  if (!sql) return defaults;

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    const rows = await sql`
      SELECT notification_prefs FROM app_users WHERE LOWER(email) = ${email.toLowerCase().trim()} LIMIT 1;
    `;
    if (rows && rows.length > 0 && rows[0].notification_prefs) {
      return { ...defaults, ...parseJsonField(rows[0].notification_prefs, defaults) };
    }
    return defaults;
  } catch {
    return defaults;
  }
}

export async function updateUserNotificationPrefs(
  email: string,
  prefs: { orderUpdates?: boolean; newDrops?: boolean; promotions?: boolean }
): Promise<boolean> {
  const sql = getDb();
  if (!sql) return process.env.NODE_ENV !== 'production';

  try {
    if (!schemaInitialized) await initDatabaseSchema();
    await sql`
      UPDATE app_users
      SET notification_prefs = ${JSON.stringify(prefs)}::jsonb
      WHERE LOWER(email) = ${email.toLowerCase().trim()};
    `;
    return true;
  } catch (error) {
    console.error('[Neon Postgres] Error updating notification prefs:', error);
    return false;
  }
}

const localRateLimitMap = new Map<string, { count: number; resetAt: number }>();

export function getClientIpFromHeaders(headers: Headers): string {
  const xff = headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim() || 'unknown';
  return headers.get('x-real-ip')?.trim() || 'unknown';
}

/**
 * Postgres-backed sliding/fixed window rate limiter with bounded in-memory fallback.
 */
export async function checkRateLimit(
  key: string,
  maxAttempts: number,
  windowSeconds: number
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const cleanKey = key.slice(0, 180);
  const now = Date.now();
  const sql = getDb();

  if (sql) {
    try {
      if (!schemaInitialized) await initDatabaseSchema();
      const rows = await sql`
        INSERT INTO app_rate_limits (key, count, reset_at)
        VALUES (${cleanKey}, 1, NOW() + (${windowSeconds} * INTERVAL '1 second'))
        ON CONFLICT (key) DO UPDATE SET
          count = CASE
            WHEN app_rate_limits.reset_at <= NOW() THEN 1
            ELSE app_rate_limits.count + 1
          END,
          reset_at = CASE
            WHEN app_rate_limits.reset_at <= NOW() THEN NOW() + (${windowSeconds} * INTERVAL '1 second')
            ELSE app_rate_limits.reset_at
          END
        RETURNING count, GREATEST(1, CEIL(EXTRACT(EPOCH FROM (reset_at - NOW()))))::int as "retryAfterSeconds";
      `;
      const row = rows?.[0] as { count: number; retryAfterSeconds: number } | undefined;
      if (row) {
        return {
          allowed: Number(row.count) <= maxAttempts,
          retryAfterSeconds: Number(row.retryAfterSeconds || windowSeconds),
        };
      }
    } catch (err) {
      console.warn('[RateLimit] Falling back to in-memory limiter:', err);
    }
  }

  if (localRateLimitMap.size > 5000) {
    for (const [k, v] of localRateLimitMap.entries()) {
      if (v.resetAt <= now) localRateLimitMap.delete(k);
    }
  }

  const existing = localRateLimitMap.get(cleanKey);
  if (!existing || existing.resetAt <= now) {
    localRateLimitMap.set(cleanKey, { count: 1, resetAt: now + windowSeconds * 1000 });
    return { allowed: true, retryAfterSeconds: windowSeconds };
  }
  existing.count += 1;
  return {
    allowed: existing.count <= maxAttempts,
    retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
}
