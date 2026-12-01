'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Image from 'next/image';

interface ProductHoverImageStackProps {
  images: string[];
  alt: string;
  isHovered: boolean;
  sizes?: string;
  className?: string;
  showIndicators?: boolean;
}

/**
 * Displays primary product image at rest and cycles smoothly through all secondary
 * hover/gallery images when the parent card is hovered.
 */
export const ProductHoverImageStack: React.FC<ProductHoverImageStackProps> = ({
  images,
  alt,
  isHovered,
  sizes = '(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw',
  className = '',
  showIndicators = true,
}) => {
  const uniqueImages = useMemo(() => {
    const cleaned = (images || []).map((u) => (u || '').trim()).filter(Boolean);
    const deduped = Array.from(new Set(cleaned));
    return deduped.length > 0 ? deduped : ['/images/placeholder-product.svg'];
  }, [images]);

  const [cycleOffset, setCycleOffset] = useState(0);

  useEffect(() => {
    if (!isHovered || uniqueImages.length <= 1) {
      return;
    }

    // Snap immediately to the first alternate hover image, then cycle if 3+ images exist
    const startId = requestAnimationFrame(() => {
      setCycleOffset(1);
    });

    let intervalId: ReturnType<typeof setInterval> | null = null;
    if (uniqueImages.length > 2) {
      intervalId = setInterval(() => {
        setCycleOffset((prev) => (prev + 1) % uniqueImages.length);
      }, 1050);
    }

    return () => {
      cancelAnimationFrame(startId);
      if (intervalId) clearInterval(intervalId);
    };
  }, [isHovered, uniqueImages.length]);

  const activeIndex = isHovered && uniqueImages.length > 1 ? cycleOffset % uniqueImages.length : 0;

  return (
    <div className={`relative w-full h-full overflow-hidden ${className}`}>
      {uniqueImages.map((src, idx) => {
        const isActive = idx === activeIndex;
        return (
          <Image
            key={`${src}-${idx}`}
            src={src}
            alt={idx === 0 ? alt : `${alt} view ${idx + 1}`}
            fill
            sizes={sizes}
            unoptimized={
              src.startsWith('data:') ||
              src.startsWith('/uploads/') ||
              !src.startsWith('/images/')
            }
            className={`object-cover object-center transition-all duration-500 ease-out ${
              idx > 0 ? 'absolute inset-0' : ''
            } ${isActive ? 'opacity-100 scale-100' : 'opacity-0 scale-105 pointer-events-none'}`}
          />
        );
      })}

      {/* Minimalist segmented indicator bars when multiple hover images are available */}
      {showIndicators && uniqueImages.length > 1 && (
        <div
          className={`absolute top-2.5 left-2.5 right-10 z-10 flex items-center gap-1 transition-opacity duration-200 pointer-events-none ${
            isHovered ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {uniqueImages.map((_, idx) => (
            <span
              key={idx}
              className={`h-0.5 flex-1 rounded-full transition-colors duration-200 ${
                idx === activeIndex ? 'bg-black' : 'bg-black/25'
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
};
