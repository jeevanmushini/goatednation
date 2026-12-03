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
        const existingIndex = get().items.findIndex((i) => i.id === id);

        if (existingIndex > -1) {
          const updatedItems = [...get().items];
          updatedItems[existingIndex].quantity += item.quantity;
          set({ items: updatedItems, isOpen: openDrawer ? true : get().isOpen });
        } else {
          set({
            items: [...get().items, { ...item, id }],
            isOpen: openDrawer ? true : get().isOpen,
          });
        }
      },

      removeItem: (id) => {
        set({ items: get().items.filter((i) => i.id !== id) });
      },

      updateQuantity: (id, delta) => {
        const updatedItems = get().items
          .map((item) => {
            if (item.id === id) {
              const newQuantity = item.quantity + delta;
              return newQuantity > 0 ? { ...item, quantity: newQuantity } : null;
            }
            return item;
          })
          .filter(Boolean) as CartItem[];

        set({ items: updatedItems });
      },

      setQuantity: (id, quantity) => {
        if (quantity <= 0) {
          get().removeItem(id);
          return;
        }
        const updatedItems = get().items.map((item) =>
          item.id === id ? { ...item, quantity } : item
        );
        set({ items: updatedItems });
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
                maxDiscountAmount: data.maxDiscountAmount,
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
          ? sessionStorage
          : {
              getItem: () => null,
              setItem: () => {},
              removeItem: () => {},
            }
      ),
      partialize: (state) => ({
        items: state.items,
        appliedCoupon: state.appliedCoupon,
      }),
    }
  )
);
