const defaultBase = typeof import.meta.env !== 'undefined' && import.meta.env.BASE_URL
  ? import.meta.env.BASE_URL
  : '/';

export function assetUrl(path, base = defaultBase) {
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}${String(path).replace(/^\/+/, '')}`;
}
