import { mediaUrl } from './api';
import { outputPathFromUrl, validOutputPath } from './artifacts';
import { linkifyOutputs } from './linkifyOutputs';
import { renderMarkdown } from './sanitize';

/** Resolve relative document assets within outputs; reject traversal beyond the output root. */
export function resolveOutputAsset(target: string, documentPath: string): string | null {
  const local = outputPathFromUrl(target);
  if (local) return local;
  if (!target || /^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(target) || /[\\\u0000-\u001f\u007f]/.test(target)) return null;
  try {
    const raw = decodeURIComponent(target.split(/[?#]/)[0]);
    const parts = raw.startsWith('outputs/') ? [] : documentPath.split('/').slice(0, -1);
    for (const part of raw.replace(/^outputs\//, '').split('/')) {
      if (part === '..') { if (!parts.length) return null; parts.pop(); }
      else if (part && part !== '.') parts.push(part);
    }
    const path = parts.join('/');
    return validOutputPath(path) ? path : null;
  } catch { return null; }
}

export function renderOutputMarkdown(markdown: string, path: string): string {
  const document = new DOMParser().parseFromString(renderMarkdown(linkifyOutputs(markdown)), 'text/html');
  for (const element of document.querySelectorAll('img[src], a[href]')) {
    const attribute = element.tagName === 'IMG' ? 'src' : 'href';
    const target = element.getAttribute(attribute) || '';
    const asset = resolveOutputAsset(target, path);
    if (asset) {
      const url = element.tagName === 'A' && /\.(md|markdown)$/i.test(asset)
        ? '#/outputs/' + asset.split('/').map(encodeURIComponent).join('/') : mediaUrl(asset);
      element.setAttribute(attribute, url);
    }
    if (element.tagName === 'A' && !element.getAttribute('href')?.startsWith('#')) {
      element.setAttribute('target', '_blank'); element.setAttribute('rel', 'noreferrer');
    }
  }
  return document.body.innerHTML;
}

/** Keep embedded HTML assets scoped to the same brand as the parent preview. */
export function prepareOutputHtml(html: string, path: string): Document {
  const document = new DOMParser().parseFromString(html, 'text/html');
  document.querySelectorAll('base').forEach(element => element.remove());
  for (const element of document.querySelectorAll('[src], [href], [poster]')) {
    for (const attribute of ['src', 'href', 'poster']) {
      const target = element.getAttribute(attribute);
      if (!target) continue;
      const asset = resolveOutputAsset(target, path);
      if (asset) element.setAttribute(attribute, mediaUrl(asset));
    }
  }
  const rewriteCss = (css: string) => css.replace(/url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/gi, (original, _quote, target: string) => {
    const asset = resolveOutputAsset(target, path);
    return asset ? `url("${mediaUrl(asset)}")` : original;
  });
  document.querySelectorAll('style').forEach(element => { element.textContent = rewriteCss(element.textContent || ''); });
  document.querySelectorAll('[style]').forEach(element => { element.setAttribute('style', rewriteCss(element.getAttribute('style') || '')); });
  return document;
}
