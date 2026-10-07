/** Scope is local to this browser tab. Capture it before async work. */
let currentBrand = '';
export const getWorkspaceBrand = () => currentBrand;
export const setWorkspaceBrand = (id: string) => { currentBrand = id; };
export function workspaceUrl(url: string, brandId = currentBrand): string {
  if (!brandId) return url;
  return `${url}${url.includes('?') ? '&' : '?'}brandId=${encodeURIComponent(brandId)}`;
}
