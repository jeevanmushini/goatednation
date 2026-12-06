/**
 * GOATED NATION × SHIPROCKET — Industry-Grade Integration Layer
 * ============================================================
 * Full-featured shipping service with:
 *   - JWT authentication with 8-day TTL caching & auto re-auth
 *   - Serviceability check with courier recommendation
 *   - Order creation (B2C adhoc)
 *   - Shipment rate calculation before order
 *   - AWB generation & assignment
 *   - Real-time shipment tracking
 *   - Order cancellation
 *   - Manifest generation (pickup scheduling)
 *   - Shipping label / waybill URL retrieval
 *   - NDR (Non-Delivery Report) fetch & retry
 *   - Webhook event signature verification
 *   - Graceful mock fallbacks for dev/sandbox mode
 *
 * Environment variables required (set in .env.local):
 *   SHIPROCKET_EMAIL          — Account login email
 *   SHIPROCKET_PASSWORD       — Account login password
 *   SHIPROCKET_PICKUP_PINCODE — Warehouse pickup pincode (default: 400001)
 *   SHIPROCKET_WEBHOOK_SECRET — Secret for webhook HMAC verification (optional)
 */

import {
  ServiceabilityResponse,
  ShippingOrderPayload,
  TrackingResponse,
  CourierServiceability,
} from '../types/shipping';
import { getSettingFromNeon, saveSettingToNeon } from './db/neon';

// ─── Constants ────────────────────────────────────────────────────────────────

const BASE = 'https://apiv2.shiprocket.in/v1/external';
const SHIPROCKET_TOKEN_SETTING_KEY = 'shiprocket_auth_token';
const SHIPROCKET_EXPIRY_SETTING_KEY = 'shiprocket_token_expiry';
const REQUEST_TIMEOUT_MS = 15000;

export function getPickupPincode(): string {
  return (
    process.env.PRIVATE_SHIPROCKET_PICKUP_PINCODE ||
    process.env.NEXT_PUBLIC_SHIPROCKET_PICKUP_PINCODE ||
    process.env.SHIPROCKET_PICKUP_PINCODE ||
    '560054'
  );
}

/**
 * Computes consistent parcel weight (kg) and dimensions (cm) from order items.
 */
export function computePackageSpecs(
  items: Array<{ units?: number; quantity?: number }>,
  weightOverride?: number,
  dimensionsOverride?: { length: number; breadth: number; height: number }
): { weight: number; length: number; breadth: number; height: number } {
  const totalUnits = Math.max(
    1,
    (items || []).reduce((sum, item) => sum + Math.max(1, Number(item.units ?? item.quantity ?? 1)), 0)
  );
  const weight =
    weightOverride && weightOverride > 0
      ? Number(weightOverride)
      : Math.max(0.5, Number((0.45 * totalUnits).toFixed(2)));
  return {
    weight,
    length: dimensionsOverride?.length || 25,
    breadth: dimensionsOverride?.breadth || 20,
    height: dimensionsOverride?.height || Math.min(35, 5 * totalUnits),
  };
}

// ─── Token Cache ──────────────────────────────────────────────────────────────

let cachedToken: string | null = null;
let tokenExpiryTime = 0;
let authPromise: Promise<string | null> | null = null;

// ─── Error Classes ────────────────────────────────────────────────────────────

export class ShiprocketAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ShiprocketAuthError';
  }
}

export class ShiprocketAPIError extends Error {
  constructor(
    message: string,
    public statusCode: number,
    public responseBody?: unknown
  ) {
    super(message);
    this.name = 'ShiprocketAPIError';
  }
}

// ─── Type Definitions ─────────────────────────────────────────────────────────

export interface ShipmentRate {
  courierCompanyId: number;
  courierName: string;
  rate: number;
  codCharges: number;
  freightCharge: number;
  estimatedDeliveryDays: string;
  codAvailable: boolean;
  rating: number;
  isRecommended: boolean;
}

export interface ShipmentRatesResponse {
  success: boolean;
  rates: ShipmentRate[];
  error?: string;
}

export interface CreateOrderResponse {
  success: boolean;
  orderId?: number;
  shipmentId?: number;
  awbCode?: string;
  courierName?: string;
  status?: string;
  labelUrl?: string;
  packageWeight?: number;
  error?: string;
}

export interface PickupResponse {
  success: boolean;
  pickupId?: number;
  pickupScheduledDate?: string;
  courierName?: string;
  status?: string;
  error?: string;
}

export interface ManifestResponse {
  success: boolean;
  manifestUrl?: string;
  pickupDate?: string;
  error?: string;
}

export interface LabelResponse {
  success: boolean;
  labelUrl?: string;
  error?: string;
}

export interface CancelOrderResponse {
  success: boolean;
  message: string;
  error?: string;
}

export interface NDRDetails {
  awbCode: string;
  orderId: string;
  ndrReason: string;
  attempts: number;
  lastAttemptDate: string;
  customerPhone: string;
  rescheduledDate?: string;
  status: 'PENDING' | 'RESCHEDULED' | 'RETURNED';
}

export interface NDRResponse {
  success: boolean;
  ndrs: NDRDetails[];
  error?: string;
}

export interface ConnectionTestResponse {
  connected: boolean;
  email?: string;
  companyName?: string;
  plan?: string;
  error?: string;
}

// ─── Authentication ───────────────────────────────────────────────────────────

/**
 * Authenticates with Shiprocket and returns a Bearer token.
 * Tokens are cached for 8 days (Shiprocket tokens are valid for 10 days) in memory and Neon app_settings.
 * Concurrent requests share a singleflight login promise to prevent duplicate auth calls.
 * Returns null when no credentials are configured (dev mode).
 */
export async function getShiprocketToken(skipDbCache = false): Promise<string | null> {
  const email = process.env.SHIPROCKET_EMAIL;
  const password = process.env.SHIPROCKET_PASSWORD;

  if (!email || !password) return null;

  const now = Date.now();
  if (!skipDbCache && cachedToken && now < tokenExpiryTime) return cachedToken;

  if (authPromise) {
    return authPromise;
  }

  authPromise = (async () => {
    try {
      // Check persisted token in Postgres across cold starts / multiple workers
      if (!skipDbCache) {
        try {
          const [persistedToken, persistedExpiry] = await Promise.all([
            getSettingFromNeon(SHIPROCKET_TOKEN_SETTING_KEY),
            getSettingFromNeon(SHIPROCKET_EXPIRY_SETTING_KEY),
          ]);
          const expiryMs = persistedExpiry ? Number(persistedExpiry) : 0;
          if (persistedToken && Number.isFinite(expiryMs) && Date.now() < expiryMs) {
            cachedToken = persistedToken;
            tokenExpiryTime = expiryMs;
            return cachedToken;
          }
        } catch {
          // DB unavailable in offline tests — continue to login
        }
      }

      const res = await fetch(`${BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      const data = await res.json();

      if (!res.ok || !data?.token) {
        console.error('[Shiprocket] Login failed with status:', res.status);
        cachedToken = null;
        tokenExpiryTime = 0;
        return null;
      }

      const issuedExpiry = Date.now() + 8 * 24 * 60 * 60 * 1000;
      cachedToken = data.token;
      tokenExpiryTime = issuedExpiry;

      // Persist asynchronously without failing the auth flow
      Promise.all([
        saveSettingToNeon(SHIPROCKET_TOKEN_SETTING_KEY, String(data.token)),
        saveSettingToNeon(SHIPROCKET_EXPIRY_SETTING_KEY, String(issuedExpiry)),
      ]).catch(() => {});

      return cachedToken;
    } catch (error) {
      console.error('[Shiprocket] Auth network error:', error);
      return null;
    } finally {
      authPromise = null;
    }
  })();

  return authPromise;
}

/**
 * Invalidates the cached token (call when receiving 401 from any endpoint).
 */
export async function invalidateToken(): Promise<void> {
  cachedToken = null;
  tokenExpiryTime = 0;
  await Promise.all([
    saveSettingToNeon(SHIPROCKET_TOKEN_SETTING_KEY, ''),
    saveSettingToNeon(SHIPROCKET_EXPIRY_SETTING_KEY, '0'),
  ]).catch(() => {});
}

/**
 * Makes an authenticated request with timeout guard; retries once on 401 by refreshing the token.
 */
async function shiprocketFetch(
  url: string,
  options: RequestInit = {}
): Promise<Response> {
  let token = await getShiprocketToken();
  if (!token) throw new ShiprocketAuthError('No Shiprocket credentials configured.');

  const makeRequest = (t: string) =>
    fetch(url, {
      ...options,
      signal: options.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${t}`,
        ...options.headers,
      },
    });

  let res = await makeRequest(token);

  // Auto re-auth on 401
  if (res.status === 401) {
    await invalidateToken();
    token = await getShiprocketToken(true);
    if (!token) throw new ShiprocketAuthError('Re-authentication failed.');
    res = await makeRequest(token);
  }

  return res;
}

// ─── Test Connection ──────────────────────────────────────────────────────────

let cachedPickupLocation: { location: string; pincode: string; fetchedAt: number } | null = null;

export async function getActivePickupLocation(): Promise<{ location: string; pincode: string }> {
  const envLocation = process.env.SHIPROCKET_PICKUP_LOCATION?.trim();
  const envPincode = getPickupPincode();
  if (envLocation) {
    return { location: envLocation, pincode: envPincode };
  }

  if (cachedPickupLocation && Date.now() - cachedPickupLocation.fetchedAt < 60 * 60 * 1000) {
    return { location: cachedPickupLocation.location, pincode: cachedPickupLocation.pincode };
  }

  try {
    const token = await getShiprocketToken();
    if (token) {
      const res = await shiprocketFetch(`${BASE}/settings/company/pickup`);
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        const addresses = (data?.data?.shipping_address || []) as Array<{
          pickup_location?: string;
          pin_code?: string;
          status?: number;
          is_primary?: number;
          is_primary_location?: number;
        }>;
        const picked =
          addresses.find((a) => (a.is_primary_location === 1 || a.is_primary === 1) && a.pickup_location) ||
          addresses.find((a) => a.status === 2 && a.pickup_location) ||
          addresses.find((a) => a.pickup_location);
        if (picked?.pickup_location) {
          cachedPickupLocation = {
            location: picked.pickup_location,
            pincode: picked.pin_code || envPincode,
            fetchedAt: Date.now(),
          };
          return { location: cachedPickupLocation.location, pincode: cachedPickupLocation.pincode };
        }
      }
    }
  } catch {
    // Fall back to Primary
  }

  return { location: 'Primary', pincode: envPincode };
}

/**
 * Tests the Shiprocket API connection and returns account info.
 */
export async function testShiprocketConnection(): Promise<ConnectionTestResponse> {
  try {
    const token = await getShiprocketToken();
    if (!token) {
      return {
        connected: false,
        error: 'No credentials configured or login failed. Set SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD in .env.local',
      };
    }

    const pickup = await getActivePickupLocation();
    const pickupPincode = pickup.pincode || getPickupPincode();
    try {
      const res = await shiprocketFetch(
        `${BASE}/courier/serviceability/?pickup_postcode=${pickupPincode}&delivery_postcode=110001&weight=0.5&cod=1`
      );
      if (res.ok) {
        return {
          connected: true,
          email: process.env.SHIPROCKET_EMAIL || 'jeevanmushini43@gmail.com',
          companyName: `GOATED NATION (${pickup.location} • ${pickupPincode})`,
          plan: 'Shiprocket Enterprise / B2C API',
        };
      }
      const errData = await res.json().catch(() => ({}));
      return {
        connected: false,
        error: (errData as { message?: string }).message || `Shiprocket API returned HTTP ${res.status}`,
      };
    } catch (probeErr) {
      return {
        connected: false,
        error: probeErr instanceof Error ? probeErr.message : 'Shiprocket API health probe failed',
      };
    }
  } catch (error) {
    return { connected: false, error: String(error) };
  }
}

// ─── Serviceability ───────────────────────────────────────────────────────────

/**
 * Check courier serviceability and delivery estimates for a destination pincode.
 */
export async function checkPincodeServiceability(
  deliveryPincode: string,
  pickupPincode = process.env.PRIVATE_SHIPROCKET_PICKUP_PINCODE ||
    process.env.NEXT_PUBLIC_SHIPROCKET_PICKUP_PINCODE ||
    process.env.SHIPROCKET_PICKUP_PINCODE ||
    '560054',
  cod = 1,
  weight = '0.5'
): Promise<ServiceabilityResponse> {
  const token = await getShiprocketToken();

  if (token) {
    try {
      const url = `${BASE}/courier/serviceability/?pickup_postcode=${pickupPincode}&delivery_postcode=${deliveryPincode}&cod=${cod}&weight=${weight}`;
      const res = await shiprocketFetch(url);

      if (res.ok) {
        const data = await res.json();
        const availableCouriers: CourierServiceability[] = (
          data.data?.available_courier_companies || []
        ).map((c: { courier_company_id: number; courier_name: string; rate: number; etd: string; cod: number; rating: number }) => ({
          courierCompanyId: c.courier_company_id,
          courierName: c.courier_name,
          rate: Math.round(c.rate),
          estimatedDeliveryDays: c.etd,
          codAvailable: c.cod === 1,
          rating: c.rating || 4.5,
        }));

        return {
          success: true,
          pincode: deliveryPincode,
          isServiceable: availableCouriers.length > 0,
          recommendedCourier: availableCouriers[0],
          availableCouriers,
        };
      }
    } catch (err) {
      console.warn('[Shiprocket] Serviceability live call failed, using mock:', err);
    }
  }

  // ── Mock Fallback ──
  if (!/^[1-9][0-9]{5}$/.test(deliveryPincode)) {
    return {
      success: false,
      pincode: deliveryPincode,
      isServiceable: false,
      availableCouriers: [],
      error: 'Please enter a valid 6-digit Indian pincode',
    };
  }

  const mockCouriers: CourierServiceability[] = [
    { courierCompanyId: 1, courierName: 'Bluedart Express Air', rate: 90, estimatedDeliveryDays: '2 - 3 Days', codAvailable: true, rating: 4.8 },
    { courierCompanyId: 2, courierName: 'Delhivery Surface Premium', rate: 65, estimatedDeliveryDays: '3 - 4 Days', codAvailable: true, rating: 4.6 },
    { courierCompanyId: 3, courierName: 'Shadowfax E-Commerce', rate: 55, estimatedDeliveryDays: '4 - 5 Days', codAvailable: true, rating: 4.3 },
  ];

  return {
    success: true,
    pincode: deliveryPincode,
    isServiceable: true,
    city: getCityFromPincode(deliveryPincode),
    state: getStateFromPincode(deliveryPincode),
    recommendedCourier: mockCouriers[0],
    availableCouriers: mockCouriers,
  };
}

// ─── Rate Calculation ─────────────────────────────────────────────────────────

/**
 * Fetch shipping rates for a given route and package weight before creating an order.
 */
export async function getShipmentRates(
  deliveryPincode: string,
  pickupPincode = process.env.PRIVATE_SHIPROCKET_PICKUP_PINCODE ||
    process.env.NEXT_PUBLIC_SHIPROCKET_PICKUP_PINCODE ||
    process.env.SHIPROCKET_PICKUP_PINCODE ||
    '560054',
  weight = 0.5,
  cod = 1
): Promise<ShipmentRatesResponse> {
  const token = await getShiprocketToken();

  if (token) {
    try {
      const url = `${BASE}/courier/serviceability/?pickup_postcode=${pickupPincode}&delivery_postcode=${deliveryPincode}&weight=${weight}&cod=${cod}`;
      const res = await shiprocketFetch(url);

      if (res.ok) {
        const data = await res.json();
        const rates: ShipmentRate[] = (data.data?.available_courier_companies || []).map(
          (c: { courier_company_id: number; courier_name: string; rate: number; cod_charges?: number; freight_charge?: number; etd: string; cod: number; rating: number }, idx: number) => ({
            courierCompanyId: c.courier_company_id,
            courierName: c.courier_name,
            rate: Math.round(c.rate),
            codCharges: c.cod_charges || 0,
            freightCharge: c.freight_charge || Math.round(c.rate),
            estimatedDeliveryDays: c.etd,
            codAvailable: c.cod === 1,
            rating: c.rating || 4.5,
            isRecommended: idx === 0,
          })
        );
        return { success: true, rates };
      }
    } catch (err) {
      console.warn('[Shiprocket] Rate fetch failed, using mock:', err);
    }
  }

  // ── Mock Fallback ──
  return {
    success: true,
    rates: [
      { courierCompanyId: 1, courierName: 'Bluedart Express Air', rate: 90, codCharges: 25, freightCharge: 90, estimatedDeliveryDays: '2 - 3 Days', codAvailable: true, rating: 4.8, isRecommended: true },
      { courierCompanyId: 2, courierName: 'Delhivery Surface', rate: 65, codCharges: 20, freightCharge: 65, estimatedDeliveryDays: '3 - 4 Days', codAvailable: true, rating: 4.6, isRecommended: false },
      { courierCompanyId: 3, courierName: 'Shadowfax', rate: 55, codCharges: 15, freightCharge: 55, estimatedDeliveryDays: '4 - 5 Days', codAvailable: true, rating: 4.3, isRecommended: false },
    ],
  };
}

// ─── Order Creation ───────────────────────────────────────────────────────────

/**
 * Create a Shiprocket order and generate a shipment.
 */
export async function createShiprocketOrder(
  payload: ShippingOrderPayload
): Promise<CreateOrderResponse> {
  // Sanitize 10-digit Indian mobile number & validate pincode/state (SHIP-05)
  const sanitizedPhone = (payload.phone || '').replace(/\D/g, '').slice(-10);
  const sanitizedPincode = (payload.pincode || '').replace(/\D/g, '').slice(0, 6);

  if (sanitizedPhone.length !== 10) {
    return { success: false, error: 'Valid 10-digit Indian mobile number is required for Shiprocket.' };
  }
  if (sanitizedPincode.length !== 6) {
    return { success: false, error: 'Valid 6-digit PIN code is required for Shiprocket.' };
  }
  if (!payload.state?.trim() || !payload.address?.trim() || !payload.city?.trim()) {
    return { success: false, error: 'Complete street address, city, and state are required.' };
  }

  const token = await getShiprocketToken();

  if (token) {
    try {
      const specs = computePackageSpecs(payload.items, payload.weight, payload.dimensions);
      const pickup = await getActivePickupLocation();
      const orderDate = new Date().toISOString().replace('T', ' ').substring(0, 19);
      const normalizedItems = payload.items.map((i) => ({
        name: i.name || 'Syndicate Garment',
        sku: i.sku || 'GN-SKU',
        units: Math.max(1, Math.floor(Number(i.units || 1))),
        selling_price: Math.max(1, Number(i.sellingPrice || 1)),
      }));
      const itemsSum = normalizedItems.reduce((s, it) => s + it.selling_price * it.units, 0);
      const shippingCharges = Math.max(0, Number(payload.shippingCharge || 0));
      const subTotal = Math.max(itemsSum, Math.max(1, Number(payload.subtotal || 0)));
      const totalDiscount = Math.min(
        Math.max(0, subTotal + shippingCharges - 1),
        Math.max(0, Number(payload.discount || 0))
      );

      const shiprocketPayload = {
        order_id: payload.orderId,
        order_date: orderDate,
        pickup_location: pickup.location,
        billing_customer_name: payload.customerName,
        billing_last_name: '',
        billing_address: payload.address,
        billing_city: payload.city,
        billing_pincode: sanitizedPincode,
        billing_state: payload.state,
        billing_country: 'India',
        billing_email: payload.email,
        billing_phone: sanitizedPhone,
        shipping_is_billing: true,
        order_items: normalizedItems,
        payment_method: payload.paymentMethod,
        shipping_charges: shippingCharges,
        total_discount: totalDiscount,
        sub_total: subTotal,
        length: specs.length,
        breadth: specs.breadth,
        height: specs.height,
        weight: specs.weight,
      };

      const res = await shiprocketFetch(`${BASE}/orders/create/adhoc`, {
        method: 'POST',
        body: JSON.stringify(shiprocketPayload),
      });

      if (res.ok) {
        const data = await res.json();
        let awbCode = data.awb_code || '';
        let courierName = data.courier_name || '';

        // Auto-assign AWB if shipment_id is returned without AWB (SHIP-04)
        if (!awbCode && data.shipment_id) {
          try {
            const isCod = payload.paymentMethod === 'COD' ? 1 : 0;
            const pickupPincode = getPickupPincode();
            const svc = await checkPincodeServiceability(
              sanitizedPincode,
              pickupPincode,
              isCod,
              String(specs.weight)
            );
            const eligibleCourier =
              svc.availableCouriers?.find((c) => !isCod || c.codAvailable) ||
              svc.recommendedCourier;
            const courierId = eligibleCourier?.courierCompanyId;
            if (courierId) {
              const awbRes = await assignAWB(Number(data.shipment_id), courierId);
              if (awbRes.success && awbRes.awbCode) {
                awbCode = awbRes.awbCode;
                courierName = awbRes.courierName || eligibleCourier?.courierName || courierName;
              }
            }
          } catch (awbErr) {
            console.warn('[Shiprocket] Auto AWB assignment skipped/pending:', awbErr);
          }
        }

        return {
          success: true,
          orderId: data.order_id,
          shipmentId: data.shipment_id,
          awbCode,
          courierName,
          status: data.status || 'NEW',
          labelUrl: data.label_url,
          packageWeight: specs.weight,
        };
      }

      const errText = await res.text();
      let parsedMessage = `Shiprocket rejected order (${res.status})`;
      try {
        const errJson = JSON.parse(errText);
        parsedMessage = errJson.message || errJson.errors?.join?.(', ') || parsedMessage;
      } catch {
        if (errText) parsedMessage = errText.slice(0, 200);
      }
      console.error('[Shiprocket] Order creation failed:', parsedMessage);
      return { success: false, error: parsedMessage };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Shiprocket network error';
      console.error('[Shiprocket] Order creation error:', msg);
      return { success: false, error: msg };
    }
  }

  // Only allow mock mode when credentials are intentionally unset in non-production (SHIP-01)
  if (process.env.NODE_ENV === 'production') {
    return {
      success: false,
      error: 'Shiprocket credentials are not configured in production.',
    };
  }

  const mockOrderId = Math.floor(10000000 + Math.random() * 90000000);
  return {
    success: true,
    orderId: mockOrderId,
    shipmentId: Math.floor(20000000 + Math.random() * 90000000),
    awbCode: `SR${Math.floor(100000000 + Math.random() * 900000000)}IN`,
    courierName: 'Bluedart Express',
    status: 'NEW',
  };
}

// ─── AWB Assignment ───────────────────────────────────────────────────────────

/**
 * Assign AWB (Air Waybill) to an existing shipment.
 */
export async function assignAWB(
  shipmentId: number,
  courierCompanyId?: number
): Promise<{ success: boolean; awbCode?: string; courierName?: string; error?: string }> {
  const token = await getShiprocketToken();
  if (!token) return { success: false, error: 'No Shiprocket credentials' };

  try {
    const bodyPayload: Record<string, number> = { shipment_id: shipmentId };
    if (courierCompanyId && Number.isFinite(courierCompanyId) && courierCompanyId > 0) {
      bodyPayload.courier_id = courierCompanyId;
    }

    const res = await shiprocketFetch(`${BASE}/courier/assign/awb`, {
      method: 'POST',
      body: JSON.stringify(bodyPayload),
    });

    const rawText = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      data = {};
    }

    const nested = ((data?.response as Record<string, unknown>)?.data || {}) as Record<string, unknown>;

    if (res.ok) {
      const awbCode = (data?.awb_code || nested?.awb_code) as string | undefined;
      const courierName = (data?.courier_name || nested?.courier_name) as string | undefined;
      if (!awbCode || data?.awb_assign_status === 0) {
        return {
          success: false,
          error:
            (nested?.awb_assign_error as string) ||
            (data?.message as string) ||
            'AWB assignment pending or rejected by courier',
        };
      }
      return {
        success: true,
        awbCode,
        courierName,
      };
    }

    const detailedError =
      (nested?.awb_assign_error as string) ||
      (data?.message as string) ||
      (typeof data?.errors === 'string' ? data.errors : undefined) ||
      (rawText ? rawText.slice(0, 200) : `HTTP ${res.status}`);
    return {
      success: false,
      error: `Shiprocket AWB rejected (${res.status}): ${detailedError}`,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

/**
 * Fetches live order/AWB details from Shiprocket by Shiprocket internal order ID.
 */
export async function getShiprocketOrderById(
  shiprocketOrderId: string
): Promise<{ success: boolean; awbCode?: string; courierName?: string; status?: string; shipmentId?: number }> {
  const token = await getShiprocketToken();
  if (!token || !shiprocketOrderId) return { success: false };

  try {
    const res = await shiprocketFetch(`${BASE}/orders/show/${encodeURIComponent(shiprocketOrderId)}`);
    if (!res.ok) return { success: false };
    const json = await res.json();
    const orderData = json?.data;
    const shipment = Array.isArray(orderData?.shipments) ? orderData.shipments[0] : orderData?.shipments;
    return {
      success: true,
      awbCode: shipment?.awb || orderData?.awb_code || undefined,
      courierName: shipment?.courier || undefined,
      status: orderData?.status || undefined,
      shipmentId: shipment?.id ? Number(shipment.id) : undefined,
    };
  } catch {
    return { success: false };
  }
}

/**
 * Searches Shiprocket orders by our store/channel order ID (e.g. AS-... or order_...)
 * to recover Shiprocket metadata when the local DB record is missing shiprocketOrderId.
 */
export async function findShiprocketOrderByChannelOrderId(
  channelOrderId: string
): Promise<{
  success: boolean;
  shiprocketOrderId?: string;
  shipmentId?: number;
  awbCode?: string;
  courierName?: string;
  status?: string;
}> {
  const token = await getShiprocketToken();
  if (!token || !channelOrderId) return { success: false };

  try {
    const res = await shiprocketFetch(
      `${BASE}/orders?search=${encodeURIComponent(channelOrderId)}&per_page=10`
    );
    if (!res.ok) return { success: false };
    const json = await res.json().catch(() => ({}));
    const list = (json?.data || []) as Array<{
      id?: number | string;
      channel_order_id?: string;
      status?: string;
      shipments?: Array<{ id?: number | string; awb?: string; courier?: string }> | { id?: number | string; awb?: string; courier?: string };
    }>;
    const clean = channelOrderId.trim().toLowerCase();
    const matched = list.find(
      (o) => String(o.channel_order_id || '').trim().toLowerCase() === clean
    );
    if (!matched?.id) return { success: false };

    const shipment = Array.isArray(matched.shipments) ? matched.shipments[0] : matched.shipments;
    return {
      success: true,
      shiprocketOrderId: String(matched.id),
      shipmentId: shipment?.id ? Number(shipment.id) : undefined,
      awbCode: shipment?.awb || undefined,
      courierName: shipment?.courier || undefined,
      status: matched.status || undefined,
    };
  } catch {
    return { success: false };
  }
}

// ─── Shipment Tracking ────────────────────────────────────────────────────────

/**
 * Track a shipment by AWB code or Order ID using Shiprocket Live API.
 */
export async function trackShipment(identifier: string): Promise<TrackingResponse> {
  const cleanId = (identifier || '').trim().replace(/^#/, '');

  // Explicit demo simulation requested for testing UI
  const isExplicitDemo =
    cleanId.toUpperCase() === 'DEMO' ||
    cleanId.toUpperCase() === 'SAMPLE' ||
    cleanId.toUpperCase().startsWith('DEMO-') ||
    cleanId.toUpperCase() === 'SR928471928IN';

  const token = await getShiprocketToken();

  if (token && !isExplicitDemo) {
    try {
      // 1. Try tracking by AWB code
      const awbUrl = `${BASE}/courier/track/awb/${encodeURIComponent(cleanId)}`;
      const resAwb = await shiprocketFetch(awbUrl);

      if (resAwb.ok) {
        const dataAwb = await resAwb.json();
        const trackingData = dataAwb?.tracking_data;

        if (trackingData?.track_status === 1) {
          const scans = (trackingData.shipment_track_activities || []).map(
            (act: { date: string; status: string; activity: string; location: string }) => ({
              date: act.date,
              status: act.status,
              activity: act.activity,
              location: act.location,
            })
          );

          return {
            success: true,
            awbCode: cleanId,
            orderId: cleanId,
            courierName: trackingData.courier_name || 'Shiprocket Partner',
            currentStatus: mapShiprocketStatus(trackingData.current_status),
            estimatedDelivery: trackingData.expected_date || trackingData.edd || '3-5 Business Days',
            origin: trackingData.origin || 'GOATED NATION Warehouse, Bangalore 560054',
            destination: trackingData.destination || 'Customer Delivery Address',
            scans,
            isLive: true,
            source: 'Shiprocket Live Gateway',
          };
        }
      }

      // 2. Try tracking by Order ID (plus AS- prefixed ID when user enters numeric digits)
      const orderIdsToTry = [cleanId];
      if (/^\d{5,8}$/.test(cleanId)) {
        orderIdsToTry.push(`AS-${cleanId}`);
      }

      for (const candidateId of orderIdsToTry) {
        const orderUrl = `${BASE}/courier/track?order_id=${encodeURIComponent(candidateId)}`;
        const resOrder = await shiprocketFetch(orderUrl);

        if (resOrder.ok) {
          const dataOrder = await resOrder.json();
          const orderTracking = Array.isArray(dataOrder)
            ? dataOrder[0]?.[candidateId]?.tracking_data || dataOrder[0]?.tracking_data
            : dataOrder?.tracking_data;

          if (orderTracking?.track_status === 1) {
            const scans = (orderTracking.shipment_track_activities || []).map(
              (act: { date: string; status: string; activity: string; location: string }) => ({
                date: act.date,
                status: act.status,
                activity: act.activity,
                location: act.location,
              })
            );

            return {
              success: true,
              awbCode: orderTracking.shipment_track?.[0]?.awb_code || candidateId,
              orderId: candidateId,
              courierName: orderTracking.courier_name || 'Shiprocket Partner',
              currentStatus: mapShiprocketStatus(orderTracking.current_status),
              estimatedDelivery: orderTracking.expected_date || orderTracking.edd || '3-5 Business Days',
              origin: orderTracking.origin || 'GOATED NATION Warehouse, Bangalore 560054',
              destination: orderTracking.destination || 'Customer Delivery Address',
              scans,
              isLive: true,
              source: 'Shiprocket Live Gateway',
            };
          }
        }
      }

      // If token is connected, but no shipment matches this ID in the user's account
      return {
        success: false,
        awbCode: cleanId,
        orderId: cleanId,
        courierName: '',
        currentStatus: 'ORDER_PLACED',
        estimatedDelivery: '',
        origin: '',
        destination: '',
        scans: [],
        isLive: true,
        source: 'Shiprocket Live Gateway',
        error: `Shiprocket API connected: No active shipment found for tracking identifier "${cleanId}". If an order was just booked, it will appear here once the courier generates the tracking waybill.`,
      };
    } catch (err) {
      console.warn('[Shiprocket] Live tracking API call failed:', err);
    }
  }

  // ── Mock Fallback (when explicit DEMO is requested or no credentials configured) ──
  const today = new Date();
  const dateStr = (daysAgo: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() - daysAgo);
    return d.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return {
    success: true,
    awbCode: cleanId || 'DEMO-928471928IN',
    orderId: cleanId || 'GN-10492',
    courierName: 'Xpressbees Air Express',
    currentStatus: 'IN_TRANSIT',
    estimatedDelivery: 'Within 48 Hours',
    origin: 'GOATED NATION Primary Hub, Bangalore 560054',
    destination: 'Destination Hub (Bengaluru)',
    isLive: false,
    source: isExplicitDemo ? 'Simulated Demo Tracking' : 'Mock Mode (Dev)',
    scans: [
      {
        date: dateStr(0),
        status: 'In Transit',
        activity: 'Package arrived at sorting facility and dispatched for local delivery hub',
        location: 'Bengaluru Sort Facility',
      },
      {
        date: dateStr(1),
        status: 'In Transit',
        activity: 'Departed Kempegowda International Airport Air Logistics Wing',
        location: 'Bangalore Air Hub',
      },
      {
        date: dateStr(2),
        status: 'Manifested',
        activity: 'Shipment manifested & handed over to courier partner',
        location: 'GOATED NATION Primary Hub, Bangalore 560054',
      },
      {
        date: dateStr(3),
        status: 'Order Placed',
        activity: 'Order confirmed and packed with security seal',
        location: 'GOATED NATION Primary Hub, Bangalore 560054',
      },
    ],
  };
}

// ─── Order Cancellation ───────────────────────────────────────────────────────

/**
 * Cancel one or more Shiprocket orders.
 * @param orderIds - Array of Shiprocket order IDs to cancel
 */
export async function cancelShiprocketOrder(
  orderIds: number[]
): Promise<CancelOrderResponse> {
  const token = await getShiprocketToken();

  if (token) {
    try {
      const res = await shiprocketFetch(`${BASE}/orders/cancel`, {
        method: 'POST',
        body: JSON.stringify({ ids: orderIds }),
      });

      if (res.ok) {
        const data = await res.json();
        return {
          success: true,
          message: data.message || `${orderIds.length} order(s) cancelled successfully.`,
        };
      }

      const errData = await res.json().catch(() => ({}));
      return {
        success: false,
        message: '',
        error: (errData as { message?: string }).message || `Failed to cancel: HTTP ${res.status}`,
      };
    } catch (err) {
      console.warn('[Shiprocket] Cancel API error:', err);
    }
  }

  // ── Mock Fallback ──
  return {
    success: true,
    message: `${orderIds.length} order(s) cancelled successfully (mock mode — no credentials).`,
  };
}

// ─── Reverse Pickup / Return Order ───────────────────────────────────────────

export interface ReturnOrderPayload {
  orderId: string;
  orderDate?: string;
  customerName: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  items: Array<{
    name: string;
    sku?: string;
    units: number;
    sellingPrice?: number;
  }>;
}

export interface ReturnOrderResponse {
  success: boolean;
  returnOrderId?: number;
  awbCode?: string;
  courierName?: string;
  message?: string;
  error?: string;
}

/**
 * Creates a reverse pickup order in Shiprocket for sizing exchanges or returns.
 */
export async function createShiprocketReturnOrder(
  payload: ReturnOrderPayload
): Promise<ReturnOrderResponse> {
  const token = await getShiprocketToken();

  if (token) {
    try {
      const returnBody = {
        order_id: `RET-${payload.orderId}-${Date.now().toString().slice(-4)}`,
        order_date: payload.orderDate || new Date().toISOString().split('T')[0],
        channel_id: '',
        pickup_customer_name: payload.customerName,
        pickup_last_name: '',
        pickup_address: payload.address,
        pickup_address_2: '',
        pickup_city: payload.city,
        pickup_state: payload.state,
        pickup_country: 'India',
        pickup_pincode: payload.pincode,
        pickup_email: 'support@goatednation.com',
        pickup_phone: String(payload.phone || '').replace(/\D/g, '').slice(-10) || '9988776655',
        pickup_isd_code: '91',
        shipping_customer_name: 'Rishi Varma',
        shipping_last_name: '',
        shipping_address: 'House No 110, Mathikere MSR Nagar',
        shipping_address_2: 'Opposite to Fortune Ladies PG',
        shipping_city: 'Bangalore',
        shipping_state: 'Karnataka',
        shipping_country: 'India',
        shipping_pincode: getPickupPincode(),
        shipping_email: 'rishivarmadatla@gmail.com',
        shipping_phone: '8106708308',
        order_items: payload.items.map((i) => ({
          name: i.name,
          sku: i.sku || 'GN-EXCHANGE',
          units: i.units || 1,
          selling_price: i.sellingPrice || 1,
          discount: 0,
          tax: 0,
        })),
        payment_method: 'PREPAID',
        total_discount: '0',
        sub_total: Math.max(
          1,
          payload.items.reduce((acc, curr) => acc + (curr.sellingPrice || 0) * (curr.units || 1), 0)
        ),
        length: 25,
        breadth: 20,
        height: 8,
        weight: 0.8,
      };

      const res = await shiprocketFetch(`${BASE}/orders/create/return`, {
        method: 'POST',
        body: JSON.stringify(returnBody),
      });

      if (res.ok) {
        const data = await res.json();
        const returnOrderId = data.order_id || data.shipment_id;
        const awbCode = data.awb_code || '';
        return {
          success: true,
          returnOrderId,
          awbCode,
          courierName: data.courier_name || (awbCode ? 'Shiprocket Return' : 'Awaiting Return AWB'),
          message: 'Reverse pickup order scheduled successfully with Shiprocket',
        };
      } else {
        const errJson = await res.json().catch(() => ({}));
        const errMsg =
          (errJson as { message?: string })?.message ||
          `Shiprocket return order rejected (HTTP ${res.status})`;
        console.warn('[Shiprocket] Return order creation response not ok:', errJson);
        return { success: false, error: errMsg };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Return order creation error';
      console.warn('[Shiprocket] Return API error:', err);
      return { success: false, error: msg };
    }
  }

  if (process.env.NODE_ENV === 'production') {
    return { success: false, error: 'Shiprocket credentials not configured in production.' };
  }

  // High-fidelity fallback for dev/demo mode only
  const mockAwb = `RET-DEL-${Math.floor(1000000000 + Math.random() * 9000000000)}`;
  return {
    success: true,
    returnOrderId: Math.floor(100000 + Math.random() * 900000),
    awbCode: mockAwb,
    courierName: 'Delhivery Surface Return Express',
    message: 'Reverse pickup scheduled (Simulated Courier Mode)',
  };
}

// ─── Pickup Scheduling ────────────────────────────────────────────────────────

/**
 * Request courier pickup for shipments with assigned AWBs.
 * POST /v1/external/courier/generate/pickup
 */
export async function requestShiprocketPickup(
  shipmentIds: number[]
): Promise<PickupResponse> {
  if (!shipmentIds.length || shipmentIds.some((id) => !Number.isFinite(id) || id <= 0)) {
    return { success: false, error: 'Valid numeric Shiprocket shipment ID is required for pickup scheduling.' };
  }

  const token = await getShiprocketToken();

  if (token) {
    try {
      const res = await shiprocketFetch(`${BASE}/courier/generate/pickup`, {
        method: 'POST',
        body: JSON.stringify({ shipment_id: shipmentIds }),
      });
      const data = await res.json().catch(() => ({}));
      const nested = data?.response?.data;

      if (res.ok && data?.pickup_status === 1) {
        return {
          success: true,
          pickupId: nested?.pickup_id ? Number(nested.pickup_id) : undefined,
          pickupScheduledDate: nested?.pickup_scheduled_date || data?.pickup_scheduled_date,
          courierName: nested?.courier_name,
          status: nested?.status || 'SCHEDULED',
        };
      }

      return {
        success: false,
        error: data?.message || nested?.other_details || `Pickup request rejected (HTTP ${res.status})`,
      };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Pickup request failed',
      };
    }
  }

  if (process.env.NODE_ENV === 'production') {
    return { success: false, error: 'Shiprocket credentials not configured in production.' };
  }

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return {
    success: true,
    pickupId: Math.floor(1000000 + Math.random() * 9000000),
    pickupScheduledDate: tomorrow.toISOString(),
    status: 'SCHEDULED (Mock Mode)',
  };
}

// ─── Manifest Generation ──────────────────────────────────────────────────────

/**
 * Print an already generated manifest PDF via /manifests/print.
 */
export async function printShiprocketManifest(orderIds: number[]): Promise<ManifestResponse> {
  const token = await getShiprocketToken();
  if (!token) {
    if (process.env.NODE_ENV === 'production') {
      return { success: false, error: 'Shiprocket credentials not configured in production.' };
    }
    return { success: true, manifestUrl: `/mock-manifest-${Date.now()}.pdf` };
  }

  try {
    const res = await shiprocketFetch(`${BASE}/manifests/print`, {
      method: 'POST',
      body: JSON.stringify({ order_ids: orderIds }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.manifest_url) {
      return { success: true, manifestUrl: data.manifest_url };
    }
    return { success: false, error: data?.message || `Manifest print failed (${res.status})` };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Manifest print error' };
  }
}

/**
 * Generate a pickup manifest for one or more shipments.
 * Note: Generating a manifest prepares handover paperwork; courier pickup uses requestShiprocketPickup.
 * @param shipmentIds - Array of Shiprocket shipment IDs
 */
export async function generateManifest(
  shipmentIds: number[]
): Promise<ManifestResponse> {
  if (!shipmentIds.length || shipmentIds.some((id) => !Number.isFinite(id) || id <= 0)) {
    return { success: false, error: 'Valid numeric Shiprocket shipment ID is required.' };
  }

  const token = await getShiprocketToken();

  if (token) {
    try {
      const res = await shiprocketFetch(`${BASE}/manifests/generate`, {
        method: 'POST',
        body: JSON.stringify({ shipment_id: shipmentIds }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.manifest_url) {
        return {
          success: true,
          manifestUrl: data.manifest_url,
          pickupDate: data.pickup_date,
        };
      }
      return {
        success: false,
        error: data?.message || `Manifest generation failed (HTTP ${res.status})`,
      };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Manifest generation error',
      };
    }
  }

  if (process.env.NODE_ENV === 'production') {
    return { success: false, error: 'Shiprocket credentials not configured in production.' };
  }

  // ── Mock Fallback ──
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return {
    success: true,
    manifestUrl: `/mock-manifest-${Date.now()}.pdf`,
    pickupDate: tomorrow.toLocaleDateString('en-IN'),
  };
}

// ─── Label / Waybill ─────────────────────────────────────────────────────────

/**
 * Retrieve the shipping label (waybill) PDF URL for a shipment.
 * @param shipmentIds - Array of shipment IDs
 */
export async function getShippingLabel(shipmentIds: number[]): Promise<LabelResponse> {
  if (!shipmentIds.length || shipmentIds.some((id) => !Number.isFinite(id) || id <= 0)) {
    return { success: false, error: 'Valid numeric Shiprocket shipment ID is required to generate label.' };
  }

  const token = await getShiprocketToken();

  if (token) {
    try {
      const res = await shiprocketFetch(`${BASE}/courier/generate/label`, {
        method: 'POST',
        body: JSON.stringify({ shipment_id: shipmentIds }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.label_url) {
        return {
          success: true,
          labelUrl: data.label_url,
        };
      }
      return {
        success: false,
        error: data?.message || `Label generation failed (HTTP ${res.status}). Ensure AWB is assigned first.`,
      };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Label generation error',
      };
    }
  }

  if (process.env.NODE_ENV === 'production') {
    return { success: false, error: 'Shiprocket credentials not configured in production.' };
  }

  // ── Mock Fallback ──
  return {
    success: true,
    labelUrl: `/mock-label-${shipmentIds[0]}.pdf`,
  };
}

// ─── NDR (Non-Delivery Report) ────────────────────────────────────────────────

/**
 * Fetch NDR (Non-Delivery Report) details for failed delivery attempts.
 * NDRs are created when courier cannot deliver and need action.
 */
export async function getNDRDetails(): Promise<NDRResponse> {
  const token = await getShiprocketToken();

  if (token) {
    try {
      const res = await shiprocketFetch(`${BASE}/ndr/all?per_page=20&page=1`);

      if (res.ok) {
        const data = await res.json();
        const ndrs: NDRDetails[] = (data.data?.data || []).map(
          (n: { awb: string; order_id: string; ndr_reason: string; ndr_count: number; last_wh_date: string; customer_phone: string; rescheduled_date?: string; ndr_status: string }) => ({
            awbCode: n.awb,
            orderId: n.order_id,
            ndrReason: n.ndr_reason,
            attempts: n.ndr_count,
            lastAttemptDate: n.last_wh_date,
            customerPhone: n.customer_phone,
            rescheduledDate: n.rescheduled_date,
            status: n.ndr_status === 'pending' ? 'PENDING' : n.ndr_status === 'rto' ? 'RETURNED' : 'RESCHEDULED',
          })
        );
        return { success: true, ndrs };
      }
      const errData = await res.json().catch(() => ({}));
      return {
        success: false,
        ndrs: [],
        error: (errData as { message?: string }).message || `Failed to fetch NDRs (HTTP ${res.status})`,
      };
    } catch (err) {
      return {
        success: false,
        ndrs: [],
        error: err instanceof Error ? err.message : 'NDR fetch error',
      };
    }
  }

  if (process.env.NODE_ENV === 'production') {
    return {
      success: false,
      ndrs: [],
      error: 'Shiprocket credentials not configured in production.',
    };
  }

  // ── Mock Fallback ──
  return { success: true, ndrs: [] };
}

/**
 * Retry delivery for an NDR shipment (re-attempt action).
 */
export async function retryNDRDelivery(
  awbCode: string,
  action: 'reattempt' | 'return' = 'reattempt',
  rescheduledDate?: string
): Promise<{ success: boolean; message: string; error?: string }> {
  const token = await getShiprocketToken();

  if (token) {
    try {
      const payload = {
        action: action === 'reattempt' ? 're-attempt' : 'return',
        ...(rescheduledDate && { comment: rescheduledDate }),
      };

      const res = await shiprocketFetch(`${BASE}/ndr/${encodeURIComponent(awbCode)}/action`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        return { success: true, message: `NDR action "${action}" applied to ${awbCode}` };
      }
      return {
        success: false,
        message: '',
        error: data?.message || `NDR update failed (HTTP ${res.status})`,
      };
    } catch (err) {
      return {
        success: false,
        message: '',
        error: err instanceof Error ? err.message : 'NDR retry error',
      };
    }
  }

  if (process.env.NODE_ENV === 'production') {
    return { success: false, message: '', error: 'Shiprocket credentials not configured in production.' };
  }

  return { success: true, message: `NDR ${action} scheduled for ${awbCode} (mock mode)` };
}

// ─── Webhook Verification & Status Normalization ──────────────────────────────

function safeTimingEqual(a: string, b: string): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const crypto = require('crypto') as typeof import('crypto');
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

/**
 * Verifies a Shiprocket webhook request.
 * Supports Shiprocket Dashboard `x-api-key` token AND HMAC-SHA256 `x-shiprocket-hmac` signature.
 */
export function verifyShiprocketWebhook(
  rawBody: string,
  signatureOrHeaders:
    | string
    | null
    | { apiKey?: string | null; signature?: string | null }
): boolean {
  const secret = process.env.SHIPROCKET_WEBHOOK_SECRET;
  if (!secret) return false;

  const apiKey =
    typeof signatureOrHeaders === 'object' && signatureOrHeaders !== null
      ? signatureOrHeaders.apiKey ?? null
      : null;
  const signature =
    typeof signatureOrHeaders === 'object' && signatureOrHeaders !== null
      ? signatureOrHeaders.signature ?? null
      : signatureOrHeaders;

  if (apiKey && safeTimingEqual(apiKey, secret)) {
    return true;
  }

  if (!signature) return false;

  // Fallback HMAC check for custom webhook relays
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const crypto = require('crypto') as typeof import('crypto');
    const expected = crypto
      .createHmac('sha256', secret)
      .update(rawBody)
      .digest('hex');
    return safeTimingEqual(expected, signature);
  } catch {
    return false;
  }
}

/**
 * Map Shiprocket status string to customer tracking bar stage.
 * Guards against 'UNDELIVERED' matching 'delivered'.
 */
export function mapShiprocketStatus(status?: string): TrackingResponse['currentStatus'] {
  if (!status) return 'ORDER_PLACED';
  const s = status.toLowerCase();
  if (s.includes('rto')) return 'RTO';
  if (s.includes('cancel')) return 'CANCELLED';
  if (s.includes('undelivered') || s.includes('ndr') || s.includes('failed delivery')) return 'NDR';
  if (s.includes('delivered')) return 'DELIVERED';
  if (s.includes('out for delivery') || s.includes('out_for_delivery')) return 'OUT_FOR_DELIVERY';
  if (s.includes('transit') || s.includes('shipped') || s.includes('picked up')) return 'IN_TRANSIT';
  if (s.includes('manifest') || s.includes('pickup scheduled') || s.includes('awb')) return 'MANIFESTED';
  return 'ORDER_PLACED';
}

/**
 * Normalize Shiprocket webhook/API status string to internal order lifecycle status.
 * Returns null if no status change should be forced (e.g., unrecognized info event).
 */
export function normalizeShiprocketOrderStatus(status?: string): string | null {
  if (!status) return null;
  const s = status.toLowerCase().trim();
  if (s.includes('rto')) return 'RTO';
  if (s.includes('undelivered') || s.includes('ndr') || s.includes('failed delivery')) return 'NDR';
  if (s.includes('cancel')) return 'CANCELLED';
  if (s.includes('delivered')) return 'DELIVERED';
  if (s.includes('out for delivery') || s.includes('out_for_delivery')) return 'OUT_FOR_DELIVERY';
  if (s.includes('in transit') || s.includes('in_transit') || s.includes('shipped') || s.includes('picked up')) {
    return 'IN_TRANSIT';
  }
  if (s.includes('manifest') || s.includes('pickup scheduled') || s.includes('pickup_scheduled') || s.includes('booked')) {
    return 'CONFIRMED';
  }
  return null;
}

const ORDER_STATUS_RANK: Record<string, number> = {
  PENDING: 1,
  PAID: 2,
  CONFIRMED: 3,
  MANIFESTED: 4,
  IN_TRANSIT: 5,
  NDR: 5,
  OUT_FOR_DELIVERY: 6,
  DELIVERED: 7,
  RETURN_REQUESTED: 8,
  REFUNDED: 9,
  RTO: 8,
  CANCELLED: 9,
};

export function isCodOrder(order: {
  id?: string;
  razorpayPaymentId?: string;
  shippingAddress?: Record<string, unknown>;
}): boolean {
  const method = String(order.shippingAddress?.paymentMethod || '').toUpperCase();
  if (method === 'COD') return true;
  if (method === 'PREPAID') return false;
  if (order.razorpayPaymentId && order.razorpayPaymentId.trim() !== '') return false;
  return Boolean(order.id && order.id.startsWith('AS-'));
}

/**
 * Prevents repeated or out-of-order webhook events from rolling terminal or ahead orders backwards.
 */
export function isOrderTransitionAllowed(currentStatus: string | undefined, nextStatus: string): boolean {
  const cur = (currentStatus || 'PENDING').toUpperCase();
  const next = nextStatus.toUpperCase();
  if (cur === next) return false;
  if (['DELIVERED', 'REFUNDED', 'RETURN_REQUESTED', 'CANCELLED', 'RTO'].includes(cur)) {
    // Allow DELIVERED -> RETURN_REQUESTED / REFUNDED only, never back to transit
    if (cur === 'DELIVERED' && (next === 'RETURN_REQUESTED' || next === 'REFUNDED')) return true;
    return false;
  }
  const curRank = ORDER_STATUS_RANK[cur] ?? 0;
  const nextRank = ORDER_STATUS_RANK[next] ?? 0;
  return nextRank >= curRank;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getCityFromPincode(pincode: string): string {
  const prefix = pincode.substring(0, 2);
  const map: Record<string, string> = {
    '11': 'New Delhi', '40': 'Mumbai', '56': 'Bengaluru',
    '60': 'Chennai', '50': 'Hyderabad', '70': 'Kolkata',
    '41': 'Pune', '38': 'Ahmedabad', '30': 'Jaipur',
    '20': 'Lucknow', '48': 'Nagpur',
  };
  return map[prefix] || 'Metro Zone';
}

function getStateFromPincode(pincode: string): string {
  const prefix = pincode.substring(0, 2);
  const map: Record<string, string> = {
    '11': 'Delhi', '40': 'Maharashtra', '41': 'Maharashtra',
    '56': 'Karnataka', '60': 'Tamil Nadu', '50': 'Telangana',
    '70': 'West Bengal', '38': 'Gujarat', '30': 'Rajasthan',
    '20': 'Uttar Pradesh', '48': 'Maharashtra',
  };
  return map[prefix] || 'India';
}
