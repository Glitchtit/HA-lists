// Whether an image may load by itself: only from the app's own origin (note
// and board attachments) or from data the page already holds. Anything else
// is fetched from another host the moment it renders, and a URL can carry
// whatever the text around it knows.
export function loadsLocally(src, base) {
  if (typeof src !== 'string' || !src.trim()) return false;
  let url;
  try {
    url = new URL(src, base);
  } catch {
    return false;
  }
  if (url.protocol === 'data:' || url.protocol === 'blob:') return true;
  return url.origin === new URL(base).origin;
}
