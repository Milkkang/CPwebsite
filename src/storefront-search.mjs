import { ApiError, readCatalog, readPublishedProducts, sitemapProducts } from './catalog-api.mjs';
import { buyingGuides } from './buying-guides.mjs';

const site = 'https://cpvaluemart.com';
const shop = 'CP Value Mart';
const storefrontPath = /^\/(product|category|guides)\/([A-Za-z0-9_-]{1,100})(\/?)$/;
const catalogFilters = ['q', 'brand', 'sort', 'size', 'page'];
const detailCopy = {
  'home-cleaning': 'Browse cleaning supplies for the kitchen, bathroom and the rest of your home.',
  laundry: 'Compare detergents, refill packs and other laundry essentials by pack size.',
  'oral-care': 'Compare toothpaste, floss, toothbrushes and mouthwash by brand and pack size.',
  'personal-care': 'Shop everyday personal care, from hand wash and body wash to bathroom essentials.'
};
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[ch]);
const money = cents => (cents / 100).toFixed(2);
const brief = value => String(value ?? '').replace(/\s+/g, ' ').trim();

export function storefrontSearchRoute(pathname) {
  return pathname === '/sitemap.xml' || /^\/(product|category|guides)(?:\/|$)/.test(pathname);
}

function catalogRead(env, path, route) {
  return readCatalog(new Request(site + path), env, route);
}

function productImage(product) {
  for (const candidate of [product.image_url, product.r2_image_url, product.original_image_url]) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (url.protocol === 'https:') return url.href;
    } catch {}
  }
  return '';
}

function head({ title, description, path, schema, image }) {
  const metadata = [
    '<title>' + escape(title + ' · ' + shop) + '</title>',
    '<meta name="description" content="' + escape(description) + '">',
    '<link rel="canonical" href="' + escape(site + path) + '">',
    '<meta property="og:title" content="' + escape(title + ' · ' + shop) + '">',
    '<meta property="og:description" content="' + escape(description) + '">',
    '<meta property="og:url" content="' + escape(site + path) + '">'
  ];
  if (image) metadata.push('<meta property="og:image" content="' + escape(image) + '">');
  if (schema) metadata.push('<script type="application/ld+json">' +
    JSON.stringify(schema).replaceAll('<', '\\u003c') + '</script>');
  return metadata.join('\n  ');
}

function breadcrumbs(items) {
  const links = ['<a href="/">Home</a>', ...items.map(({ label, href }) =>
    href ? '<a href="' + escape(href) + '">' + escape(label) + '</a>' : '<span>' + escape(label) + '</span>'
  )];
  return '<nav class="crumb" aria-label="Breadcrumb">' + links.join(' <span aria-hidden="true">/</span> ') + '</nav>';
}

function cards(products) {
  if (!products.length) return '';
  return '<div class="product-grid">' + products.map(product => {
    const image = productImage(product);
    const href = '/product/' + encodeURIComponent(product.sku);
    const photo = image ? '<a href="' + href + '" class="photo" tabindex="-1" aria-hidden="true"><img src="' +
      escape(image) + '" alt="" loading="lazy" width="300" height="300"></a>' : '';
    return '<article class="product-card">' + photo + '<div class="product-info">' +
      '<span class="subtle">' + escape(product.brand) + '</span><span class="subtle">' +
      escape(product.store_sku ?? product.sku) + '</span><h3><a href="' + href + '">' +
      escape(product.name) + '</a></h3><strong>S$' + money(product.price_cents) + '</strong></div></article>';
  }).join('') + '</div>';
}

async function productPage(env, sku) {
  const { product } = await catalogRead(env, '/api/products/' + encodeURIComponent(sku), 'product-detail');
  const path = '/product/' + encodeURIComponent(product.sku);
  const image = productImage(product);
  const copy = brief(product.description);
  const title = product.name;
  const description = copy && copy.toLowerCase() !== brief(title).toLowerCase()
    ? copy.slice(0, 157)
    : 'Shop ' + brief(title).slice(0, 105) + ' at CP Value Mart. Check minimum quantity and Singapore delivery.';
  const available = product.available_quantity >= product.min_quantity;
  const total = money(product.price_cents * product.min_quantity);
  const schema = {
    '@context':'https://schema.org',
    '@type':'Product',
    name:title,
    description,
    sku:product.store_sku ?? product.sku,
    ...(product.brand ? { brand:{ '@type':'Brand', name:product.brand } } : {}),
    ...(image ? { image:[image] } : {}),
    offers:{
      '@type':'Offer', url:site + path, price:total, priceCurrency:product.currency,
      availability:'https://schema.org/' + (available ? 'InStock' : 'OutOfStock')
    }
  };
  const minimum = product.min_quantity > 1
    ? '<p>S$' + total + ' minimum for ' + product.min_quantity + '</p>'
    : '';
  const photo = image ? '<figure class="photo detail-photo"><img src="' + escape(image) +
    '" alt="' + escape(title) + '" fetchpriority="high" width="530" height="530"></figure>' : '';
  const content = breadcrumbs([{ label:title }]) + '<section class="detail">' + photo +
    '<div class="detail-copy"><h1>' + escape(title) + '</h1><p class="detail-price">S$' +
    money(product.price_cents) + '</p>' + minimum + '<p>' + escape(copy) + '</p><p class="stock-note">' +
    (available ? 'In stock' : 'Currently unavailable') + ' <span>SKU ' + escape(product.store_sku ?? product.sku) +
    '</span></p><p class="detail-delivery"><a href="/#/delivery">Singapore delivery details</a></p></div></section>';
  return {title, description, path, schema, image, content};
}

async function categoryPage(env, id, searchParams) {
  const params = new URLSearchParams({category:id});
  for (const name of catalogFilters) {
    const value = searchParams.get(name);
    if (value) params.set(name, value);
  }
  const { categories } = await catalogRead(env, '/api/categories', 'categories');
  const category = categories.find(row => row.id === id);
  if (!category) throw new ApiError(404, 'CATEGORY_NOT_FOUND', 'Category not found.');
  const { products, pagination } = await catalogRead(env, '/api/products?' + params, 'products');
  if (pagination.page > pagination.totalPages && pagination.page !== 1)
    throw new ApiError(404, 'PAGE_NOT_FOUND', 'This page is not available.');
  const title = category.name;
  const advice = detailCopy[id] ?? 'Browse ' + title.toLowerCase() + ' and compare brands and pack sizes.';
  const description = advice + ' Shop at CP Value Mart for Singapore delivery.';
  const base = '/category/' + encodeURIComponent(id);
  const path = base + (pagination.page > 1 ? '?page=' + pagination.page : '');
  const pageHref = page => {
    const next = new URLSearchParams(params);
    next.delete('category');
    if (page === 1) next.delete('page');
    else next.set('page', String(page));
    return escape(base + (next.size ? '?' + next : ''));
  };
  const previous = pagination.page > 1 ? '<a class="btn outline" href="' + pageHref(pagination.page - 1) + '">Previous page</a>' : '';
  const next = pagination.page < pagination.totalPages ? '<a class="btn outline" href="' + pageHref(pagination.page + 1) + '">Next page</a>' : '';
  const content = breadcrumbs([{ label:title }]) + '<header class="page-title"><h1>' + escape(title) +
    '</h1><p>' + escape(advice) + '</p></header>' +
    (cards(products) || '<p>No matching products.</p>') +
    (previous || next ? '<nav class="button-row section" aria-label="Product pages">' + previous + next + '</nav>' : '');
  return {title, description, path, content, noindex:['q', 'brand', 'sort', 'size'].some(name => params.has(name))};
}

async function buyingGuide(env, slug) {
  if (!Object.hasOwn(buyingGuides, slug)) throw new ApiError(404, 'GUIDE_NOT_FOUND', 'Guide not found.');
  const guide = buyingGuides[slug];
  const [{ categories }, candidates] = await Promise.all([
    catalogRead(env, '/api/categories', 'categories').catch(() => ({ categories:[] })),
    readPublishedProducts(env, guide.products).catch(() => [])
  ]);
  const products = candidates.filter(product => product.available_quantity >= product.min_quantity);
  const links = guide.categories.map(id => categories.find(category => category.id === id))
    .filter(Boolean).map(category => '<a class="btn outline" href="/category/' +
      encodeURIComponent(category.id) + '">' + escape(category.name) + '</a>').join('');
  const sections = guide.sections.map(section => '<section><h2>' + escape(section.title) +
    '</h2><p>' + escape(section.copy) + '</p></section>').join('');
  const content = '<header class="topline"><span><a href="/">CP VALUE MART</a></span><span>Singapore delivery</span></header>' +
    '<main class="wrap main buying-guide">' + breadcrumbs([{ label:guide.title }]) +
    '<article class="guide-copy"><header class="page-title"><h1>' + escape(guide.title) + '</h1><p>' +
    escape(guide.description) + '</p></header>' + sections +
    (links ? '<nav class="button-row" aria-label="Shop related categories">' + links + '</nav>' : '') + '</article>' +
    (products.length ? '<section class="section"><div class="section-title"><h2>Shop the checklist</h2></div>' +
      cards(products) + '</section>' : '') +
    '</main><footer><div class="wrap footer-bottom"><a href="/">CP Value Mart</a> · Singapore · SGD</div></footer>';
  return { title:guide.title, description:guide.description, path:'/guides/' + slug, content, standalone:true };
}

async function renderPage(env, url, page) {
  const asset = await env.ASSETS.fetch(new Request(new URL('/', url)));
  if (!asset.ok) throw new ApiError(503, 'STOREFRONT_UNAVAILABLE', 'Storefront temporarily unavailable.');
  const template = await asset.text();
  const markup = template
    .replace(/<title>[\s\S]*?<\/title>\s*<meta name="description"[^>]*>/, () => head(page))
    .replace('<div id="app"></div>', () => page.standalone ? page.content :
      '<div id="app"><main class="wrap main">' + page.content + '</main></div>')
    .replace('/app.js"></script>', page.standalone ? '/guide-traffic.js"></script>' : '/app.js"></script>');
  const headers = new Headers({
    'Content-Type':'text/html; charset=utf-8',
    'Cache-Control':'no-cache',
    'X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer'
  });
  if (page.noindex || url.hostname !== 'cpvaluemart.com') headers.set('X-Robots-Tag', 'noindex, follow');
  return new Response(markup, {headers});
}

async function sitemap(env, url, ctx) {
  const cache = url.origin === site && ctx?.waitUntil ? globalThis.caches?.default : undefined;
  const key = new Request(site + '/sitemap.xml');
  const saved = await cache?.match(key).catch(() => undefined);
  if (saved) return saved;
  const [{ categories }, products] = await Promise.all([
    catalogRead(env, '/api/categories', 'categories'),
    sitemapProducts(env)
  ]);
  const urls = [
    '/',
    ...categories.map(({id}) => '/category/' + encodeURIComponent(id)),
    ...Object.keys(buyingGuides).map(slug => '/guides/' + slug),
    ...products.filter(sku => /^[A-Za-z0-9_-]{1,100}$/.test(sku)).map(sku => '/product/' + encodeURIComponent(sku))
  ];
  if (urls.length > 50_000) throw new ApiError(503, 'SITEMAP_LIMIT', 'The sitemap needs to be split into smaller files.');
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(path => '  <url><loc>' + escape(site + path) + '</loc></url>').join('\n') + '\n</urlset>\n';
  const response = new Response(xml, {
    headers:{ 'Content-Type':'application/xml; charset=utf-8', 'Cache-Control':'public, max-age=1800', 'X-Content-Type-Options':'nosniff' }
  });
  if (cache) ctx.waitUntil(cache.put(key, response.clone()).catch(() => {}));
  return response;
}

function pageError(status) {
  const title = status === 404 ? 'Page not found' : status === 400 ? 'Invalid page options' : 'Storefront temporarily unavailable';
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex"><title>' + title +
    ' · CP Value Mart</title><link rel="stylesheet" href="/styles.css"><main class="wrap main"><h1>' + title +
    '</h1><p><a href="/">Return to CP Value Mart</a></p></main></html>', {
    status, headers:{ 'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' }
  });
}

export async function handleStorefrontSearch(request, env, ctx) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', {status:405, headers:{Allow:'GET, HEAD'}});
  }

  const url = new URL(request.url);
  const match = storefrontPath.exec(url.pathname);
  let response;
  try {
    if (url.hostname === 'www.cpvaluemart.com' || match?.[3]) {
      const origin = url.hostname === 'www.cpvaluemart.com' ? site : url.origin;
      response = Response.redirect(origin + url.pathname.replace(/\/$/, '') + url.search, 308);
    } else if (url.pathname === '/sitemap.xml') {
      response = await sitemap(env, url, ctx);
    } else if (!match) {
      response = pageError(404);
    } else {
      const [, route, id] = match;
      const page = route === 'product' ? await productPage(env, id)
        : route === 'category' ? await categoryPage(env, id, url.searchParams)
        : await buyingGuide(env, id);
      response = await renderPage(env, url, page);
    }
  } catch (error) {
    response = pageError(error instanceof ApiError ? error.status : 503);
  }
  return request.method === 'HEAD' ? new Response(null, response) : response;
}
