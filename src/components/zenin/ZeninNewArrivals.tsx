'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useCartStore } from '../../stores/cartStore';
import { useCmsStore } from '../../lib/cms/cmsStore';
import { Product, ProductSize, ProductColor } from '../../types/product';
import { ProductHoverImageStack } from '../product/ProductHoverImageStack';

interface ZeninProduct {
  id: string;
  slug: string;
  title: string;
  anime: string;
  price: number;
  originalPrice: number;
  badge: string;
  images: string[];
  category: string;
  sizes: ProductSize[];
  colors: ProductColor[];
  inStock: boolean;
}

interface ZeninNewArrivalsProps {
  initialProducts?: Product[];
}

export const ZeninNewArrivals: React.FC<ZeninNewArrivalsProps> = ({ initialProducts }) => {
  const addItem = useCartStore((state) => state.addItem);
  const openDrawer = useCartStore((state) => state.openDrawer);
  const cmsProducts = useCmsStore((state) => state.products);
  const deletedProductIds = useCmsStore((state) => state.deletedProductIds || []);

  // Dynamic source of truth: merge client store (with latest admin drops) and server initialProducts
  // Prioritizing the 3 updated hoodies and custom admin drops at the very front!
  const activeProducts = React.useMemo(() => {
    const deletedSet = new Set(deletedProductIds);
    const priorityList: Product[] = [];
    const regularList: Product[] = [];
    const seen = new Set<string>();

    const processItem = (p: Product) => {
      if (!p || !p.id || deletedSet.has(p.id) || seen.has(p.id)) return;
      seen.add(p.id);
      const isCustomDrop = !p.id.startsWith('zn-') || p.id.startsWith('as-') || Boolean(p.isNewDrop);
      const isHoodieOrFeatured =
        p.category === 'hoodies' ||
        p.id === 'zn-49' ||
        p.id === 'zn-50' ||
        p.id === 'zn-98' ||
        /hoodie|sweatshirt/i.test(p.title);

      if (isCustomDrop || isHoodieOrFeatured) {
        priorityList.push(p);
      } else {
        regularList.push(p);
      }
    };

    // 1. Live client store first, then server-published fallback
    if (cmsProducts && cmsProducts.length > 0) {
      cmsProducts.forEach(processItem);
    }
    if (initialProducts && initialProducts.length > 0) {
      initialProducts.forEach(processItem);
    }

    // Priority drops (3 hoodies & admin custom drops) ALWAYS stay at the very beginning!
    return [...priorityList, ...regularList];
  }, [cmsProducts, deletedProductIds, initialProducts]);

  // Compute products to display in the New Arrivals grid dynamically from active Neon DB / CMS products
  const products: ZeninProduct[] = React.useMemo(() => {
    return activeProducts.slice(0, 12).map((p: Product) => ({
      id: p.id,
      slug: p.slug,
      title: p.title,
      anime: p.anime || 'Tokyo Editorial',
      price: p.price,
      originalPrice: p.originalPrice || Math.round(p.price * 1.4),
      badge: p.badge || (p.isNewDrop ? 'NEW DROP' : 'FEATURED'),
      images:
        p.images && p.images.length > 0
          ? p.images
          : ['/images/placeholder-product.svg'],
      category: p.category,
      sizes: p.sizes && p.sizes.length > 0 ? p.sizes : ['L'],
      colors: p.colors && p.colors.length > 0 ? p.colors : [{ name: 'Onyx Black', hex: '#111111', class: 'bg-[#111111]' }],
      inStock: p.inStock !== false && (p.stockCount == null || p.stockCount > 0),
    }));
  }, [activeProducts]);

  const handleQuickAdd = (p: ZeninProduct, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!p.inStock) return;
    addItem(
      {
        productId: p.id,
        slug: p.slug,
        title: p.title,
        anime: p.anime,
        price: p.price,
        originalPrice: p.originalPrice,
        image: p.images[0] || '/images/placeholder-product.svg',
        size: p.sizes[0] || 'L',
        color: p.colors[0]?.name || 'Onyx Black',
        quantity: 1,
      },
      true
    );
    openDrawer();
  };

  return (
    <section id="new-arrivals" className="bg-[#FFFFFF] py-16 px-4 sm:px-6 lg:px-8 border-b border-[#EAEAEA] scroll-mt-20">
      <div className="max-w-7xl mx-auto">
        {/* Section Heading: NEW ARRIVAL / 新品上市 */}
        <div className="mb-8">
          <h2 className="text-xl sm:text-2xl font-mono font-bold text-black tracking-wider flex items-center space-x-2">
            <span>NEW ARRIVAL</span>
            <span className="text-[#888888]">/</span>
            <span className="font-normal text-base text-[#444444]">新品上市</span>
          </h2>
        </div>

        {/* 4-Column Product Grid */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
          {products.map((product) => (
            <ProductCard key={product.id} product={product} onQuickAdd={handleQuickAdd} />
          ))}
        </div>

        {/* View All Button */}
        <div className="mt-12 text-center">
          <Link
            href="/collections"
            className="inline-block px-8 py-2.5 rounded-lg border border-[#D0D0D0] hover:border-black bg-white hover:bg-black text-black hover:text-white text-xs font-sans font-medium transition-all duration-200"
          >
            View all
          </Link>
        </div>
      </div>
    </section>
  );
};

// Sub-component for individual card with multi-image hover transition
const ProductCard: React.FC<{
  product: ZeninProduct;
  onQuickAdd: (p: ZeninProduct, e: React.MouseEvent) => void;
}> = ({ product, onQuickAdd }) => {
  const [isHovered, setIsHovered] = useState(false);

  return (
    <div
      className="group flex flex-col justify-between"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <div className="relative w-full aspect-[3/4] overflow-hidden rounded-md bg-[#F4F4F4] mb-3">
        <Link href={`/products/${product.slug}`} className="block w-full h-full">
          <ProductHoverImageStack
            images={product.images}
            alt={product.title}
            isHovered={isHovered}
          />

          {/* Crimson Red Discount Badge in Bottom-Left Corner */}
          <div className="absolute bottom-2 left-2 z-10">
            <span className="bg-[#8B1D1D] text-white font-mono text-[9px] sm:text-[10px] font-bold px-2 py-0.5 rounded tracking-wider">
              {product.badge}
            </span>
          </div>
        </Link>

        {/* Quick Add overlay button (sibling to Link, never nested) */}
        <button
          type="button"
          disabled={!product.inStock}
          onClick={(e) => onQuickAdd(product, e)}
          className="absolute bottom-2 right-2 z-10 px-2.5 py-1 bg-black/90 hover:bg-black text-white text-[9px] sm:text-[10px] font-mono uppercase tracking-wider rounded opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-all duration-200 shadow-md active:scale-95 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {product.inStock ? '+ Quick Add' : 'Sold Out'}
        </button>
      </div>

      <Link href={`/products/${product.slug}`} className="block">
        {/* Product Info */}
        <div className="space-y-1">
          <h3 className="text-[11px] sm:text-xs font-mono font-bold text-[#111111] uppercase tracking-wider line-clamp-1 group-hover:text-[#DC2626] transition-colors">
            {product.title}
          </h3>

          <div className="flex items-center space-x-2 text-[11px] sm:text-xs font-mono">
            <span className="text-[#888888] line-through">
              Rs. {product.originalPrice.toLocaleString('en-IN')}
            </span>
            <span className="text-black font-bold">
              Rs. {product.price.toLocaleString('en-IN')}
            </span>
          </div>
        </div>
      </Link>
    </div>
  );
};
