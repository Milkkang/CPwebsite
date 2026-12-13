export const isPublicCatalogPath = path => /^\/(?:product\/[A-Za-z0-9_-]{1,100}|category\/[a-z0-9-]+)$/.test(path);

export const isAdminPath = path => /^\/admin(?:\/|$)/.test(path);

export function routePath(path, params={}) {
  const query = new URLSearchParams(params).toString();
  return query ? path+'?'+query : path;
}

export function storefrontLocation({pathname, search, hash}) {
  if (hash.startsWith('#/')) {
    const separator = hash.indexOf('?');
    return separator<0 ? [hash.slice(1),''] : [hash.slice(1,separator),hash.slice(separator+1)];
  }
  return [pathname.endsWith('.html')?'/':pathname,search.slice(1)];
}

export function legacyCatalogDestination(location) {
  if (!location.hash.startsWith('#/')) return null;
  const [path, query] = storefrontLocation(location);
  if (!isPublicCatalogPath(path)) return null;
  const params = new URLSearchParams(location.search);
  const legacyParams = new URLSearchParams(query);
  for (const key of legacyParams.keys()) params.delete(key);
  for (const [key,value] of legacyParams) params.append(key,value);
  return routePath(path,params);
}
