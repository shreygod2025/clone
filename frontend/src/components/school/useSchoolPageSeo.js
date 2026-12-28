import { useEffect } from 'react';

const SITE = 'https://oll.co';
const DEFAULT_LOGO =
  'https://customer-assets.emergentagent.com/job_51f7c152-ec6b-4d38-953a-09a434414bba/artifacts/gdvjdp6s_OLL-horizontal-logo-1.png';

const upsertMeta = (key, content, attr = 'name') => {
  if (!content) return;
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
};

const upsertLink = (rel, href, extra = {}) => {
  if (!href) return;
  const selector = `link[rel="${rel}"]${Object.entries(extra)
    .map(([k, v]) => `[${k}="${v}"]`)
    .join('')}`;
  let el = document.head.querySelector(selector);
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    Object.entries(extra).forEach(([k, v]) => el.setAttribute(k, v));
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
};

const upsertJsonLd = (id, obj) => {
  if (!id || !obj) return;
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('script');
    el.type = 'application/ld+json';
    el.id = id;
    document.head.appendChild(el);
  }
  el.textContent = JSON.stringify(obj);
};

/**
 * Imperative SEO & structured-data injector for OLL School Landing Pages.
 * Matches the pattern proven on CBSECTAILanding / FutureSkillsLanding so
 * React 19 + SPA crawlers + social link scrapers always see clean meta & JSON-LD.
 */
export function useSchoolPageSeo({
  idPrefix,
  canonicalPath,
  title,
  description,
  keywords,
  ogTitle,
  ogDescription,
  ogImage,
  ogImageAlt,
  ogType = 'website',
  themeColor = '#0A1F44',
  courseSchema,
  serviceSchema,
  productSchema,
  faqs = [],
}) {
  const schemaKey = JSON.stringify({
    courseSchema,
    serviceSchema,
    productSchema,
    faqs,
  });

  useEffect(() => {
    const origin =
      typeof window !== 'undefined' && window.location.hostname.endsWith('oll.co')
        ? SITE
        : typeof window !== 'undefined'
          ? window.location.origin
          : SITE;
    const canonicalUrl = `${SITE}${canonicalPath}`;
    const runtimeUrl = `${origin}${canonicalPath}`;

    document.title = title;
    document.documentElement.setAttribute('lang', 'en-IN');

    upsertMeta('description', description);
    upsertMeta('keywords', keywords);
    upsertMeta('robots', 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1');
    upsertMeta('author', 'OLL — Skills for All');
    upsertMeta('theme-color', themeColor);

    upsertLink('canonical', canonicalUrl);
    upsertLink('alternate', canonicalUrl, { hreflang: 'en-in' });
    upsertLink('alternate', canonicalUrl, { hreflang: 'x-default' });

    upsertMeta('og:type', ogType, 'property');
    upsertMeta('og:site_name', 'OLL — Skills for All', 'property');
    upsertMeta('og:title', ogTitle || title, 'property');
    upsertMeta('og:description', ogDescription || description, 'property');
    upsertMeta('og:url', canonicalUrl, 'property');
    if (ogImage) {
      upsertMeta('og:image', ogImage, 'property');
      upsertMeta('og:image:secure_url', ogImage, 'property');
      upsertMeta('og:image:width', '1200', 'property');
      upsertMeta('og:image:height', '630', 'property');
      upsertMeta('og:image:alt', ogImageAlt || ogTitle || title, 'property');
    }
    upsertMeta('og:locale', 'en_IN', 'property');

    upsertMeta('twitter:card', 'summary_large_image');
    upsertMeta('twitter:site', '@ollindia');
    upsertMeta('twitter:creator', '@ollindia');
    upsertMeta('twitter:url', canonicalUrl);
    upsertMeta('twitter:title', ogTitle || title);
    upsertMeta('twitter:description', ogDescription || description);
    if (ogImage) {
      upsertMeta('twitter:image', ogImage);
      upsertMeta('twitter:image:alt', ogImageAlt || ogTitle || title);
    }

    upsertJsonLd(`ld-webpage-${idPrefix}`, {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: ogTitle || title,
      description: ogDescription || description,
      url: canonicalUrl,
      inLanguage: 'en-IN',
      ...(ogImage ? { primaryImageOfPage: { '@type': 'ImageObject', url: ogImage } } : {}),
      isPartOf: {
        '@type': 'WebSite',
        name: 'OLL — Skills for All',
        url: SITE,
      },
    });

    if (courseSchema) {
      upsertJsonLd(`ld-course-${idPrefix}`, {
        '@context': 'https://schema.org',
        '@type': 'Course',
        url: canonicalUrl,
        inLanguage: 'en-IN',
        provider: {
          '@type': 'EducationalOrganization',
          name: 'OLL — Skills for All',
          url: SITE,
          logo: `${SITE}/favicon.png`,
          sameAs: [
            'https://www.instagram.com/ollindia/',
            'https://www.linkedin.com/company/ollindia/',
            'https://www.youtube.com/@ollindia',
          ],
        },
        ...courseSchema,
      });
    }

    if (serviceSchema) {
      upsertJsonLd(`ld-service-${idPrefix}`, {
        '@context': 'https://schema.org',
        '@type': 'Service',
        url: canonicalUrl,
        areaServed: { '@type': 'Country', name: 'India' },
        provider: {
          '@type': 'EducationalOrganization',
          name: 'OLL — Skills for All',
          url: SITE,
          logo: `${SITE}/favicon.png`,
        },
        ...serviceSchema,
      });
    }

    if (productSchema) {
      upsertJsonLd(`ld-product-${idPrefix}`, {
        '@context': 'https://schema.org',
        '@type': 'Product',
        brand: { '@type': 'Brand', name: 'OLL — Skills for All' },
        offers: {
          '@type': 'Offer',
          priceCurrency: 'INR',
          availability: 'https://schema.org/InStock',
          url: runtimeUrl,
        },
        ...productSchema,
      });
    }

    if (faqs.length > 0) {
      upsertJsonLd(`ld-faq-${idPrefix}`, {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: faqs.map((f) => ({
          '@type': 'Question',
          name: f.q,
          acceptedAnswer: { '@type': 'Answer', text: f.a },
        })),
      });
    }

    upsertJsonLd(`ld-org-${idPrefix}`, {
      '@context': 'https://schema.org',
      '@type': 'EducationalOrganization',
      name: 'OLL — Skills for All',
      url: SITE,
      logo: DEFAULT_LOGO,
      sameAs: [
        'https://www.instagram.com/ollindia/',
        'https://www.linkedin.com/company/ollindia/',
        'https://www.youtube.com/@ollindia',
      ],
    });
  }, [
    idPrefix,
    canonicalPath,
    title,
    description,
    keywords,
    ogTitle,
    ogDescription,
    ogImage,
    ogImageAlt,
    ogType,
    themeColor,
    schemaKey,
    courseSchema,
    serviceSchema,
    productSchema,
    faqs,
  ]);
}

export default useSchoolPageSeo;
