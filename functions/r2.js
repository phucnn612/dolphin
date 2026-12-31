// Cloudflare R2 keeps the PDFs of the "Tài liệu" shelf. The browser sends and reads a file directly
// with short-lived signed links, so no file passes through Vercel or uses Firestore's free quota.
// The bucket stays private: without a link signed here nothing in it can be read.
import { createHash, createHmac } from 'node:crypto';

const LINK_SECONDS = 300;
const hex = text => createHash('sha256').update(text).digest('hex');
const hmac = (key, text) => createHmac('sha256', key).update(text).digest();
const escape = text => encodeURIComponent(text).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/** An S3 link (AWS Signature v4 in the query). `headers` must be sent exactly as they were signed. */
export function signedLink({ method = 'GET', host, path, headers = {}, query = {}, accessKeyId, secretAccessKey, region = 'auto', expires = LINK_SECONDS, now = Date.now() }) {
  const time = new Date(now).toISOString().replace(/[-:]|\.\d{3}/g, ''), day = time.slice(0, 8);
  const scope = `${day}/${region}/s3/aws4_request`;
  const signed = Object.entries({ ...headers, host }).map(([name, value]) => [name.toLowerCase(), String(value).trim()]).sort(([a], [b]) => (a < b ? -1 : 1));
  const names = signed.map(([name]) => name).join(';');
  const search = Object.entries({
    ...query, 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${accessKeyId}/${scope}`,
    'X-Amz-Date': time, 'X-Amz-Expires': String(expires), 'X-Amz-SignedHeaders': names,
  }).map(([name, value]) => `${escape(name)}=${escape(value)}`).sort().join('&');
  const request = [method, path, search, ...signed.map(([name, value]) => `${name}:${value}`), '', names, 'UNSIGNED-PAYLOAD'].join('\n');
  const key = [region, 's3', 'aws4_request'].reduce(hmac, hmac('AWS4' + secretAccessKey, day));
  const signature = hmac(key, ['AWS4-HMAC-SHA256', time, scope, hex(request)].join('\n')).toString('hex');
  return `https://${host}${path}?${search}&X-Amz-Signature=${signature}`;
}

/** The file store, or null while R2 is not set up: the shelf then keeps its files in Firestore. */
export function r2Store(env = process.env, request = fetch) {
  const { R2_ACCOUNT_ID: account, R2_ACCESS_KEY_ID: accessKeyId, R2_SECRET_ACCESS_KEY: secretAccessKey, R2_BUCKET: bucket } = env;
  if (!account || !accessKeyId || !secretAccessKey || !bucket) return null;
  const host = `${account}.r2.cloudflarestorage.com`;
  // An upload lands under "uploading/", which the bucket empties by itself after a day; only a
  // checked file moves to "documents/". A link used late can therefore never change a published file.
  const waiting = key => `/${bucket}/uploading/${key}`, kept = key => `/${bucket}/documents/${key}`;
  const link = (method, path, more) => signedLink({ method, host, path, accessKeyId, secretAccessKey, ...more });
  const send = async (method, path, headers = {}) => {
    const response = await request(link(method, path, { headers }), { method, headers });
    const body = await response.text();
    // A copy may fail after its 200 status was sent; the body then holds the error.
    if (response.status !== 404 && (!response.ok || body.includes('<Error>'))) throw new Error(`R2 ${method} failed: ${response.status}`);
    return { response, body };
  };
  return {
    uploadLink: (key, size) => link('PUT', waiting(key), { headers: { 'content-length': size, 'content-type': 'application/pdf' } }),
    readLink: key => link('GET', kept(key), { query: { 'response-content-type': 'application/pdf' } }),
    linkSeconds: LINK_SECONDS,
    /** Publish what was uploaded; false when it is missing, has another size or is not a PDF. */
    async keep(key, size) {
      const { response, body } = await send('GET', waiting(key), { range: 'bytes=0-4' });
      if (response.status === 404 || body !== '%PDF-' || response.headers.get('content-range') !== `bytes 0-4/${size}`) return false;
      const { response: copied } = await send('PUT', kept(key), { 'x-amz-copy-source': waiting(key), 'x-amz-copy-source-if-match': response.headers.get('etag') });
      if (!copied.ok) return false;
      await send('DELETE', waiting(key)).catch(() => {}); // the bucket clears it otherwise
      return true;
    },
    async remove(key) { await Promise.all([send('DELETE', kept(key)), send('DELETE', waiting(key))]); },
  };
}
