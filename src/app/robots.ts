import { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  const disallowedPaths = [
    '/admin/',
    '/api/',
    '/account',
    '/settings',
    '/cart',
    '/wishlist',
    '/login',
    '/register',
    '/support',
  ];

  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: disallowedPaths,
      },
      {
        userAgent: ['Googlebot', 'Googlebot-Image', 'Googlebot-Favicon', 'Bingbot'],
        allow: '/',
        disallow: disallowedPaths,
      },
    ],
    sitemap: 'https://www.goatednation.com/sitemap.xml',
  };
}
