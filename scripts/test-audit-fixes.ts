import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  generateSalt,
  hashPassword,
  verifyPassword,
  signCartRecoveryToken,
  verifyCartRecoveryToken,
} from '../src/lib/auth/jwt';
import { escapeHtml } from '../src/lib/email/templates/baseTemplate';
import {
  isOrderTransitionAllowed,
  mapShiprocketStatus,
  isCodOrder,
} from '../src/lib/shiprocket';
import { verifyRazorpayPayment } from '../src/lib/razorpay';

function runTests() {
  let passed = 0;

  // 1. Password hashing & verifyPassword argument order (password, salt, hash)
  const salt = generateSalt();
  const hash = hashPassword('Str0ngPass!2026', salt);
  assert.equal(verifyPassword('Str0ngPass!2026', salt, hash), true, 'verifyPassword should match valid password');
  assert.equal(verifyPassword('WrongPass', salt, hash), false, 'verifyPassword should reject wrong password');
  passed++;

  // 2. Cart recovery HMAC token signing & verification
  const cartId = 'cart_test_12345';
  const token = signCartRecoveryToken(cartId);
  assert.equal(verifyCartRecoveryToken(cartId, token), true, 'Valid cart recovery token should verify');
  assert.equal(verifyCartRecoveryToken(cartId, 'tampered_token'), false, 'Tampered token must fail');
  assert.equal(verifyCartRecoveryToken('other_cart', token), false, 'Mismatched cartId must fail');
  passed++;

  // 3. HTML escaping in email templates
  const xssInput = `<script>alert("xss")</script> & 'quote'`;
  const escaped = escapeHtml(xssInput);
  assert.equal(escaped.includes('<script>'), false, 'escapeHtml must neutralize <script>');
  assert.equal(
    escaped,
    '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;quote&#39;',
    'escapeHtml should encode all HTML special chars'
  );
  passed++;

  // 4. Shiprocket status mapping & NDR rank progression
  assert.equal(mapShiprocketStatus('UNDELIVERED'), 'NDR');
  assert.equal(mapShiprocketStatus('RTO INITIATED'), 'RTO');
  assert.equal(mapShiprocketStatus('CANCELLED'), 'CANCELLED');
  assert.equal(mapShiprocketStatus('DELIVERED'), 'DELIVERED');
  assert.equal(isOrderTransitionAllowed('NDR', 'OUT_FOR_DELIVERY'), true, 'NDR should allow progression to OUT_FOR_DELIVERY');
  assert.equal(isOrderTransitionAllowed('NDR', 'DELIVERED'), true, 'NDR should allow progression to DELIVERED');
  assert.equal(isOrderTransitionAllowed('DELIVERED', 'IN_TRANSIT'), false, 'DELIVERED must not regress to IN_TRANSIT');
  assert.equal(isOrderTransitionAllowed('DELIVERED', 'RETURN_REQUESTED'), true, 'DELIVERED should allow RETURN_REQUESTED');
  passed++;

  // 5. COD vs Prepaid order detection
  assert.equal(isCodOrder({ id: 'AS-123456', shippingAddress: { paymentMethod: 'COD' } }), true);
  assert.equal(isCodOrder({ id: 'order_abc123', shippingAddress: {} }), false, 'PENDING Razorpay order must not be treated as COD');
  assert.equal(isCodOrder({ id: 'order_abc123', razorpayPaymentId: 'pay_123', shippingAddress: {} }), false);
  passed++;

  // 6. Razorpay HMAC signature verification (with live secret)
  const prevSecret = process.env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_KEY_SECRET = 'rzp_test_secret_for_unit_test_12345';
  const orderId = 'order_unit_123';
  const paymentId = 'pay_unit_456';
  const validSig = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  assert.equal(
    verifyRazorpayPayment({
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: validSig,
    }).verified,
    true,
    'Valid Razorpay HMAC signature should verify'
  );
  assert.equal(
    verifyRazorpayPayment({
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: 'deadbeef',
    }).verified,
    false,
    'Invalid Razorpay HMAC signature must fail'
  );
  if (prevSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
  else process.env.RAZORPAY_KEY_SECRET = prevSecret;
  passed++;

  console.log(`ALL ${passed} AUDIT FIX TEST SUITES PASSED.`);
}

runTests();
