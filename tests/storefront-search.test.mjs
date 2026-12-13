import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { buyingGuides } from '../src/buying-guides.mjs';
import worker from '../src/worker.mjs';

const origin = 'https://cpvaluemart.com';
const template = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8');
const env = {
  SUPABASE_URL: 'https://tfrfkvkjmaqnpxdhxumr.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  ASSETS: { fetch: async request => {
    assert.equal(new URL(request.url).pathname, '/');
    return new Response(template, { headers:{ 'Content-Type':'text/html' } });
  } }
};
const product = {
  sku:'13M-02-01', store_sku:'CPVM-00002', name:'Floss "Unwaxed" <50 m> & </script>', description:'For daily use & travel.',
  brand:'Oral-B', image_url:'https://images.example.test/floss.webp', currency:'SGD',
  price_cents:389, min_quantity:3, available_quantity:3
};
const categories = [
  { id:'oral-care', name:'Oral Care' }, { id:'home-cleaning', name:'Home Cleaning' },
  { id:'laundry', name:'Laundry' }, { id:'paper-tissues', name:'Paper & Tissues' }
];
const request = (path, { method = 'GET', host = origin } = {}) =>
  worker.fetch(new Request(host + path, { method }), env);

function mockCatalog(t, handler) {
  t.mock.method(globalThis, 'fetch', (url, options) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, env.SUPABASE_URL);
    assert.equal(options.headers.apikey, env.SUPABASE_PUBLISHABLE_KEY);
    assert.equal(options.redirect, 'manual');
    return handler(parsed, options);
  });
}

test('published product has escaped metadata and a canonical SGD offer at the minimum order total', async t => {
  const listing = { ...product };
  mockCatalog(t, url => {
    assert.equal(url.pathname, '/rest/v1/products');
    assert.equal(url.searchParams.get('sku'), 'eq.' + product.sku);
    assert.equal(url.searchParams.get('status'), 'eq.Published');
    return Response.json([listing]);
  });

  const path = '/product/' + product.sku;
  const page = await request(path + '?utm_source=instagram');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('X-Robots-Tag'), null);
  const html = await page.text();
  assert.ok(html.includes('<link rel="canonical" href="' + origin + path + '">'));
  assert.ok(html.includes('<meta name="description" content="For daily use &amp; travel.">'));
  assert.ok(html.includes('<title>Floss &quot;Unwaxed&quot; &lt;50 m&gt; &amp; &lt;/script&gt;'));
  assert.ok(html.includes('S$11.67 minimum for 3'));
  const [, json] = html.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/);
  assert.equal(json.includes('</script>'), false);
  const schema = JSON.parse(json);
  assert.equal(schema.name, product.name);
  assert.equal(schema.sku, 'CPVM-00002');
  assert.ok(html.includes('<span>SKU CPVM-00002</span>'));
  assert.deepEqual(schema.offers, {
    '@type':'Offer', url:origin + path, price:'11.67', priceCurrency:'SGD', availability:'https://schema.org/InStock'
  });

  listing.available_quantity = 2;
  const unavailable = await request(path);
  assert.match(await unavailable.text(), /https:\/\/schema\.org\/OutOfStock/);
});

test('buying guide uses available published products and keeps shopping advice during a catalog outage', async t => {
  const slug = 'household-cleaning-checklist';
  const [availableSku, unavailableSku] = buyingGuides[slug].products;
  let failingPath;
  mockCatalog(t, url => {
    if (url.pathname === failingPath) return new Response('Private upstream error', { status:500 });
    if (url.pathname === '/rest/v1/categories') return Response.json(categories);
    assert.equal(url.pathname, '/rest/v1/products');
    assert.equal(url.searchParams.get('status'), 'eq.Published');
    return Response.json([
      { ...product, sku:availableSku, name:'Dishwashing liquid' },
      { ...product, sku:unavailableSku, available_quantity:2, name:'Unavailable refill' }
    ]);
  });

  const path = '/guides/' + slug;
  const page = await request(path);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Household cleaning checklist for Singapore homes/);
  assert.match(html, /href="\/category\/home-cleaning"/);
  assert.ok(html.includes('href="/product/' + availableSku + '"'));
  assert.equal(html.includes(unavailableSku), false);
  assert.match(html, /src="\/guide-traffic\.js"/);

  failingPath = '/rest/v1/products';
  const withoutProducts = await request(path);
  assert.equal(withoutProducts.status, 200);
  const withoutProductsHtml = await withoutProducts.text();
  assert.match(withoutProductsHtml, /Start with what is running low/);
  assert.match(withoutProductsHtml, /href="\/category\/home-cleaning"/);
  assert.doesNotMatch(withoutProductsHtml, /Shop the checklist|Private upstream error/);

  failingPath = '/rest/v1/categories';
  const withoutCategories = await request(path);
  assert.equal(withoutCategories.status, 200);
  const withoutCategoriesHtml = await withoutCategories.text();
  assert.match(withoutCategoriesHtml, /Start with what is running low/);
  assert.ok(withoutCategoriesHtml.includes('href="/product/' + availableSku + '"'));
  assert.doesNotMatch(withoutCategoriesHtml, /Private upstream error/);
});

test('sitemap paginates published SKUs past the database row limit', async t => {
  const items = Array.from({ length:1004 }, (_, i) => ({ sku:'sku-' + String(i).padStart(4,'0') }));
  const cursors = [];
  mockCatalog(t, url => {
    if (url.pathname === '/rest/v1/categories') return Response.json(categories);
    assert.equal(url.pathname, '/rest/v1/products');
    assert.equal(url.searchParams.get('select'), 'sku');
    assert.equal(url.searchParams.get('order'), 'sku.asc');
    assert.equal(url.searchParams.get('status'), 'eq.Published');
    assert.equal(url.searchParams.get('limit'), '1000');
    const cursor = url.searchParams.get('sku');
    cursors.push(cursor);
    const batch = cursor ? items.filter(({ sku }) => sku > cursor.slice(3)) : items;
    return Response.json(batch.slice(0,1000));
  });

  const response = await request('/sitemap.xml');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Content-Type'), /^application\/xml/);
  const xml = await response.text();
  assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.deepEqual(cursors, [null,'gt.sku-0999']);
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
  assert.equal(urls.length, new Set(urls).size);
  assert.ok(urls.includes(origin + '/category/home-cleaning'));
  assert.ok(urls.includes(origin + '/guides/household-cleaning-checklist'));
  assert.deepEqual(urls.filter(url => url.includes('/product/')), items.map(({ sku }) => origin + '/product/' + sku));
});

test('category pagination has distinct indexable URLs while filter combinations are noindex', async t => {
  const filters = [];
  mockCatalog(t, (url, options) => {
    if (url.pathname === '/rest/v1/categories') return Response.json(categories);
    assert.equal(url.pathname, '/rest/v1/rpc/read_catalog');
    const args = JSON.parse(options.body);
    filters.push(args);
    return Response.json({ products:[product], pagination:{ page:args.p_page, totalPages:3 } });
  });

  const path = '/category/oral-care';
  const page = await request(path + '?page=2&utm_medium=social');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('X-Robots-Tag'), null);
  const html = await page.text();
  assert.ok(html.includes('<link rel="canonical" href="' + origin + path + '?page=2">'));
  assert.ok(html.includes('href="' + path + '?page=3">Next page'));
  assert.ok(html.includes('href="' + path + '">Previous page'));

  const filtered = await request(path + '?brand=Oral-B&page=2');
  assert.equal(filtered.status, 200);
  assert.match(filtered.headers.get('X-Robots-Tag'), /\bnoindex\b/);
  assert.ok((await filtered.text()).includes(path + '?brand=Oral-B&amp;page=3'));
  assert.deepEqual(filters.map(({ p_category,p_brand,p_page }) => [p_category,p_brand,p_page]), [
    ['oral-care','',2], ['oral-care','Oral-B',2]
  ]);
});

test('unknown storefront URLs return 404, HEAD is bodyless and www redirects to the canonical host', async t => {
  mockCatalog(t, url => {
    if (url.pathname === '/rest/v1/categories') return Response.json(categories);
    return Response.json(url.searchParams.get('sku') === 'eq.' + product.sku ? [product] : []);
  });

  for (const path of ['/product/missing', '/category/missing', '/guides/missing']) {
    const response = await request(path);
    assert.equal(response.status, 404);
    assert.match(await response.text(), /<h1>Page not found<\/h1>/);
  }
  const path = '/product/' + product.sku;
  const headersOnly = await request(path, { method:'HEAD' });
  assert.equal(headersOnly.status, 200);
  assert.match(headersOnly.headers.get('Content-Type'), /^text\/html/);
  assert.equal(await headersOnly.text(), '');

  const redirected = await request(path + '/?utm_source=instagram', { host:'https://www.cpvaluemart.com' });
  assert.equal(redirected.status, 308);
  assert.equal(redirected.headers.get('Location'), origin + path + '?utm_source=instagram');
});
