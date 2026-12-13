import {test} from 'node:test';
import assert from 'node:assert/strict';
import {listingFromApi,catalogQuery,isNewProductView} from '../dist/catalog-client.js';
import {legacyCatalogDestination,storefrontLocation} from '../dist/storefront-routes.js';
import {card,detail,catalog,href,shopFrame} from '../dist/shop.js';

test('published database listing retains price, available stock, MOQ and R2 images',()=>{
  const product=listingFromApi({sku:'SKU_1',store_sku:'CPVM-00001',name:'Example',variant_name:'2 pack',brand:'Brand',category_id:'paper-tissues',
    description:'Description',keywords:'tissues',status:'Published',featured:true,
    image_url:'https://example.com/image.webp',original_image_url:'https://example.com/original.webp',
    r2_image_url:'https://example.com/r2.webp',price_cents:499,stock:50,available_quantity:3,min_quantity:2,version:4});
  assert.equal(product.id,'SKU_1');
  assert.equal(product.variants[0].sku,'SKU_1');
  assert.ok(card(product).includes('<span class="subtle">Brand</span><span class="subtle">CPVM-00001</span><h3>'));
  assert.ok(card(product).includes('/product/SKU_1'));
  assert.ok(detail(product,new URLSearchParams()).includes('<span>SKU CPVM-00001</span>'));
  assert.equal(product.variants[0].stock,3);
  assert.equal(product.variants[0].min,2);
  assert.equal(product.variants[0].price,499);
  assert.equal(product.r2,'https://example.com/r2.webp');
  assert.equal(product.version,4);
});

test('catalog query passes server filters and page size',()=>{
  const url=new URL(catalogQuery(new URLSearchParams('q=soap&brand=Acme&sort=price-up&size=50&page=2'),'skin-care'),'https://cpvaluemart.com');
  assert.equal(url.pathname,'/api/products');
  assert.deepEqual(Object.fromEntries(url.searchParams),{q:'soap',brand:'Acme',sort:'price-up',size:'50',page:'2',category:'skin-care'});
});

test('a product view starts only after its API product has loaded',()=>{
  assert.equal(isNewProductView(null,'/product/SKU_1',''),false);
  assert.equal(isNewProductView({sku:'SKU_1'},'/product/SKU_1',''),true);
  assert.equal(isNewProductView({sku:'SKU_1'},'/product/SKU_1','/product/SKU_1'),false);
});

test('public catalog and Admin links use paths while account links still use hashes',()=>{
  assert.equal(href('/product/SKU_1',{sku:'SKU_1'}),'/product/SKU_1?sku=SKU_1');
  assert.equal(href('/category/oral-care',{page:2}),'/category/oral-care?page=2');
  assert.equal(href('/account',{next:'/product/SKU_1'}),'/#/account?next=%2Fproduct%2FSKU_1');
  assert.equal(href('/admin/products',{page:2}),'/admin/products?page=2');
  const frame=shopFrame('');
  assert.match(frame,/href="\/category\/oral-care"/);
  assert.match(frame,/href="\/#\/cart"/);
  assert.match(frame,/href="\/guides\/household-cleaning-checklist"/);
  assert.match(frame,/href="\/guides\/personal-care-restock"/);
  const results=catalog('/category/oral-care',new URLSearchParams('q=floss'),'oral-care');
  assert.match(results,/value="\/category\/oral-care\?q=floss" selected/);
});

test('legacy catalog links retain campaign parameters and direct routes read their query',()=>{
  const old=new URL('https://cpvaluemart.com/?utm_source=newsletter&q=old#/category/oral-care?q=floss&page=2');
  assert.equal(legacyCatalogDestination(old),'/category/oral-care?utm_source=newsletter&q=floss&page=2');
  const product=new URL('https://cpvaluemart.com/#/product/SKU_1?sku=SKU_1&utm_medium=email');
  assert.equal(legacyCatalogDestination(product),'/product/SKU_1?sku=SKU_1&utm_medium=email');
  const current=new URL('https://cpvaluemart.com/product/SKU_1?sku=SKU_1#main');
  assert.deepEqual(storefrontLocation(current),['/product/SKU_1','sku=SKU_1']);
  assert.equal(legacyCatalogDestination(current),null);
  const order=new URL('https://cpvaluemart.com/#/confirmation?session_id=cs_test_fixture');
  assert.deepEqual(storefrontLocation(order),['/confirmation','session_id=cs_test_fixture']);
  assert.equal(legacyCatalogDestination(order),null);
});
