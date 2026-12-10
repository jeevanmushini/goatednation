import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '../../../../lib/auth/adminAuth';
import {
  getAllOrdersFromNeon,
  getProductsFromNeon,
  getCmsDataFromNeon,
} from '../../../../lib/db/neon';
import { Product } from '../../../../types/product';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) return auth.response;

  try {
    const sp = req.nextUrl.searchParams;
    const page = parseInt(sp.get('page') || '1', 10);
    const limit = parseInt(sp.get('limit') || '25', 10);
    const status = sp.get('status') || 'ALL';
    const search = sp.get('search') || undefined;

    const result = await getAllOrdersFromNeon({ page, limit, status, search });

    let catalog: Product[] = await getProductsFromNeon().catch(() => []);
    if (!catalog || catalog.length === 0) {
      const cms = await getCmsDataFromNeon<{ products?: Product[] }>().catch(() => null);
      if (cms?.products) catalog = cms.products;
    }

    const byId = new Map<string, Product>();
    const byTitle = new Map<string, Product>();
    for (const p of catalog) {
      if (p.id) byId.set(p.id, p);
      if (p.title) byTitle.set(p.title.trim().toLowerCase(), p);
    }

    const enrichedOrders = result.orders.map((order) => {
      if (!Array.isArray(order.items) || order.items.length === 0) return order;
      const items = order.items.map((rawItem) => {
        const item = rawItem as Record<string, unknown>;
        const productId = typeof item.productId === 'string' ? item.productId : undefined;
        const sku = typeof item.sku === 'string' ? item.sku : undefined;
        const baseSkuId = sku?.includes('-') ? sku.split('-').slice(0, -1).join('-') : sku;
        const titleKey = (
          typeof item.name === 'string'
            ? item.name
            : typeof item.title === 'string'
            ? item.title
            : ''
        )
          .trim()
          .toLowerCase();

        const prod =
          (productId ? byId.get(productId) : undefined) ||
          (sku ? byId.get(sku) : undefined) ||
          (baseSkuId ? byId.get(baseSkuId) : undefined) ||
          (titleKey ? byTitle.get(titleKey) : undefined);

        const existingImage = typeof item.image === 'string' && item.image.trim() ? item.image : undefined;
        const fallbackImage = prod?.images?.[0];

        return {
          ...item,
          ...(productId || prod?.id ? { productId: productId || prod?.id } : {}),
          ...(existingImage || fallbackImage ? { image: existingImage || fallbackImage } : {}),
        };
      });
      return { ...order, items };
    });

    return NextResponse.json({
      success: true,
      orders: enrichedOrders,
      total: result.total,
      metrics: result.metrics,
      page,
      limit,
    });
  } catch (error) {
    console.error('[Admin Orders API] GET error:', error);
    return NextResponse.json({ success: false, error: 'Failed to load orders' }, { status: 500 });
  }
}
