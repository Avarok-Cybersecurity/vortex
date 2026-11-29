// Which files under assets/ the site serves. Pure. Only web media: a repository also keeps the
// sources its images are made from there (og-image.html renders the social card), and a served
// HTML file is a page GeoHarness audits and the sitemap could list.

/** File types a page can load: images, icons and video. */
export const ASSET_TYPES = ['svg', 'png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'ico', 'mp4', 'webm'];

/** The paths (relative to assets/, "/"-separated) among `files` that are served, in order. */
export function servedAssets(files) {
  return files.filter((f) => {
    const name = f.split('/').pop();
    const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
    return !name.startsWith('.') && ext !== undefined && ASSET_TYPES.includes(ext);
  });
}
