import { mediaUrl } from './api';

export interface Artifact {
  path: string;
  url: string;
  name: string;
  kind: 'image' | 'html' | 'video' | 'audio' | 'pdf' | 'markdown';
}

const unsafe = (value: string) => /[\\\u0000-\u001f\u007f]/.test(value);
export function validOutputPath(path: string): boolean {
  return !!path && !unsafe(path) && !path.split('/').some(part => !part || part === '.' || part === '..')
    && !path.split('/')[0].startsWith('_') && !path.split('/')[0].startsWith('.');
}

/** Only accept Lumi's local routes, including deployments behind a path prefix. */
export function outputPathFromUrl(url: string): string | null {
  const base = window.location.pathname.replace(/\/index\.html$/, '').replace(/\/$/, '');
  const prefix = [base + '/api/media/', '/api/media/', '#/outputs/'].find(prefix => url.startsWith(prefix));
  if (!prefix || unsafe(url)) return null;
  try {
    const path = decodeURIComponent(url.slice(prefix.length).split(/[?#]/)[0]);
    return validOutputPath(path) ? path : null;
  } catch { return null; }
}

export function artifactFromUrl(url: string): Artifact | null {
  const path = outputPathFromUrl(url);
  if (!path) return null;
  const name = path.split('/').at(-1)!;
  const extension = name.split('.').at(-1)?.toLowerCase() || '';
  const kind = /^(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/.test(extension) ? 'image'
    : /^(html|htm)$/.test(extension) ? 'html'
    : /^(mp4|webm|mov|m4v)$/.test(extension) ? 'video'
    : /^(mp3|wav|ogg|m4a|aac|flac)$/.test(extension) ? 'audio'
    : extension === 'pdf' ? 'pdf'
    : /^(md|markdown)$/.test(extension) ? 'markdown' : null;
  // Always regenerate the URL with the active brand; never inherit an arbitrary brandId from chat text.
  return kind ? { path, url: mediaUrl(path), name, kind } : null;
}

export function extractArtifacts(html: string): { html: string; artifacts: Artifact[] } {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const artifacts: Artifact[] = [];
  const seen = new Set<string>();
  for (const element of document.querySelectorAll('img[src], a[href]')) {
    if (element.closest('pre, code')) continue;
    const artifact = artifactFromUrl(element.getAttribute(element.tagName === 'IMG' ? 'src' : 'href') || '');
    if (!artifact) continue;
    if (!seen.has(artifact.path)) { seen.add(artifact.path); artifacts.push(artifact); }
    if (element.tagName === 'A' && !element.getAttribute('href')?.startsWith('#/outputs/')) {
      element.setAttribute('href', artifact.url);
    }
    if (element.tagName === 'IMG') {
      const link = document.createElement('a');
      link.href = artifact.url; link.textContent = element.getAttribute('alt') || artifact.name;
      link.target = '_blank'; link.rel = 'noreferrer';
      if (element.parentElement?.tagName === 'A') element.replaceWith(document.createTextNode(link.textContent));
      else element.replaceWith(link);
    }
  }
  return { html: document.body.innerHTML, artifacts };
}

export function fitArtifact(width: number, height: number, availableWidth: number, availableHeight: number) {
  const scale = Math.min(1, Math.max(1, availableWidth) / Math.max(1, width),
    Math.max(1, availableHeight) / Math.max(1, height));
  return { scale, width: width * scale, height: height * scale };
}
