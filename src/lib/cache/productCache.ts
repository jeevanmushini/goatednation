/**
 * Centralized Redis (Upstash / Vercel KV) + In-Memory Product & CMS Cache Layer
 *
 * Implements Cache-Aside Pattern:
 * 1. Sub-1ms in-memory cache for process lifetime / SSR
 * 2. Sub-5ms Upstash Redis REST query across edge lambdas
 * 3. Graceful fallback directly to Neon Postgres on cache miss or unconfigured Redis
 * 4. Automatic invalidation on Admin mutations
 */

import { Product } from '../../types/product';
import { getProductsFromNeon, getProductBySlugFromNeon, getCmsDataFromNeon } from '../db/neon';

interface MemoryCacheEntry<T> {
  data: T;
  expiresAt: number;
}

const memoryCache = new Map<string, MemoryCacheEntry<unknown>>();

const MAX_MEMORY_CACHE_ENTRIES = 200;

function getMemoryCache<T>(key: string): T | null {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  // Refresh LRU order
  memoryCache.delete(key);
  memoryCache.set(key, entry);
  return entry.data as T;
}

function setMemoryCache<T>(key: string, data: T, ttlSeconds: number): void {
  if (memoryCache.has(key)) {
    memoryCache.delete(key);
  } else if (memoryCache.size >= MAX_MEMORY_CACHE_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(key, {
    data,
    expiresAt: Date.now() + ttlSeconds * 1000,
  });
}

function delMemoryCache(keyPrefixOrExact: string): void {
  for (const k of memoryCache.keys()) {
    if (k === keyPrefixOrExact || k.startsWith(keyPrefixOrExact)) {
      memoryCache.delete(k);
    }
  }
}

function getRedisConfig() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return {
    url: url.trim().replace(/^["']|["']$/g, ''),
    token: token.trim().replace(/^["']|["']$/g, ''),
  };
}

async function redisGet<T>(key: string): Promise<T | null> {
  const config = getRedisConfig();
  if (!config) return null;

  try {
    const res = await fetch(`${config.url}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${config.token}` },
      cache: 'no-store',
    });
    if (res.ok) {
      const json = await res.json();
      if (json && json.result !== null && json.result !== undefined) {
        return typeof json.result === 'string' ? JSON.parse(json.result) : json.result;
      }
    }
  } catch (err) {
    console.warn(`[Redis Cache] GET ${key} failed:`, err);
  }
  return null;
}

async function redisSet<T>(key: string, value: T, ttlSeconds: number): Promise<boolean> {
  const config = getRedisConfig();
  if (!config) return false;

  try {
    const res = await fetch(`${config.url}/set/${encodeURIComponent(key)}?ex=${ttlSeconds}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(value),
    });
    return res.ok;
  } catch (err) {
    console.warn(`[Redis Cache] SET ${key} failed:`, err);
    return false;
  }
}

async function redisDel(keys: string[]): Promise<boolean> {
  const config = getRedisConfig();
  if (!config || keys.length === 0) return false;

  try {
    await Promise.all(
      keys.map((k) =>
        fetch(`${config.url}/del/${encodeURIComponent(k)}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.token}` },
        }).catch(() => null)
      )
    );
    return true;
  } catch (err) {
    console.warn(`[Redis Cache] DEL failed:`, err);
    return false;
  }
}

/**
 * Reads all active products with Cache-Aside strategy:
 * Memory -> Redis (TTL: 1 hour) -> Neon Postgres.
 */
export async function getCachedProducts(): Promise<Product[]> {
  const cacheKey = 'gn:products:all';

  // 1. In-memory hot cache
  const mem = getMemoryCache<Product[]>(cacheKey);
  if (mem && mem.length > 0) return mem;

  // 2. Upstash Redis / Vercel KV
  const redisData = await redisGet<Product[]>(cacheKey);
  if (redisData && redisData.length > 0) {
    setMemoryCache(cacheKey, redisData, 5);
    return redisData;
  }

  // 3. Fallback to live Neon Postgres DB
  const neonProducts = await getProductsFromNeon();
  if (neonProducts && neonProducts.length > 0) {
    setMemoryCache(cacheKey, neonProducts, 5);
    redisSet(cacheKey, neonProducts, 300).catch(() => null);
    return neonProducts;
  }

  return [];
}

/**
 * Reads individual product by slug with Cache-Aside strategy:
 * Memory -> Redis (TTL: 24 hours) -> Neon Postgres.
 */
export async function getCachedProductBySlug(slug: string): Promise<Product | null> {
  const cacheKey = `gn:product:${slug}`;

  // 1. In-memory hot cache
  const mem = getMemoryCache<Product>(cacheKey);
  if (mem) return mem;

  // 2. Upstash Redis / Vercel KV
  const redisProduct = await redisGet<Product>(cacheKey);
  if (redisProduct) {
    setMemoryCache(cacheKey, redisProduct, 5);
    return redisProduct;
  }

  // 3. Fallback to live Neon Postgres DB
  const neonProduct = await getProductBySlugFromNeon(slug);
  if (neonProduct) {
    setMemoryCache(cacheKey, neonProduct, 5);
    redisSet(cacheKey, neonProduct, 60).catch(() => null);
    return neonProduct;
  }

  return null;
}

/**
 * Reads published CMS state with Cache-Aside strategy:
 * Redis (TTL: 5m) -> Aiven/Neon Postgres.
 * In-memory process cache is bypassed for CMS state to prevent cross-lambda desynchronization.
 */
export async function getCachedCmsData<T = unknown>(): Promise<T | null> {
  const cacheKey = 'gn:cms:published';

  // 1. Upstash Redis / Vercel KV (shared across all lambdas)
  const redisCms = await redisGet<T>(cacheKey);
  if (redisCms) {
    return redisCms;
  }

  // 2. Live Aiven PostgreSQL DB (authoritative source of truth)
  const neonCms = await getCmsDataFromNeon<T>();
  if (neonCms) {
    redisSet(cacheKey, neonCms, 300).catch(() => null);
    return neonCms;
  }

  return null;
}

/**
 * Purges products & CMS cache across in-memory and Upstash Redis.
 * Called immediately upon Admin Create / Edit / Delete.
 */
export async function invalidateProductCache(slug?: string): Promise<void> {
  const keysToPurge = ['gn:products:all', 'gn:cms:published', 'goatednation_cms_published'];
  if (slug) {
    keysToPurge.push(`gn:product:${slug}`);
  }

  // 1. Purge memory cache
  delMemoryCache('gn:product:');
  for (const k of keysToPurge) {
    delMemoryCache(k);
  }

  // 2. Purge Upstash Redis (including any gn:product:* keys)
  const config = getRedisConfig();
  if (config) {
    try {
      const scanRes = await fetch(`${config.url}/keys/gn:product:*`, {
        headers: { Authorization: `Bearer ${config.token}` },
      });
      if (scanRes.ok) {
        const scanJson = await scanRes.json();
        if (Array.isArray(scanJson?.result)) {
          for (const k of scanJson.result) {
            if (typeof k === 'string' && !keysToPurge.includes(k)) {
              keysToPurge.push(k);
            }
          }
        }
      }
    } catch {
      // ignore key scan error
    }
  }
  await redisDel(keysToPurge);
}
