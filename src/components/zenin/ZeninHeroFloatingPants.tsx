'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { useCmsStore, toProductSlug } from '../../lib/cms/cmsStore';
import { INITIAL_HERO_BOTTOMS } from '../../lib/cms/initialCmsData';
import { CmsHeroBottomItem } from '../../types/cms';
import { Product } from '../../types/product';

interface BottomHeroItem {
  id: string;
  name: string;
  image: string;
  link: string;
}

interface ZeninHeroFloatingPantsProps {
  initialBottoms?: CmsHeroBottomItem[];
  initialBackgroundImage?: string;
  initialProducts?: Product[];
}

function resolveSilhouetteLink(
  rawLink: string | undefined,
  itemName: string,
  itemImage: string,
  products: Product[]
): string {
  const cleanLink = (rawLink || '').trim();
  if (cleanLink.startsWith('/products/')) return cleanLink;

  if (products.length > 0) {
    // 1. Direct match by primary cover image (images[0])
    if (itemImage) {
      const byPrimaryImage = products.find((p) => (p.images || [])[0] === itemImage);
      if (byPrimaryImage) return `/products/${byPrimaryImage.slug}`;
    }

    // 2. Match by silhouette name keyword (e.g. "white", "grey", "black", "berserk")
    const tokens = (itemName || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3 && t !== 'new' && t !== 'silhouette' && t !== 'drop' && t !== 'custom');

    if (tokens.length > 0) {
      let best: Product | null = null;
      let bestScore = 0;
      for (const p of products) {
        const hay = `${p.title} ${p.slug} ${p.anime} ${p.category}`.toLowerCase();
        let score = 0;
        for (const tok of tokens) {
          if (hay.includes(tok)) score++;
        }
        if (score > bestScore) {
          bestScore = score;
          best = p;
        }
      }
      if (best && bestScore > 0) {
        return `/products/${best.slug}`;
      }
    }

    // 3. Fallback: match by any secondary gallery image URL
    if (itemImage) {
      const byGalleryImage = products.find((p) => (p.images || []).includes(itemImage));
      if (byGalleryImage) return `/products/${byGalleryImage.slug}`;
    }
  }

  return cleanLink || '/collections';
}

const FALLBACK_HERO_BOTTOMS: BottomHeroItem[] = INITIAL_HERO_BOTTOMS.map((b, idx) => ({
  id: b.id || `b-${idx + 1}`,
  name: b.name,
  image: b.image,
  link: b.link || '/collections',
}));

// Base position parameters based on relative offset from active center item (-3 to +3)
const DESKTOP_POSITIONS: Record<number, { x: number; y: number; scale: number; rotate: number; zIndex: number; opacity: number }> = {
  [-3]: { x: -44, y: 26, scale: 0.78, rotate: -12, zIndex: 10, opacity: 0.5 },
  [-2]: { x: -30, y: 14, scale: 0.85, rotate: -8, zIndex: 15, opacity: 0.78 },
  [-1]: { x: -16, y: 5, scale: 0.92, rotate: -4, zIndex: 22, opacity: 0.94 },
  [0]: { x: 0, y: 0, scale: 1.08, rotate: 0, zIndex: 30, opacity: 1.0 },
  [1]: { x: 16, y: 5, scale: 0.92, rotate: 4, zIndex: 22, opacity: 0.94 },
  [2]: { x: 30, y: 14, scale: 0.85, rotate: 8, zIndex: 15, opacity: 0.78 },
  [3]: { x: 44, y: 26, scale: 0.78, rotate: 12, zIndex: 10, opacity: 0.5 },
};

const MOBILE_POSITIONS: Record<number, { x: number; y: number; scale: number; rotate: number; zIndex: number; opacity: number }> = {
  [-2]: { x: -86, y: 24, scale: 0.56, rotate: -12, zIndex: 10, opacity: 0.25 },
  [-1]: { x: -58, y: 14, scale: 0.8, rotate: -6, zIndex: 20, opacity: 0.72 },
  [0]: { x: 0, y: 0, scale: 1.12, rotate: 0, zIndex: 30, opacity: 1.0 },
  [1]: { x: 58, y: 14, scale: 0.8, rotate: 6, zIndex: 20, opacity: 0.72 },
  [2]: { x: 86, y: 24, scale: 0.56, rotate: 12, zIndex: 10, opacity: 0.25 },
};

export const ZeninHeroFloatingPants: React.FC<ZeninHeroFloatingPantsProps> = ({
  initialBottoms,
  initialBackgroundImage,
  initialProducts,
}) => {
  const isDraft = useCmsStore((state) => state.isDraft);
  const cmsBottoms = useCmsStore((state) => state.heroBottoms);
  const cmsProducts = useCmsStore((state) => state.products);
  const cmsBgImage = useCmsStore((state) => state.settings?.heroBackgroundImage);
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(typeof window !== 'undefined' && window.innerWidth < 768);
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Synchronize store immediately with authoritative server-rendered items to eliminate any hydration delay
  useEffect(() => {
    if (initialBottoms && initialBottoms.length > 0 && !isDraft) {
      useCmsStore.setState({ heroBottoms: initialBottoms });
    }
  }, [initialBottoms, isDraft]);

  // Stable authoritative source of truth:
  // 1. In active draft editing mode (admin panel), use cmsBottoms.
  // 2. On storefront with initialBottoms from SSR, use initialBottoms (guarantees ZERO flicker/glitch on refresh).
  // 3. Fallback to cmsBottoms or FALLBACK_HERO_BOTTOMS.
  const stageBackgroundImage = isDraft
    ? cmsBgImage || ''
    : cmsBgImage || initialBackgroundImage || '';

  const availableProducts = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of initialProducts || []) {
      if (p?.id) map.set(p.id, p);
    }
    for (const p of cmsProducts || []) {
      if (p?.id) map.set(p.id, p);
    }
    return Array.from(map.values());
  }, [initialProducts, cmsProducts]);

  const items: BottomHeroItem[] = useMemo(() => {
    const rawList =
      (isDraft && cmsBottoms && cmsBottoms.length > 0)
        ? cmsBottoms
        : (initialBottoms && initialBottoms.length > 0)
        ? initialBottoms
        : (cmsBottoms && cmsBottoms.length > 0)
        ? cmsBottoms
        : FALLBACK_HERO_BOTTOMS;

    return rawList.map((cmsItem, idx) => {
      const fb = FALLBACK_HERO_BOTTOMS[idx] || FALLBACK_HERO_BOTTOMS[0];
      const rawCms = cmsItem as CmsHeroBottomItem;
      const name = cmsItem.name || fb.name;
      const image = cmsItem.image && cmsItem.image.trim() !== '' ? cmsItem.image : fb.image;

      let resolvedHref = '';
      if (rawCms.productSlug) {
        resolvedHref = `/products/${rawCms.productSlug}`;
      } else if (rawCms.link && rawCms.link.startsWith('/products/')) {
        resolvedHref = rawCms.link;
      } else {
        const nameNorm = name.trim().toLowerCase();
        const slugNorm = toProductSlug(name);
        const matched = availableProducts.find(
          (p) =>
            (rawCms.productId && p.id === rawCms.productId) ||
            p.slug === slugNorm ||
            p.title.toLowerCase() === nameNorm ||
            (nameNorm && p.slug.includes(nameNorm))
        );
        resolvedHref = matched
          ? `/products/${matched.slug}`
          : resolveSilhouetteLink(cmsItem.link || fb.link, name, image, availableProducts);
      }

      return {
        id: cmsItem.id || fb.id || `b-${idx + 1}`,
        name,
        image,
        link: resolvedHref,
      };
    });
  }, [initialBottoms, cmsBottoms, isDraft, availableProducts]);

  const total = items.length;

  // Center index: middle item
  const initialCenterIndex = useMemo(() => {
    return Math.floor(total / 2);
  }, [total]);

  const [activeIndex, setActiveIndex] = useState(initialCenterIndex);

  // Reset activeIndex to center when item count changes (e.g. after CMS hydration adds/removes items)
  const prevTotalRef = useRef(total);
  useEffect(() => {
    if (prevTotalRef.current !== total) {
      prevTotalRef.current = total;
      setActiveIndex(Math.floor(total / 2));
    }
  }, [total]);

  const isPointerDown = useRef(false);
  const startX = useRef(0);
  const startY = useRef(0);
  const isHorizontalDrag = useRef(false);
  const isVerticalScroll = useRef(false);
  const hasMoved = useRef(false);
  const lastWheelTime = useRef(0);

  const slideNext = useCallback(() => {
    setActiveIndex((prev) => (prev + 1) % total);
  }, [total]);

  const slidePrev = useCallback(() => {
    setActiveIndex((prev) => (prev - 1 + total) % total);
  }, [total]);

  // Pointer drag gestures (mouse click-and-drag + touch drag with directional lock)
  const handlePointerDown = (e: React.PointerEvent) => {
    isPointerDown.current = true;
    startX.current = e.clientX;
    startY.current = e.clientY;
    isHorizontalDrag.current = false;
    isVerticalScroll.current = false;
    hasMoved.current = false;
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isPointerDown.current || isVerticalScroll.current) return;
    const dx = e.clientX - startX.current;
    const dy = e.clientY - startY.current;

    // Detect gesture direction to avoid fighting native vertical page scroll
    if (!isHorizontalDrag.current && !isVerticalScroll.current) {
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 7) {
        isVerticalScroll.current = true;
        return;
      }
      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 7) {
        isHorizontalDrag.current = true;
        setIsDragging(true);
      }
    }

    if (isHorizontalDrag.current) {
      if (Math.abs(dx) > 8) {
        hasMoved.current = true;
      }
      setDragOffsetPx(dx);
    }
  };

  const handlePointerUp = () => {
    if (!isPointerDown.current) return;
    isPointerDown.current = false;
    setIsDragging(false);

    if (isHorizontalDrag.current) {
      const threshold = 35;
      if (dragOffsetPx < -threshold) {
        slideNext();
      } else if (dragOffsetPx > threshold) {
        slidePrev();
      }
    }
    setDragOffsetPx(0);
    isHorizontalDrag.current = false;
    isVerticalScroll.current = false;
    // Debounce resetting hasMoved so link onClick handlers can cleanly prevent default navigation
    setTimeout(() => {
      hasMoved.current = false;
    }, 120);
  };

  const handlePointerCancel = () => {
    isPointerDown.current = false;
    setIsDragging(false);
    setDragOffsetPx(0);
    isHorizontalDrag.current = false;
    isVerticalScroll.current = false;
    setTimeout(() => {
      hasMoved.current = false;
    }, 120);
  };

  // Trackpad / Horizontal Mousewheel Swipe gesture
  const handleWheel = (e: React.WheelEvent) => {
    if (Math.abs(e.deltaX) > 20) {
      const now = Date.now();
      if (now - lastWheelTime.current > 320) {
        if (e.deltaX > 20) {
          slideNext();
        } else if (e.deltaX < -20) {
          slidePrev();
        }
        lastWheelTime.current = now;
      }
    }
  };

  // Scoped keyboard navigation on carousel section

  // Global mouse up safety listener
  useEffect(() => {
    const onGlobalUp = () => {
      if (isPointerDown.current) {
        isPointerDown.current = false;
        setIsDragging(false);
        setDragOffsetPx(0);
        isHorizontalDrag.current = false;
        isVerticalScroll.current = false;
        setTimeout(() => {
          hasMoved.current = false;
        }, 120);
      }
    };
    window.addEventListener('pointerup', onGlobalUp);
    return () => window.removeEventListener('pointerup', onGlobalUp);
  }, []);

  const safeActiveIndex = Math.min(activeIndex, Math.max(0, items.length - 1));
  const activeItem = items[safeActiveIndex] || items[0] || FALLBACK_HERO_BOTTOMS[0];

  // Convert pixel drag offset to a dynamic percentage shift across the arc (normalized to viewport standard)
  const dragPercentShift = isMobile
    ? (dragOffsetPx / 360) * 45
    : (dragOffsetPx / 1000) * 85;

  return (
    <section
      tabIndex={0}
      aria-label="Featured silhouettes carousel"
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          slideNext();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          slidePrev();
        }
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onWheel={handleWheel}
      style={{ touchAction: 'pan-y' }}
      className={`relative w-full bg-[#FFFFFF] overflow-hidden select-none border-b border-[#EAEAEA] min-h-[560px] sm:min-h-[680px] md:min-h-[740px] lg:min-h-[820px] xl:min-h-[860px] flex flex-col justify-between py-6 transition-colors focus:outline-none ${
        isDragging ? 'cursor-grabbing' : 'cursor-grab'
      }`}
    >
      {/* Optional Admin-Configured Background Image */}
      {stageBackgroundImage && (
        <div className="absolute inset-0 z-0 pointer-events-none">
          <Image
            src={stageBackgroundImage}
            alt="Silhouettes Stage Background"
            fill
            priority
            sizes="100vw"
            unoptimized={!stageBackgroundImage.startsWith('/images/')}
            className="object-cover object-center"
          />
          <div className="absolute inset-0 bg-white/30" />
        </div>
      )}

      {/* 1. Centered Clean Top Label */}
      <div className="relative z-20 text-center pt-2 sm:pt-4 flex flex-col items-center">
        <span className="text-[10px] sm:text-[11px] font-mono tracking-[0.35em] text-[#777777] uppercase select-none">
          SILHOUETTES
        </span>
      </div>

      {/* 2. Panoramic Arc of Sliding Floating Stage */}
      <div className="relative z-20 w-full max-w-7xl mx-auto h-[440px] sm:h-[520px] md:h-[560px] lg:h-[620px] xl:h-[660px] flex items-center justify-center">
        {/* Left & Right Slide Arrow Buttons */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            slidePrev();
          }}
          aria-label="Previous silhouette"
          className="absolute left-1.5 sm:left-6 lg:left-12 top-1/2 -translate-y-1/2 z-35 w-8 h-8 sm:w-11 sm:h-11 rounded-full bg-white/95 hover:bg-black text-black hover:text-white border border-[#D5D5D5] flex items-center justify-center transition-all duration-200 shadow-md hover:scale-105 active:scale-95 cursor-pointer backdrop-blur-sm"
        >
          <ChevronLeft className="w-4 h-4 sm:w-5 sm:h-5" />
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            slideNext();
          }}
          aria-label="Next silhouette"
          className="absolute right-1.5 sm:right-6 lg:right-12 top-1/2 -translate-y-1/2 z-35 w-8 h-8 sm:w-11 sm:h-11 rounded-full bg-white/95 hover:bg-black text-black hover:text-white border border-[#D5D5D5] flex items-center justify-center transition-all duration-200 shadow-md hover:scale-105 active:scale-95 cursor-pointer backdrop-blur-sm"
        >
          <ChevronRight className="w-4 h-4 sm:w-5 sm:h-5" />
        </button>

        <div className="relative w-full h-full flex items-center justify-center">
          {items.map((item, idx) => {
            // Relative index from active center
            let rel = (idx - activeIndex) % total;
            if (rel > Math.floor(total / 2)) rel -= total;
            if (rel < -Math.floor(total / 2)) rel += total;

            const basePos = isMobile
              ? (MOBILE_POSITIONS[rel] || (rel > 0
                  ? { x: 120, y: 25, scale: 0.5, rotate: 12, zIndex: 2, opacity: 0 }
                  : { x: -120, y: 25, scale: 0.5, rotate: -12, zIndex: 2, opacity: 0 }))
              : (DESKTOP_POSITIONS[rel] || (rel > 0
                  ? { x: 55, y: 30, scale: 0.7, rotate: 15, zIndex: 5, opacity: 0 }
                  : { x: -55, y: 30, scale: 0.7, rotate: -15, zIndex: 5, opacity: 0 }));
            const isCenter = rel === 0;

            // Fluid real-time drag calculation
            const dynamicX = basePos.x + dragPercentShift;
            const dynamicRotate = basePos.rotate + dragPercentShift * 0.25;

            // Responsive visibility: items beyond 2 relative slots on mobile gracefully fade
            const isOuter = Math.abs(rel) > (isMobile ? 2 : 3);

            return (
              <motion.div
                key={item.id}
                initial={false}
                animate={{
                  left: `calc(50% + ${dynamicX}%)`,
                  top: `calc(48% + ${basePos.y}px)`,
                  scale: basePos.scale,
                  rotate: dynamicRotate,
                  zIndex: basePos.zIndex,
                  opacity: isOuter ? 0 : basePos.opacity,
                }}
                transition={{
                  type: 'spring',
                  stiffness: isDragging ? 450 : 280,
                  damping: isDragging ? 38 : 28,
                  mass: 0.6,
                }}
                className={`absolute -translate-x-1/2 -translate-y-1/2 ${
                  isOuter ? 'pointer-events-none' : 'pointer-events-auto'
                }`}
              >
                <Link
                  href={item.link}
                  className="block group relative cursor-pointer"
                  onClick={(e) => {
                    if (hasMoved.current) {
                      e.preventDefault();
                    }
                  }}
                  draggable={false}
                >
                  {/* Subtle float drifting animation (GPU transform, no conflict with hover) */}
                  <motion.div
                    className="relative w-[260px] sm:w-[320px] md:w-[370px] lg:w-[420px] xl:w-[460px] h-[380px] sm:h-[460px] md:h-[520px] lg:h-[580px] xl:h-[620px]"
                    animate={
                      isOuter
                        ? undefined
                        : {
                            y: [0, -8, 0],
                            rotate: [0, 0.4, 0],
                          }
                    }
                    transition={{
                      duration: isCenter ? 4.2 : 5.0 + (Math.abs(rel) % 3) * 0.4,
                      repeat: Infinity,
                      repeatType: 'reverse',
                      ease: 'easeInOut',
                      delay: Math.abs(rel) * 0.2,
                    }}
                  >
                    <div className="relative w-full h-full transition-transform duration-300 ease-out group-hover:scale-105 group-hover:-translate-y-2">
                      {item.image ? (
                        <Image
                          src={item.image}
                          alt={item.name}
                          fill
                          sizes="(max-width: 640px) 260px, (max-width: 768px) 320px, (max-width: 1024px) 370px, (max-width: 1280px) 420px, 460px"
                          className="object-contain pointer-events-none transition-all duration-300 [filter:drop-shadow(0_6px_8px_rgba(0,0,0,0.18))_drop-shadow(0_18px_24px_rgba(0,0,0,0.16))_drop-shadow(0_32px_42px_rgba(0,0,0,0.10))] group-hover:[filter:drop-shadow(0_10px_12px_rgba(0,0,0,0.22))_drop-shadow(0_26px_34px_rgba(0,0,0,0.18))_drop-shadow(0_45px_55px_rgba(0,0,0,0.12))]"
                          priority={isCenter}
                          draggable={false}
                          unoptimized={true}
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center bg-black/5 rounded-2xl border border-dashed border-[#CCCCCC] text-[#888888] font-mono text-xs">
                          <span>{item.name}</span>
                        </div>
                      )}
                    </div>
                  </motion.div>

                  {/* Dynamic Studio Ground Shadow Ellipse anchored beneath each silhouette */}
                  <motion.div
                    className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-[70%] h-4 rounded-[100%] pointer-events-none"
                    style={{
                      background:
                        'radial-gradient(ellipse at center, rgba(0,0,0,0.24) 0%, rgba(0,0,0,0.08) 50%, rgba(0,0,0,0) 80%)',
                      filter: 'blur(3.5px)',
                    }}
                    animate={
                      isOuter
                        ? undefined
                        : {
                            scaleX: [1, 0.88, 1],
                            opacity: [0.75, 0.5, 0.75],
                          }
                    }
                    transition={{
                      duration: isCenter ? 4.2 : 5.0 + (Math.abs(rel) % 3) * 0.4,
                      repeat: Infinity,
                      repeatType: 'reverse',
                      ease: 'easeInOut',
                      delay: Math.abs(rel) * 0.2,
                    }}
                  />
                </Link>
              </motion.div>
            );
          })}
        </div>
      </div>

      {/* 3. Active Centered Silhouette Title & Action Link */}
      <div className="relative z-30 pt-2 pb-2 text-center pointer-events-auto">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={activeItem.id}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}
            className="flex flex-col items-center space-y-1.5"
          >
            <h3 className="text-xs sm:text-sm font-mono uppercase tracking-[0.2em] text-black font-semibold">
              {activeItem.name}
            </h3>

            <Link
              href={activeItem.link}
              className="inline-flex items-center space-x-1.5 text-[10px] font-mono tracking-widest text-[#777777] hover:text-black uppercase transition-colors"
            >
              <span>VIEW PRODUCT</span>
              <ArrowRight className="w-3 h-3" />
            </Link>
          </motion.div>
        </AnimatePresence>

        {/* Carousel Pagination Dots */}
        <div className="flex items-center justify-center space-x-2 pt-4">
          {items.map((it, idx) => (
            <button
              key={it.id}
              onClick={() => setActiveIndex(idx)}
              aria-label={`Slide to ${it.name}`}
              className={`transition-all duration-300 rounded-full cursor-pointer ${
                activeIndex === idx
                  ? 'w-6 h-1.5 bg-black'
                  : 'w-1.5 h-1.5 bg-[#D5D5D5] hover:bg-[#888888]'
              }`}
            />
          ))}
        </div>
      </div>

      {/* 4. Minimalist collection archive link */}
      <div className="relative z-20 pb-1 text-center">
        <Link
          href="/collections"
          className="inline-block text-[9px] sm:text-[10px] font-mono tracking-[0.25em] text-[#999999] hover:text-black uppercase transition-colors"
        >
          &bull; EXPLORE FULL STREETWEAR COLLECTION &bull;
        </Link>
      </div>
    </section>
  );
};
