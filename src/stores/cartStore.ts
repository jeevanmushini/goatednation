import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { CartItem, CouponDiscount } from '../types/cart';
import { useCmsStore } from '../lib/cms/cmsStore';

interface CartState {
  items: CartItem[];
  isOpen: boolean;
  appliedCoupon: CouponDiscount | null;
  couponError: string | null;

  // Actions
  addItem: (item: Omit<CartItem, 'id'>, openDrawer?: boolean) => void;
  removeItem: (id: string) => void;
  updateQuantity: (id: string, delta: number) => void;
  setQuantity: (id: string, quantity: number) => void;
  clearCart: () => void;
  openDrawer: () => void;
  closeDrawer: () => void;
  toggleDrawer: () => void;
  applyCoupon: (code: string) => Promise<boolean>;
  removeCoupon: () => void;
  syncWithCatalog: () => void;

  // Computed values
  getSubtotal: () => number;
  getDiscount: () => number;
  getShipping: () => number;
  getTotal: () => number;
  getItemCount: () => number;
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      items: [],
      isOpen: false,
      appliedCoupon: null,
      couponError: null,

      addItem: (item, openDrawer = true) => {
        const id = `${item.productId}-${item.size}-${item.color}`;
        const cmsProduct = useCmsStore.getState().products.find((p) => p.id === item.productId);
        if (cmsProduct && !cmsProduct.inStock) return;
        const maxStock = cmsProduct?.stockCount != null ? Math.max(0, cmsProduct.stockCount) : Infinity;
        const existingIndex = get().items.findIndex((i) => i.id === id);

        if (existingIndex > -1) {
          const updatedItems = [...get().items];
          const nextQty = Math.min(maxStock, updatedItems[existingIndex].quantity + item.quantity);
          updatedItems[existingIndex] = { ...updatedItems[existingIndex], quantity: nextQty };
          set({ items: updatedItems, isOpen: openDrawer ? true : get().isOpen });
        } else {
          const nextQty = Math.min(maxStock, item.quantity);
          if (nextQty <= 0) return;
          set({
            items: [...get().items, { ...item, quantity: nextQty, id }],
            isOpen: openDrawer ? true : get().isOpen,
          });
        }
      },

      removeItem: (id) => {
        const nextItems = get().items.filter((i) => i.id !== id);
        const nextSubtotal = nextItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
        const coupon = get().appliedCoupon;
        const failsMin =
          coupon &&
          (nextItems.length === 0 ||
            (coupon.minOrderAmount != null && nextSubtotal < coupon.minOrderAmount));
        set({
          items: nextItems,
          appliedCoupon: failsMin ? null : coupon,
          couponError: failsMin && nextItems.length > 0 && coupon?.minOrderAmount
            ? `Coupon ${coupon.code} removed (minimum order ₹${coupon.minOrderAmount.toLocaleString('en-IN')}).`
            : failsMin
              ? null
              : get().couponError,
        });
      },

      updateQuantity: (id, delta) => {
        const products = useCmsStore.getState().products;
        const updatedItems = get().items
          .map((item) => {
            if (item.id === id) {
              const cmsProduct = products.find((p) => p.id === item.productId);
              const maxStock =
                cmsProduct?.stockCount != null ? Math.max(0, cmsProduct.stockCount) : Infinity;
              const newQuantity = Math.min(maxStock, item.quantity + delta);
              return newQuantity > 0 ? { ...item, quantity: newQuantity } : null;
            }
            return item;
          })
          .filter(Boolean) as CartItem[];

        const nextSubtotal = updatedItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
        const coupon = get().appliedCoupon;
        const failsMin =
          coupon &&
          (updatedItems.length === 0 ||
            (coupon.minOrderAmount != null && nextSubtotal < coupon.minOrderAmount));
        set({
          items: updatedItems,
          appliedCoupon: failsMin ? null : coupon,
          couponError: failsMin && updatedItems.length > 0 && coupon?.minOrderAmount
            ? `Coupon ${coupon.code} removed (minimum order ₹${coupon.minOrderAmount.toLocaleString('en-IN')}).`
            : failsMin
              ? null
              : get().couponError,
        });
      },

      setQuantity: (id, quantity) => {
        if (quantity <= 0) {
          get().removeItem(id);
          return;
        }
        const products = useCmsStore.getState().products;
        const updatedItems = get().items.map((item) => {
          if (item.id !== id) return item;
          const cmsProduct = products.find((p) => p.id === item.productId);
          const maxStock =
            cmsProduct?.stockCount != null ? Math.max(0, cmsProduct.stockCount) : Infinity;
          return { ...item, quantity: Math.min(maxStock, quantity) };
        });
        const nextSubtotal = updatedItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
        const coupon = get().appliedCoupon;
        const failsMin =
          coupon && coupon.minOrderAmount != null && nextSubtotal < coupon.minOrderAmount;
        set({
          items: updatedItems,
          appliedCoupon: failsMin ? null : coupon,
          couponError: failsMin && coupon?.minOrderAmount
            ? `Coupon ${coupon.code} removed (minimum order ₹${coupon.minOrderAmount.toLocaleString('en-IN')}).`
            : get().couponError,
        });
      },

      clearCart: () => set({ items: [], appliedCoupon: null }),

      openDrawer: () => set({ isOpen: true }),
      closeDrawer: () => set({ isOpen: false }),
      toggleDrawer: () => set({ isOpen: !get().isOpen }),

      applyCoupon: async (code: string) => {
        const normalized = code.trim().toUpperCase();
        if (!normalized) {
          set({ couponError: 'Please enter a coupon code.' });
          return false;
        }

        try {
          const subtotal = get().getSubtotal();
          const res = await fetch('/api/coupons/validate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code: normalized, subtotal }),
          });
          const data = await res.json();

          if (res.ok && data.valid) {
            set({
              appliedCoupon: {
                code: data.code,
                discountPercentage: data.discountType === 'PERCENT' ? data.discountValue : 0,
                discountType: data.discountType,
                discountValue: data.discountValue,
                minOrderAmount: data.minOrderAmount ?? null,
                maxDiscountAmount: data.maxDiscountAmount ?? null,
                description: data.description || `${data.code} applied`,
              },
              couponError: null,
            });
            return true;
          }

          set({ couponError: data.error || 'Invalid or expired coupon code.' });
          return false;
        } catch {
          set({ couponError: 'Could not verify coupon code. Please try again.' });
          return false;
        }
      },

      removeCoupon: () => set({ appliedCoupon: null, couponError: null }),

      syncWithCatalog: () => {
        const cmsState = useCmsStore.getState();
        const products = cmsState.products;
        if (!products || products.length === 0) return;
        const deletedSet = new Set(cmsState.deletedProductIds || []);
        const currentItems = get().items;
        if (currentItems.length === 0) return;

        let changed = false;
        const syncedItems: CartItem[] = [];
        for (const item of currentItems) {
          if (deletedSet.has(item.productId)) {
            changed = true;
            continue;
          }
          const prod = products.find((p) => p.id === item.productId);
          if (!prod) {
            syncedItems.push(item);
            continue;
          }
          if (!prod.inStock || (prod.stockCount != null && prod.stockCount <= 0)) {
            changed = true;
            continue;
          }
          const maxStock = prod.stockCount != null ? Math.max(1, prod.stockCount) : Infinity;
          const clampedQty = Math.min(maxStock, item.quantity);
          const nextPrice = Number(prod.price ?? item.price);
          const nextOrig = Number(prod.originalPrice ?? item.originalPrice);
          const nextImage = prod.images?.[0] || item.image;
          if (
            clampedQty !== item.quantity ||
            nextPrice !== item.price ||
            nextOrig !== item.originalPrice ||
            prod.title !== item.title ||
            nextImage !== item.image
          ) {
            changed = true;
          }
          syncedItems.push({
            ...item,
            title: prod.title || item.title,
            price: nextPrice,
            originalPrice: nextOrig,
            image: nextImage,
            quantity: clampedQty,
          });
        }
        if (changed) {
          set({ items: syncedItems });
        }
      },

      getSubtotal: () => {
        return get().items.reduce((sum, item) => sum + item.price * item.quantity, 0);
      },

      getDiscount: () => {
        const subtotal = get().getSubtotal();
        const coupon = get().appliedCoupon;
        if (!coupon || subtotal <= 0) return 0;

        let discount = 0;
        if (coupon.discountType === 'FLAT' && coupon.discountValue != null) {
          discount = Math.round(coupon.discountValue);
        } else {
          const pct = coupon.discountValue ?? coupon.discountPercentage ?? 0;
          discount = Math.round((subtotal * pct) / 100);
        }
        if (coupon.maxDiscountAmount != null && discount > coupon.maxDiscountAmount) {
          discount = Math.round(coupon.maxDiscountAmount);
        }
        return Math.min(subtotal, Math.max(0, discount));
      },

      getShipping: () => {
        const subtotal = get().getSubtotal();
        if (subtotal === 0) return 0;
        const settings = useCmsStore.getState().settings as
          | { freeShippingThreshold?: number; standardShippingRate?: number }
          | undefined;
        const threshold = Number(settings?.freeShippingThreshold ?? 999);
        const standardRate = Number(settings?.standardShippingRate ?? 99);
        return subtotal >= threshold ? 0 : standardRate;
      },

      getTotal: () => {
        const subtotal = get().getSubtotal();
        if (subtotal === 0) return 0;
        const discount = get().getDiscount();
        const shipping = get().getShipping();
        return Math.max(0, subtotal - discount + shipping);
      },

      getItemCount: () => {
        return get().items.reduce((sum, item) => sum + item.quantity, 0);
      },
    }),
    {
      name: 'goatednation-cart-storage',
      storage: createJSONStorage(() =>
        typeof window !== 'undefined'
          ? localStorage
          : {
            getItem: () => null,
            setItem: () => { },
            removeItem: () => { },
          }
      ),
      partialize: (state) => ({
        items: state.items,
        appliedCoupon: state.appliedCoupon,
      }),
    }
  )
);
