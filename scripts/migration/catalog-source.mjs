import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { catalogProducts } from './catalog.js';

// These defaults and the listing conversion belong to the historical import dataset.
const categories = [
  ['personal-care','Personal Care','✳','sage'], ['hair-care','Hair Care','✿','lilac'],
  ['oral-care','Oral Care','✦','blue'], ['skin-care','Skin Care','◇','peach'],
  ['home-cleaning','Home Cleaning','▧','sage'], ['laundry','Laundry','◈','blue'],
  ['paper-tissues','Paper & Tissues','▤','sand'], ['baby-family','Baby & Family','♡','peach'],
  ['food-pantry','Food & Pantry','◍','sand'], ['snacks-drinks','Snacks & Drinks','✺','lilac'],
  ['others','Others','＋','sage']
];

const homepageDefaults = {
  eyebrow:'CP VALUE MART · SINGAPORE',title:'Everyday essentials,\nwithin easy reach.',
  description:'Shop personal care, household favourites and pantry staples in one place.',
  primaryLabel:'Shop all products',primaryPath:'/shop',secondaryLabel:'View offers',secondaryPath:'/offers',
  categoryTitle:'Shop by category',categoryIds:categories.map(([id])=>id),heroProductIds:[]
};

function splitProducts(products) {
  return products.flatMap(product => product.variants.map((variant,index) => {
    if(product.variants.length===1 && product.id===variant.sku) return product;
    const image=variant.image||product.image;
    return {
      ...product,id:variant.sku,sku:variant.sku,
      name:product.name+' · '+variant.name,
      description:product.description+' · '+variant.name,
      keywords:[product.keywords,variant.name].filter(Boolean).join(' '),
      image,original:image,r2:image,featured:Boolean(product.featured&&index===0),
      variants:[{...variant}]
    };
  }));
}
export const products = splitProducts(catalogProducts).map((p, sort_order) => {
  const v = p.variants[0];
  if (p.variants.length !== 1 || p.id !== v.sku) throw Error('Expected one listing per SKU');
  return { id: p.id, sku: v.sku, name: p.name, variant_name: v.name, brand: p.brand,
    category_id: p.category, description: p.description, keywords: p.keywords,
    status: p.status, featured: p.featured, image_url: p.image,
    original_image_url: p.original, r2_image_url: p.r2, price_cents: v.price,
    stock: v.stock, min_quantity: v.min, sort_order };
});
export const seed = {
  categories: categories.map(([id, name, icon, color], sort_order) => ({ id, name, icon, color, sort_order })),
  products,
  homepage: homepageDefaults,
  delivery: { id: 'singapore', country_code: 'SG', shipping_cents: 390, free_threshold_cents: 5000 },
  coupons: []
};
export const sourceHash = createHash('sha256').update(await readFile(new URL('./catalog.js', import.meta.url))).digest('hex');
export const datasetHash = createHash('sha256').update(JSON.stringify(seed)).digest('hex');
