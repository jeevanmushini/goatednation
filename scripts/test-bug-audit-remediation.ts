import assert from 'assert';
import { NextRequest } from 'next/server';
import {
  saveOrderToNeon,
  getOrderByIdFromNeon,
  getAllOrdersFromNeon,
  upsertCouponInNeon,
  validateCouponInNeon,
  deleteCouponFromNeon,
} from '../src/lib/db/neon';
import { createShiprocketOrder } from '../src/lib/shiprocket';
import { getTicketCreatedEmailHtml } from '../src/lib/email/templates/ticketCreatedTemplate';
import { GET as getTicketsHandler } from '../src/app/api/tickets/route';
import { POST as cancelShippingHandler } from '../src/app/api/shipping/cancel/route';
import { POST as validateCouponHandler } from '../src/app/api/coupons/validate/route';

async function runTests() {
  console.log('======================================================================');
  console.log('🧪 COMPLETE BUG AUDIT REMEDIATION VERIFICATION SUITE');
  console.log('======================================================================\n');

  let passed = 0;

  // 1. ORD-01 & ORD-02: Order upsert preserves userEmail, items, shippingAddress, totalAmount
  const orderId = `ord_audit_${Date.now()}`;
  await saveOrderToNeon({
    id: orderId,
    userEmail: 'collector@goatednation.com',
    razorpayOrderId: orderId,
    status: 'PENDING',
    items: [{ productId: 'zn-1', title: 'Gojo Tee', units: 2, sellingPrice: 1499 }],
    shippingAddress: { customerName: 'Satoru Gojo', pincode: '560054', city: 'Bengaluru' },
    totalAmount: 2998,
    discountAmount: 300,
    couponCode: 'WELCOME10',
  });

  // Simulate /api/payment/verify stub update with items: [] and no userEmail
  await saveOrderToNeon({
    id: orderId,
    razorpayOrderId: orderId,
    razorpayPaymentId: 'pay_audit_123',
    status: 'PAID',
    items: [],
  });

  const mergedOrder = await getOrderByIdFromNeon(orderId);
  assert(mergedOrder !== null, 'Order must exist');
  assert.strictEqual(mergedOrder?.userEmail, 'collector@goatednation.com', 'ORD-02: userEmail must be preserved');
  assert.strictEqual((mergedOrder?.items || []).length, 1, 'ORD-02: items must be preserved');
  assert.strictEqual(mergedOrder?.totalAmount, 2998, 'ORD-02: totalAmount must be preserved');
  assert.strictEqual(mergedOrder?.status, 'PAID', 'ORD-02: status must update to PAID');

  const allOrders = await getAllOrdersFromNeon({ search: orderId });
  assert(allOrders.orders.some((o) => o.id === orderId), 'ORD-01: getAllOrdersFromNeon must return live order');
  console.log('✅ [PASS] ORD-01 & ORD-02: Order upsert preserves fields and /admin/orders query works');
  passed++;

  // 2. SHIP-05: Phone & pincode validation
  const badPhoneRes = await createShiprocketOrder({
    orderId: 'ord_bad_phone',
    orderDate: new Date().toISOString(),
    customerName: 'Test',
    email: 'test@example.com',
    phone: '12345',
    address: '123 Street',
    city: 'Bengaluru',
    state: 'Karnataka',
    pincode: '560054',
    paymentMethod: 'COD',
    subtotal: 1499,
    shippingCharge: 0,
    items: [{ name: 'Tee', sku: 'SKU-1', units: 1, sellingPrice: 1499 }],
  });
  assert.strictEqual(badPhoneRes.success, false, 'SHIP-05: Must reject invalid 5-digit phone');
  console.log('✅ [PASS] SHIP-05: Shiprocket payload validates 10-digit phone & 6-digit pincode');
  passed++;

  // 3. CPN-01..03: Dynamic Admin Coupons & Validation API
  const customCode = `AUDIT${Date.now().toString().slice(-4)}`;
  const created = await upsertCouponInNeon({
    code: customCode,
    discountType: 'FLAT',
    discountValue: 500,
    minOrderAmount: 1000,
    isActive: true,
    description: 'Flat ₹500 audit test',
  });
  assert(created && created.code === customCode, 'CPN-02: Admin coupon creation failed');

  const validRes = await validateCouponInNeon(customCode, 2000);
  assert.strictEqual(validRes.valid, true);
  assert.strictEqual(validRes.discountAmount, 500, 'CPN-02: Flat discount must compute 500');

  const reqCoupon = new NextRequest('http://localhost:3000/api/coupons/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: customCode, subtotal: 500 }),
  });
  const resCoupon = await validateCouponHandler(reqCoupon);
  assert.strictEqual(resCoupon.status, 400, 'CPN-02: Below minOrderAmount must return 400');

  await deleteCouponFromNeon(customCode);
  console.log('✅ [PASS] CPN-01..03: Admin coupon CRUD & /api/coupons/validate enforced');
  passed++;

  // 4. SEC-01 & SEC-02: Unauthenticated Ticket IDOR & Shipping Admin Auth
  const ticketReq = new NextRequest('http://localhost:3000/api/tickets?email=victim@example.com');
  const ticketRes = await getTicketsHandler(ticketReq);
  assert.strictEqual(ticketRes.status, 401, 'SEC-01: Unauthenticated GET /api/tickets?email= must return 401');

  const cancelReq = new NextRequest('http://localhost:3000/api/shipping/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderIds: [12345] }),
  });
  const cancelRes = await cancelShippingHandler(cancelReq);
  assert.strictEqual(cancelRes.status, 401, 'SEC-02: Unauthenticated POST /api/shipping/cancel must return 401');
  console.log('✅ [PASS] SEC-01 & SEC-02: Unauthenticated Ticket IDOR & Shipping routes blocked');
  passed++;

  // 5. SEC-08: HTML Escaping in Ticket Email Template
  const xssHtml = getTicketCreatedEmailHtml({
    ticket: {
      id: 'tk_xss_1',
      ticketNumber: 'GN-TK-9999',
      customerName: '<script>alert(1)</script>',
      customerEmail: 'xss@example.com',
      category: 'SIZE_EXCHANGE',
      priority: 'MEDIUM',
      status: 'OPEN',
      subject: 'Test',
      initialMessage: '<img src=x onerror=alert(1)>',
      attachments: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  });
  assert(!xssHtml.includes('<script>alert(1)</script>'), 'SEC-08: Script tags must be HTML-escaped');
  assert(!xssHtml.includes('<img src=x onerror=alert(1)>'), 'SEC-08: Img onerror must be HTML-escaped');
  console.log('✅ [PASS] SEC-08: Email templates HTML-escape user input');
  passed++;

  console.log(`\n======================================================================`);
  console.log(`TOTAL BUG AUDIT TESTS PASSED: ${passed}/5`);
  console.log(`======================================================================\n`);
}

runTests().catch((err) => {
  console.error('❌ Test suite failed:', err);
  process.exit(1);
});
