import assert from 'node:assert/strict';
const storage = new Map();
globalThis.localStorage = {getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)};
const {state,adminState,categories}=await import('../dist/store.js');
const {listingFromApi}=await import('../dist/catalog-client.js');
const {publicProduct}=await import('./browser-fixture.mjs');
state.products=Array.from({length:120},(_,index)=>listingFromApi(publicProduct('QA-'+index,{name:'QA-'+index+' · Standard'})));
adminState.products=[structuredClone(state.products[0])];
adminState.categories=structuredClone(categories);
const {prepareProductImport,productEditor,adminPage}=await import('../dist/admin.js');
const {productEditPayload}=await import('../dist/product-editing.js');
const p=adminState.products[0];
const values=entries=>{const data=new FormData();for(const [key,value] of Object.entries(entries))data.set(key,value);return data;};
assert.deepEqual(productEditPayload('inline',values({variantName:'Updated 250g',price:'5.25',min:'4'}),p),
 {fields:{variant_name:'Updated 250g',price_cents:525,min_quantity:4},stock:undefined});
for(const [field,value] of [['variantName',''],['price','-1'],['price','2.555'],['min','0'],['min','1.5']]){
 assert.throws(()=>productEditPayload('inline',values({[field]:value}),p));
}
assert.deepEqual(productEditPayload('category',values({category:'others',status:'Draft'}),p).fields,{category_id:'others',status:'Draft'});
assert.throws(()=>productEditPayload('category',values({category:'others',status:'Invalid'}),p));
const image='https://example.com/replacement.jpg';
assert.deepEqual(productEditPayload('details',values({brand:'Fixture',image}),p).fields,
 {brand:'Fixture',description:'',image_url:image,r2_image_url:image});
const [imported]=prepareProductImport('sku,name,brand,category,variant_sku,variant_name,price,stock,min,image,variant_image\nQA-0,Fixture,Brand,others,QA-0,Standard,5.25,100,4,https://example.com/listing.jpg,https://example.com/explicit-variant.jpg');
assert.equal(imported.image,'https://example.com/explicit-variant.jpg');
assert.equal(imported.r2,imported.image);
assert.equal(storage.size,0);
assert.ok(!productEditor(p.id).includes('Image references'));
assert.match(productEditor(p.id),/R2 image URL/);
assert.match(productEditor(p.id),/name="name"[^>]*maxlength="500"/);
const existingEditor=productEditor(p.id),newEditor=productEditor('new');
assert.doesNotMatch(existingEditor,/Listing, stock and price|Search keywords|name="(?:variantStock|variantSku|variantImage)"/);
assert.match(newEditor,/name="variantPrice"/);
assert.match(newEditor,/name="variantStock"/);
assert.match(newEditor,/name="variantMin"/);
assert.doesNotMatch(newEditor,/name="variantSku"/);
assert.ok(!productEditor('new').includes('data-add-variant'));
console.log('PASS: active inline, category and image payloads; import image precedence; editor fields');

const {home,allCategories}=await import('../dist/shop.js');
assert.match(home(),/Everyday essentials,/);
const homepage={eyebrow:'CP test',title:'Hello <shop>\nSingapore',description:'New description',primaryLabel:'Browse',primaryPath:'/shop',secondaryLabel:'',secondaryPath:'/offers',categoryTitle:'Selected categories',categoryIds:['oral-care']};
state.settings.homepage=homepage;
assert.match(home(),/Hello &lt;shop&gt;<br>Singapore/);
assert.match(home(),/Selected categories/);
assert.equal((home().match(/class="cat-card"/g)??[]).length,1);
assert.equal((allCategories().match(/class="cat-card"/g)??[]).length,11);
assert.ok(!home().includes('View offers'));
assert.match(adminPage('homepage',undefined,new URLSearchParams()),/Save homepage/);
state.settings.homepage={...homepage,categoryIds:[]};
assert.ok(!home().includes('Selected categories'));
assert.equal(storage.size,0);
console.log('PASS: homepage escaping and category visibility');

const {catalog,catalogPagination}=await import('../dist/shop.js');
const params=new URLSearchParams();
assert.equal(catalogPagination(params,678).size,30);
assert.equal((catalog('/shop',params).match(/class="product-card"/g)??[]).length,30);
params.set('size','50'); params.set('page','2');
assert.deepEqual(catalogPagination(params,678),{size:50,pages:14,page:2,start:50});
assert.equal((catalog('/shop',params).match(/class="product-card"/g)??[]).length,50);
params.set('size','100'); params.set('page','999');
assert.equal(catalogPagination(params,678).page,7);
params.set('size','invalid'); params.set('page','-2');
assert.equal(catalogPagination(params,0).page,1);
assert.equal(catalogPagination(params,0).size,30);
console.log('PASS: catalog page sizes, rendered counts and boundary clamping');
assert.equal((home().match(/class="product-card"/g)??[]).length,10);
