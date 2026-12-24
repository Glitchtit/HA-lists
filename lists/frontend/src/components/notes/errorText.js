// The message to show for a failed request. FastAPI answers 422 with a list of
// problems in `detail`; join their messages so the reason is readable.
export function errorText(e) {
  const detail = e?.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    const joined = detail.map((d) => d?.msg).filter((msg) => typeof msg === 'string').join('; ');
    if (joined) return joined;
  }
  return e?.message || 'Something went wrong';
}