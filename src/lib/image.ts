/** Product image links: Google Drive "share" links don't render in <img>, so turn them into the thumbnail form. */
export function imageSrc(url: string | null | undefined): string | null {
  const u = (url ?? '').trim();
  if (!/^https?:\/\//i.test(u)) return null;
  const m = u.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]+)/i);
  if (m) return `https://drive.google.com/thumbnail?id=${m[1]}&sz=w800`;
  return u;
}
