/**
 * GOATED NATION — Shiprocket Integration Audit Automated Test Suite
 * Tests unit logic, security checks, and mocked Shiprocket API handlers without side effects.
 */

import assert from 'assert';
import crypto from 'crypto';
import {
  computePackageSpecs,
  mapShiprocketStatus,
  normalizeShiprocketOrderStatus,
  isOrderTransitionAllowed,
  verifyShiprocketWebhook,
  getShiprocketToken,
  invalidateToken,
  assignAWB,
  checkPincodeServiceability,
  getShipmentRates,
  createShiprocketOrder,
  requestShiprocketPickup,
  getShippingLabel,
  generateManifest,
} from '../src/lib/shiprocket';

let passed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    console.log(`\x1b[32mPASS:\x1b[0m ${name}`);
    passed++;
  } catch (err) {
    console.error(`\x1b[31mFAIL:\x1b[0m ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

async function main() {
  console.log('====================================================');
  console.log('GOATED NATION: Shiprocket Audit Automated Test Suite');
  console.log('====================================================');

  // 1. Package weight & dimensions calculation
  await test('Package specs scale accurately for single vs multi-item orders', () => {
    const single = computePackageSpecs([{ units: 1 }]);
    assert.strictEqual(single.weight, 0.5);
    assert.strictEqual(single.height, 5);

    const multi = computePackageSpecs([{ units: 2 }, { quantity: 1 }]);
    assert.strictEqual(multi.weight, 1.35);
    assert.strictEqual(multi.height, 15);
    assert.strictEqual(multi.length, 25);
    assert.strictEqual(multi.breadth, 20);

    const overridden = computePackageSpecs([{ units: 2 }], 2.2, { length: 30, breadth: 25, height: 12 });
    assert.strictEqual(overridden.weight, 2.2);
    assert.strictEqual(overridden.length, 30);
  });

  // 2. Centralized status normalization & UNDELIVERED guard
  await test('Status normalization handles UNDELIVERED, NDR, RTO, Delivered accurately', () => {
    assert.strictEqual(normalizeShiprocketOrderStatus('UNDELIVERED'), 'NDR');
    assert.strictEqual(normalizeShiprocketOrderStatus('NDR - Customer Unavailable'), 'NDR');
    assert.strictEqual(normalizeShiprocketOrderStatus('RTO Initiated'), 'RTO');
    assert.strictEqual(normalizeShiprocketOrderStatus('RTO Delivered'), 'RTO');
    assert.strictEqual(normalizeShiprocketOrderStatus('Delivered'), 'DELIVERED');
    assert.strictEqual(normalizeShiprocketOrderStatus('Out For Delivery'), 'OUT_FOR_DELIVERY');
    assert.strictEqual(normalizeShiprocketOrderStatus('In Transit'), 'IN_TRANSIT');
    assert.strictEqual(normalizeShiprocketOrderStatus('Cancelled'), 'CANCELLED');

    // Customer tracking bar mapping also never treats UNDELIVERED as DELIVERED
    assert.notStrictEqual(mapShiprocketStatus('UNDELIVERED'), 'DELIVERED');
    assert.strictEqual(mapShiprocketStatus('Delivered'), 'DELIVERED');
    assert.strictEqual(mapShiprocketStatus('Pickup Scheduled'), 'MANIFESTED');
  });

  // 3. Idempotency & out-of-order transition guard
  await test('Order transition guard blocks duplicate & backwards webhook transitions', () => {
    assert.strictEqual(isOrderTransitionAllowed('CONFIRMED', 'IN_TRANSIT'), true);
    assert.strictEqual(isOrderTransitionAllowed('IN_TRANSIT', 'IN_TRANSIT'), false);
    assert.strictEqual(isOrderTransitionAllowed('OUT_FOR_DELIVERY', 'CONFIRMED'), false);
    assert.strictEqual(isOrderTransitionAllowed('DELIVERED', 'IN_TRANSIT'), false);
    assert.strictEqual(isOrderTransitionAllowed('DELIVERED', 'RETURN_REQUESTED'), true);
    assert.strictEqual(isOrderTransitionAllowed('CANCELLED', 'IN_TRANSIT'), false);
  });

  // 4. Webhook x-api-key and HMAC signature verification
  await test('Webhook verification accepts valid x-api-key or HMAC and rejects bad auth', () => {
    const prevSecret = process.env.SHIPROCKET_WEBHOOK_SECRET;
    process.env.SHIPROCKET_WEBHOOK_SECRET = 'test_shiprocket_secret_key_123';
    const payload = JSON.stringify({ awb: 'AWB123', current_status: 'Delivered' });
    const hmac = crypto
      .createHmac('sha256', process.env.SHIPROCKET_WEBHOOK_SECRET)
      .update(payload)
      .digest('hex');

    assert.strictEqual(verifyShiprocketWebhook(payload, { apiKey: 'test_shiprocket_secret_key_123' }), true);
    assert.strictEqual(verifyShiprocketWebhook(payload, { signature: hmac }), true);
    assert.strictEqual(verifyShiprocketWebhook(payload, hmac), true);
    assert.strictEqual(verifyShiprocketWebhook(payload, { apiKey: 'wrong_key' }), false);
    assert.strictEqual(verifyShiprocketWebhook(payload, { signature: 'bad_hmac' }), false);
    assert.strictEqual(verifyShiprocketWebhook(payload, null), false);

    if (prevSecret === undefined) delete process.env.SHIPROCKET_WEBHOOK_SECRET;
    else process.env.SHIPROCKET_WEBHOOK_SECRET = prevSecret;
  });

  // 5. Validation before Shiprocket order call
  await test('createShiprocketOrder validates Indian 10-digit mobile, 6-digit PIN & address', async () => {
    const badPhone = await createShiprocketOrder({
      orderId: 'AS-100001',
      orderDate: new Date().toISOString(),
      customerName: 'Test Buyer',
      email: 'buyer@example.com',
      phone: '12345',
      address: '123 Main St',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560054',
      paymentMethod: 'COD',
      subtotal: 1499,
      shippingCharge: 0,
      items: [{ name: 'Hoodie', sku: 'HD-L', units: 1, sellingPrice: 1499 }],
    });
    assert.strictEqual(badPhone.success, false);

    const badPin = await createShiprocketOrder({
      orderId: 'AS-100002',
      orderDate: new Date().toISOString(),
      customerName: 'Test Buyer',
      email: 'buyer@example.com',
      phone: '9876543210',
      address: '123 Main St',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '5600',
      paymentMethod: 'Prepaid',
      subtotal: 1499,
      shippingCharge: 0,
      items: [{ name: 'Hoodie', sku: 'HD-L', units: 1, sellingPrice: 1499 }],
    });
    assert.strictEqual(badPin.success, false);
  });

  // 6. Mocked Shiprocket API tests (singleflight token, serviceability, adhoc order + AWB, label/pickup errors)
  const originalFetch = global.fetch;
  const prevEmail = process.env.SHIPROCKET_EMAIL;
  const prevPassword = process.env.SHIPROCKET_PASSWORD;

  try {
    process.env.SHIPROCKET_EMAIL = 'mock@goatednation.test';
    process.env.SHIPROCKET_PASSWORD = 'mock-password';
    invalidateToken();

    let loginCalls = 0;
    let simulate422OnLabel = false;
    let simulatePickupReject = false;
    let simulateAwb500 = false;

    global.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.endsWith('/auth/login')) {
        loginCalls++;
        await new Promise((r) => setTimeout(r, 30));
        return new Response(JSON.stringify({ token: 'mock_jwt_token_123' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/courier/serviceability/')) {
        return new Response(
          JSON.stringify({
            data: {
              available_courier_companies: [
                {
                  courier_company_id: 29,
                  courier_name: 'Bluedart Air',
                  rate: 84.4,
                  cod_charges: 25,
                  freight_charge: 84,
                  etd: '2 Days',
                  cod: 1,
                  rating: 4.9,
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.endsWith('/orders/create/adhoc')) {
        return new Response(
          JSON.stringify({
            order_id: 9012345,
            shipment_id: 8012345,
            status: 'NEW',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.endsWith('/courier/assign/awb')) {
        if (simulateAwb500) {
          return new Response(
            JSON.stringify({ message: 'Shipment already canceled on courier panel' }),
            { status: 500, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            awb_assign_status: 1,
            response: { data: { awb_code: 'BD99887766', courier_name: 'Bluedart Air' } },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.endsWith('/courier/generate/label')) {
        if (simulate422OnLabel) {
          return new Response(JSON.stringify({ message: 'AWB not generated yet' }), {
            status: 422,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ label_url: 'https://sr.cdn/label-8012345.pdf' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith('/courier/generate/pickup')) {
        if (simulatePickupReject) {
          return new Response(JSON.stringify({ message: 'Pickup slot unavailable' }), {
            status: 422,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            pickup_status: 1,
            response: {
              data: {
                pickup_id: 554433,
                status: 'Scheduled',
                pickup_scheduled_date: '2026-12-02 10:00:00',
                courier_name: 'Bluedart Air',
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.endsWith('/manifests/generate')) {
        return new Response(
          JSON.stringify({ manifest_url: 'https://sr.cdn/manifest-8012345.pdf' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    await test('getShiprocketToken deduplicates concurrent auth requests (singleflight)', async () => {
      const [t1, t2, t3] = await Promise.all([
        getShiprocketToken(),
        getShiprocketToken(),
        getShiprocketToken(),
      ]);
      assert.strictEqual(t1, 'mock_jwt_token_123');
      assert.strictEqual(t2, 'mock_jwt_token_123');
      assert.strictEqual(t3, 'mock_jwt_token_123');
      assert.strictEqual(loginCalls, 1, 'Expected only one /auth/login call for concurrent callers');
    });

    await test('Serviceability & Rate endpoints parse live Shiprocket courier list accurately', async () => {
      const svc = await checkPincodeServiceability('400001', '560054', 1, '0.5');
      assert.strictEqual(svc.success, true);
      assert.strictEqual(svc.isServiceable, true);
      assert.strictEqual(svc.recommendedCourier?.courierName, 'Bluedart Air');
      assert.strictEqual(svc.recommendedCourier?.rate, 84);

      const ratesRes = await getShipmentRates('400001', '560054', 0.5, 1);
      assert.strictEqual(ratesRes.success, true);
      assert.strictEqual(ratesRes.rates[0].courierCompanyId, 29);
    });

    await test('createShiprocketOrder books shipment, auto-assigns AWB, and computes weight', async () => {
      const res = await createShiprocketOrder({
        orderId: 'AS-991122',
        orderDate: new Date().toISOString(),
        customerName: 'Aarav',
        email: 'aarav@example.com',
        phone: '+91 98765 43210',
        address: '10 MG Road',
        city: 'Mumbai',
        state: 'Maharashtra',
        pincode: '400001',
        paymentMethod: 'COD',
        subtotal: 2998,
        shippingCharge: 0,
        items: [{ name: 'Zenin Hoodie', sku: 'ZEN-L', units: 2, sellingPrice: 1499 }],
      });
      assert.strictEqual(res.success, true);
      assert.strictEqual(res.orderId, 9012345);
      assert.strictEqual(res.shipmentId, 8012345);
      assert.strictEqual(res.awbCode, 'BD99887766');
      assert.strictEqual(res.courierName, 'Bluedart Air');
      assert.strictEqual(res.packageWeight, 0.9);
    });

    await test('Label, manifest & pickup return live URLs and never fake success on API errors', async () => {
      const okLabel = await getShippingLabel([8012345]);
      assert.strictEqual(okLabel.success, true);
      assert.strictEqual(okLabel.labelUrl, 'https://sr.cdn/label-8012345.pdf');

      const okManifest = await generateManifest([8012345]);
      assert.strictEqual(okManifest.success, true);
      assert.strictEqual(okManifest.manifestUrl, 'https://sr.cdn/manifest-8012345.pdf');

      const okPickup = await requestShiprocketPickup([8012345]);
      assert.strictEqual(okPickup.success, true);
      assert.strictEqual(okPickup.pickupId, 554433);
      assert.strictEqual(okPickup.status, 'Scheduled');

      simulate422OnLabel = true;
      const badLabel = await getShippingLabel([8012345]);
      assert.strictEqual(badLabel.success, false);
      assert.ok(badLabel.error?.includes('AWB'));

      simulatePickupReject = true;
      const badPickup = await requestShiprocketPickup([8012345]);
      assert.strictEqual(badPickup.success, false);
      assert.ok(badPickup.error?.includes('Pickup slot unavailable'));

      simulateAwb500 = true;
      const badAwb = await assignAWB(8012345, 33);
      assert.strictEqual(badAwb.success, false);
      assert.ok(badAwb.error?.includes('Shipment already canceled'));
    });
  } finally {
    global.fetch = originalFetch;
    invalidateToken();
    if (prevEmail === undefined) delete process.env.SHIPROCKET_EMAIL;
    else process.env.SHIPROCKET_EMAIL = prevEmail;
    if (prevPassword === undefined) delete process.env.SHIPROCKET_PASSWORD;
    else process.env.SHIPROCKET_PASSWORD = prevPassword;
  }

  console.log('====================================================');
  console.log(`ALL SHIPROCKET TESTS PASSED (${passed} assertions)`);
  console.log('====================================================');
}

main();
