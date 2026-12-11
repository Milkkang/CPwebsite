import { readPublishedProducts } from './catalog-api.mjs';

export const merchantSkus = Object.freeze([
  '13M-56-04', '13M-56-03', '13M-56-01', '13M-56-02', '13M-56-05',
  '13M-100-02', '13M-100-01', '13M-100-03',
  '101-27-02', '101-27-03', '101-27-01',
  '13M-22-02', '101-42-01', 'SHV-192B7B0B7875659F5066',
  '13M-111-04', '13M-111-02', '13M-111-06',
  '13M-32-03', '13M-32-05', '13M-32-07',
  '101-157-02', '101-157-12', '101-157-08', '101-157-05',
  '101-307-01', '101-307-03', '13M-87-03', '13M-87-04', '13M-36-01', '13M-36-02'
]);

const fields = ['id', 'title', 'description', 'link', 'image_link', 'availability', 'price', 'condition', 'brand'];
const site = 'https://cpvaluemart.com';
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex'
};

function field(value, limit) {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b\ufeff]+/g, ' ').trim();
  // Keep catalog copy literal and keep spreadsheet applications from running it as a formula.
  if (/^[=+@-]/.test(text)) return '';
  const bounded = Array.from(text).slice(0, limit).join('');
  return bounded.includes('"') ? '"' + bounded.replaceAll('"', '""') + '"' : bounded;
}

function imageLink(product) {
  for (const candidate of [product.image_url, product.r2_image_url, product.original_image_url]) {
    const text = String(candidate ?? '').trim();
    if (!/^https:\/\//i.test(text)) continue;
    try {
      const url = new URL(text);
      if (!url.username && !url.password && url.href.length <= 2000) return url.href;
    } catch {}
  }
  return '';
}

function row(product) {
  const { sku, min_quantity, price_cents, currency, available_quantity } = product;
  if (currency !== 'SGD' || !Number.isSafeInteger(min_quantity) || min_quantity < 1 ||
      !Number.isSafeInteger(price_cents) || price_cents < 1) return null;
  const minimumPrice = price_cents * min_quantity;
  if (!Number.isSafeInteger(minimumPrice)) return null;

  const title = field(product.name, 150);
  const description = field(product.description, 5000);
  const image = imageLink(product);
  if (!title || !description || !image) return null;

  return [sku, title, description, site + '/product/' + encodeURIComponent(sku), image,
    available_quantity >= min_quantity ? 'in_stock' : 'out_of_stock',
    (minimumPrice / 100).toFixed(2) + ' SGD', 'new', field(product.brand, 70)].join('\t');
}

export async function merchantFeed(request, env) {
  const isHead = request.method === 'HEAD';
  if (!isHead && request.method !== 'GET') {
    return new Response('Method not allowed.', {status:405, headers:{...headers, Allow:'GET, HEAD'}});
  }

  try {
    const products = await readPublishedProducts(env, merchantSkus);
    const body = isHead ? null : [fields.join('\t'),
      ...products.map(row).filter(Boolean),
      ''].join('\n');
    return new Response(body, {headers:{...headers, 'Content-Type':'text/tab-separated-values; charset=utf-8'}});
  } catch {
    return new Response(isHead ? null : 'Merchant catalog temporarily unavailable.', {status:503, headers});
  }
}
