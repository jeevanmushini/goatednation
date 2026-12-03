import assert from 'assert';
import { useCmsStore, parsePriceNumber, toProductSlug } from '../src/lib/cms/cmsStore';
import { INITIAL_HERO_BOTTOMS } from '../src/lib/cms/initialCmsData';

async function runTests() {
  console.log('======================================================================');
  console.log('🧪 FLOATING HOODIES <-> PRODUCT CATALOG UNIFIED SYNC TESTS');
  console.log('======================================================================\n');

  let passed = 0;

  // 1. Helpers
  assert.strictEqual(parsePriceNumber('Rs. 2,499'), 2499);
  assert.strictEqual(parsePriceNumber('₹1,999'), 1999);
  assert.strictEqual(toProductSlug('Gojo Hollow Hoodie'), 'gojo-hollow-hoodie');
  console.log('✅ [PASS] Helpers: parsePriceNumber & toProductSlug work cleanly');
  passed++;

  // 2. INITIAL_HERO_BOTTOMS no longer point to /collections
  for (const b of INITIAL_HERO_BOTTOMS) {
    assert(b.link && b.link.startsWith('/products/'), `Initial silhouette ${b.id} must link to /products/...`);
  }
  console.log('✅ [PASS] Initial Data: INITIAL_HERO_BOTTOMS link directly to /products/<slug>');
  passed++;

  // 3. addHeroBottom auto-creates a linked Product
  const store = useCmsStore.getState();
  store.addHeroBottom({
    name: 'Gojo Hollow Hoodie',
    kanji: '新 // HOLLOW PURPLE',
    price: 'Rs. 2,499',
    image: 'https://res.cloudinary.com/bu4oxldy/image/upload/v1795179472/berserk-hoodie/oycsjwff2wkzukvqhjom.jpg',
    color: 'Onyx Black',
    badge: 'NEW DROP',
  });

  const afterAdd = useCmsStore.getState();
  const addedBottom = afterAdd.heroBottoms.find((b) => b.name === 'Gojo Hollow Hoodie');
  assert(addedBottom, 'Added heroBottom must exist');
  assert(addedBottom?.productId, 'Added heroBottom must have productId');
  assert.strictEqual(addedBottom?.productSlug, 'gojo-hollow-hoodie');
  assert.strictEqual(addedBottom?.link, '/products/gojo-hollow-hoodie');

  const syncedProduct = afterAdd.products.find((p) => p.id === addedBottom?.productId);
  assert(syncedProduct, 'Corresponding Product must be auto-created in cmsStore.products');
  assert.strictEqual(syncedProduct?.price, 2499);
  assert.strictEqual(syncedProduct?.category, 'hoodies');
  console.log('✅ [PASS] Forward Sync: addHeroBottom auto-creates Product & sets /products/<slug>');
  passed++;

  // 4. updateHeroBottom syncs price & title to linked Product
  useCmsStore.getState().updateHeroBottom(addedBottom!.id, {
    name: 'Gojo Hollow Oversized Hoodie',
    price: 'Rs. 2,799',
  });
  const afterEdit = useCmsStore.getState();
  const updatedProd = afterEdit.products.find((p) => p.id === addedBottom?.productId);
  assert.strictEqual(updatedProd?.title, 'Gojo Hollow Oversized Hoodie');
  assert.strictEqual(updatedProd?.price, 2799);
  console.log('✅ [PASS] Forward Update Sync: updateHeroBottom updates linked Product');
  passed++;

  // 5. Reverse Sync: updateProduct updates linked heroBottom
  useCmsStore.getState().updateProduct(addedBottom!.productId!, {
    title: 'Gojo V2 Hoodie',
    price: 2999,
    slug: 'gojo-v2-hoodie',
  });
  const afterReverse = useCmsStore.getState();
  const reverseBottom = afterReverse.heroBottoms.find((b) => b.id === addedBottom!.id);
  assert.strictEqual(reverseBottom?.name, 'Gojo V2 Hoodie');
  assert.strictEqual(reverseBottom?.price, 'Rs. 2,999');
  assert.strictEqual(reverseBottom?.link, '/products/gojo-v2-hoodie');
  console.log('✅ [PASS] Reverse Sync: updateProduct updates linked heroBottom');
  passed++;

  console.log(`\n======================================================================`);
  console.log(`TOTAL SYNC TESTS PASSED: ${passed}/5`);
  console.log(`======================================================================\n`);
}

runTests().catch((err) => {
  console.error('❌ Sync test failed:', err);
  process.exit(1);
});
