// SEO optimization utilities
export interface SEOConfig {
  title: string;
  description: string;
  keywords?: string[];
  image?: string;
  type?: 'website' | 'article' | 'product';
  author?: string;
  publishedTime?: string;
  modifiedTime?: string;
  section?: string;
  tags?: string[];
}

/**
 * Generate optimized meta title
 */
export function generateMetaTitle(title: string, siteName: string = 'Arbre Bio Africa'): string {
  // Never cut the page's own words: the keywords at the start of the title
  // are what ranks ("Serre Agricole en Côte d'Ivoire…"). Only the brand
  // suffix is shortened or dropped to stay near Google's ~65-char display.
  const MAX = 65;
  const shortName = 'Arbre Bio';
  const t = title.trim();
  if (t.includes(shortName)) return t;
  if (`${t} | ${siteName}`.length <= MAX) return `${t} | ${siteName}`;
  if (`${t} | ${shortName}`.length <= MAX) return `${t} | ${shortName}`;
  return t;
}

/**
 * Generate optimized meta description
 */
// Appended to descriptions that are too short to be useful in search results
// (several pages reuse a one-line hero subtitle as their description).
const DESCRIPTION_SUFFIX: Record<string, string> = {
  en: 'Arbre Bio Africa: greenhouses, irrigation and substrates for farms across Africa.',
  fr: 'Arbre Bio Africa : serres, irrigation et substrats pour les exploitations agricoles en Afrique.',
  es: 'Arbre Bio Africa: invernaderos, riego y sustratos para explotaciones agrícolas en África.',
  af: 'Arbre Bio Africa: kweekhuise, besproeiing en substrate vir plase regoor Afrika.',
};
const MIN_DESCRIPTION_LENGTH = 70;

export function generateMetaDescription(description: string, lang: string = 'en'): string {
  const maxLength = 160;

  let text = description.trim();
  if (text.length > 0 && text.length < MIN_DESCRIPTION_LENGTH) {
    const suffix = DESCRIPTION_SUFFIX[lang] ?? DESCRIPTION_SUFFIX.en;
    const separator = /[.!?]$/.test(text) ? ' ' : '. ';
    if ((text + separator + suffix).length <= maxLength) text = text + separator + suffix;
  }

  if (text.length <= maxLength) {
    return text;
  }

  // Prefer ending on a whole sentence so search snippets don't end mid-phrase.
  const window = text.substring(0, maxLength);
  const sentenceEnd = Math.max(window.lastIndexOf('. '), window.lastIndexOf('! '), window.lastIndexOf('? '));
  if (sentenceEnd >= 100) return window.substring(0, sentenceEnd + 1);

  // Otherwise truncate at a word boundary, dropping dangling punctuation.
  const truncated = text.substring(0, maxLength - 1);
  const lastSpace = truncated.lastIndexOf(' ');
  return truncated.substring(0, lastSpace).replace(/[\s,;:–-]+$/, '') + '…';
}

/**
 * Generate canonical URL
 */
export function generateCanonicalUrl(pathname: string, baseUrl: string): string {
  // The site enforces trailing slashes on every route (vercel.json
  // trailingSlash: true, 308-redirecting anything without one) — the
  // canonical URL must match that exact served URL, not the un-slashed
  // form, or we tell crawlers to canonicalize to a URL that redirects.
  const cleanPath = pathname === '/' ? '/' : pathname.replace(/\/?$/, '/');
  return new URL(cleanPath, baseUrl).href;
}

/**
 * Generate hreflang links for multilingual sites
 */
export function generateHreflangLinks(pathname: string, baseUrl: string, languages: Record<string, string> = {}): Array<{ hreflang: string; href: string }> {
  const links = [];
  
  // Remove language prefix from pathname
  const cleanPath = pathname.replace(/^\/[a-z]{2}(\/|$)/, '/');
  
  Object.keys(languages).forEach(lang => {
    const href = lang === 'en' 
      ? new URL(cleanPath, baseUrl).href
      : new URL(`/${lang}${cleanPath}`, baseUrl).href;
    
    links.push({
      hreflang: lang,
      href
    });
  });
  
  // Add x-default for default language
  links.push({
    hreflang: 'x-default',
    href: new URL(cleanPath, baseUrl).href
  });
  
  return links;
}

/**
 * Generate structured data for different content types
 */
export function generateStructuredData(type: string, data: any, baseUrl: string): object {
  const baseSchema = {
    '@context': 'https://schema.org'
  };
  
  switch (type) {
    case 'Organization':
      return {
        ...baseSchema,
        '@type': 'Organization',
        name: data.name || 'Arbre Bio Africa',
        url: baseUrl,
        logo: data.logo || 'https://www.arbrebio.com/logo.png',
        description: data.description || 'Leading provider of precision farming solutions in Africa',
        address: {
          '@type': 'PostalAddress',
          addressLocality: data.city || 'Abidjan',
          addressCountry: data.country || 'CI'
        },
        contactPoint: {
          '@type': 'ContactPoint',
          telephone: data.phone || '+225 21 21 80 69 50',
          contactType: 'customer service'
        },
        sameAs: data.socialLinks || []
      };
      
    case 'WebPage':
      return {
        ...baseSchema,
        '@type': 'WebPage',
        name: data.title,
        description: data.description,
        url: data.url,
        inLanguage: data.language || 'en',
        isPartOf: {
          '@type': 'WebSite',
          name: 'Arbre Bio Africa',
          url: baseUrl
        }
      };
      
    case 'BlogPosting':
      return {
        ...baseSchema,
        '@type': 'BlogPosting',
        headline: data.title,
        description: data.description,
        image: data.image,
        datePublished: data.publishedTime,
        dateModified: data.modifiedTime || data.publishedTime,
        author: {
          '@type': 'Person',
          name: data.author
        },
        publisher: {
          '@type': 'Organization',
          name: 'Arbre Bio Africa',
          logo: {
            '@type': 'ImageObject',
            url: 'https://www.arbrebio.com/logo.png'
          }
        },
        mainEntityOfPage: {
          '@type': 'WebPage',
          '@id': data.url
        },
        keywords: data.keywords || []
      };
      
    case 'Product':
      return {
        ...baseSchema,
        '@type': 'Product',
        name: data.name,
        description: data.description,
        image: data.image,
        brand: {
          '@type': 'Brand',
          name: 'Arbre Bio Africa'
        },
        manufacturer: {
          '@type': 'Organization',
          name: 'Arbre Bio Africa',
          url: baseUrl
        },
        offers: {
          '@type': 'Offer',
          priceCurrency: 'XOF',
          availability: 'https://schema.org/InStock'
        }
      };
      
    default:
      return baseSchema;
  }
}

/**
 * Validate and clean URLs
 */
export function validateAndCleanUrl(url: string): string | null {
  try {
    const cleanUrl = url.trim();
    if (!cleanUrl) return null;
    
    // Check if it's a valid URL
    new URL(cleanUrl);
    return cleanUrl;
  } catch {
    return null;
  }
}

/**
 * Generate breadcrumb structured data
 */
export function generateBreadcrumbSchema(pathname: string, baseUrl: string): object {
  const pathSegments = pathname.split('/').filter(Boolean);
  const breadcrumbItems = [];
  
  // Add home page
  breadcrumbItems.push({
    '@type': 'ListItem',
    position: 1,
    name: 'Home',
    item: baseUrl
  });
  
  // Add path segments
  let currentPath = '';
  pathSegments.forEach((segment, index) => {
    // Skip language code if it's the first segment
    if (index === 0 && ['en', 'fr', 'es', 'af'].includes(segment)) {
      return;
    }
    
    currentPath += `/${segment}`;
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: breadcrumbItems.length + 1,
      name: segment.charAt(0).toUpperCase() + segment.slice(1).replace(/-/g, ' '),
      item: new URL(currentPath, baseUrl).href
    });
  });
  
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: breadcrumbItems
  };
}

/**
 * Generate product structured data
 */
export function generateProductSchema(product: any, baseUrl: string): object {
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.description,
    image: product.image,
    brand: {
      '@type': 'Brand',
      name: product.brand || 'Arbre Bio Africa'
    },
    manufacturer: {
      '@type': 'Organization',
      name: 'Arbre Bio Africa',
      url: baseUrl
    },
    offers: {
      '@type': 'Offer',
      priceCurrency: 'XOF',
      availability: 'https://schema.org/InStock',
      seller: {
        '@type': 'Organization',
        name: 'Arbre Bio Africa'
      }
    },
    aggregateRating: product.rating ? {
      '@type': 'AggregateRating',
      ratingValue: product.rating.value,
      reviewCount: product.rating.count
    } : undefined
  };
}

/**
 * Optimize meta tags for better SEO
 */
export function optimizeMetaTags(page: any): {
  title: string;
  description: string;
  keywords: string[];
} {
  const title = generateMetaTitle(page.title);
  const description = generateMetaDescription(page.description);
  
  // Generate relevant keywords based on content
  const keywords = [
    'agriculture',
    'farming',
    'Africa',
    'Côte d\'Ivoire',
    'greenhouse',
    'irrigation',
    'precision farming'
  ];
  
  if (page.category) {
    keywords.push(page.category);
  }
  
  if (page.tags) {
    keywords.push(...page.tags);
  }
  
  return {
    title,
    description,
    keywords: [...new Set(keywords)] // Remove duplicates
  };
}