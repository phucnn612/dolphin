// The "Tài liệu" shelf: any signed-in user may publish a PDF. Its author decides who may see it
// (everyone signed in, or only chosen people) and whether those readers may download it.
// The browser converts files to PDF and sends it straight to Cloudflare R2 (see r2.js); Firestore
// keeps only the title and privacy (and the cover of files from before covers moved to R2). Without
// R2, and for files from before it, the PDF is in Firestore as binary parts of under 1 MiB, which travel through Vercel as base64.
import { fail, id } from './policy.js';
import { rosterResolver } from './roster.js';
import { rankBySearch } from './searchRank.js';
import { r2Store, R2_TOTAL } from './r2.js';

export const DOCUMENT_LIMITS = {
  length: Math.ceil(30 * 1024 * 1024 / 3) * 4, // a 30 MB PDF, in base64 characters
  chunk: 1300000,                              // base64 characters; 975 000 bytes, under Firestore's 1 MiB
  perUser: 20,
  // Everything together: 500 MB stored, counted like `length`. The exam data shares the same free
  // 1 GiB, so the shelf may not fill it.
  total: Math.ceil(500 * 1000 * 1000 / 3) * 4,
  filesTotal: R2_TOTAL, // files in R2, in bytes; exam pictures count towards it too
  thumb: 60000,
  title: 150,
  pages: 1000,
  viewers: 100,
};

const PAGE = 24;
// A search looks at the newest thousand documents, without their covers (60 KB each).
const SEARCHED = 1000;
const FOUND = 48;
const SEARCH_FIELDS = ['title', 'authorId', 'authorName', 'publishedAt', 'pages', 'length', 'chunks', 'bytes', 'audience', 'allowDownload', 'viewers', 'coverBytes'];
const whole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
// A private file is for its author and the chosen people only; an admin does not see it either.
const canView = (uid, doc) => doc.authorId === uid || doc.audience !== 'chosen' || Boolean(doc.viewers?.some(v => v.uid === uid));

export function documentService(db, now = Date.now, files = r2Store()) {
  const documents = () => db.collection('documents');
  // A document with `bytes` has its file in R2. The two places have their own totals.
  const totals = inFiles => db.collection('documentStats').doc(inFiles ? 'files' : 'all');
  const store = () => files || fail('unavailable', 'Kho file đang tạm ngưng. Vui lòng thử lại sau.');
  const resolveRoster = rosterResolver(db);
  const privacy = async ({ audience = 'all', allowDownload = true, viewers = [] }) => {
    if (!['all', 'chosen'].includes(audience) || typeof allowDownload !== 'boolean') fail('invalid-argument', 'Cài đặt quyền riêng tư không hợp lệ.');
    return { audience, allowDownload, viewers: audience === 'chosen' ? await resolveRoster(viewers, DOCUMENT_LIMITS.viewers, 'người dùng') : [] };
  };
  // `fields` leaves out the cover (60 KB): the dozens of calls that move one large file never need it.
  const load = async (documentId, fields) => {
    const ref = documents().doc(id(documentId));
    const snapshot = fields ? (await db.getAll(ref, { fieldMask: fields }))[0] : await ref.get();
    if (!snapshot.exists) fail('not-found', 'Tài liệu không còn nữa.');
    return { ref, data: snapshot.data() };
  };
  const ownUpload = async (uid, documentId) => {
    const found = await load(documentId, ['authorId', 'status', 'chunks', 'length', 'bytes']);
    if (found.data.authorId !== uid || found.data.status !== 'uploading')
      fail('permission-denied', 'Không thể ghi vào tài liệu này.');
    return found;
  };
  /** Delete a document with its parts and give its space back. */
  const remove = async (ref, bytes) => {
    // The file goes first: if that fails the document is still there to try again.
    if (bytes) await store().remove(ref.id);
    await db.runTransaction(async tx => {
      const [snapshot, stats] = await Promise.all([tx.get(ref), tx.get(totals(bytes))]);
      if (!snapshot.exists) return;
      const { chunks, length, coverBytes = 0 } = snapshot.data();
      for (let i = 0; i < chunks; i++) tx.delete(ref.collection('parts').doc(String(i)));
      tx.delete(ref);
      tx.set(totals(bytes), { length: Math.max(0, (stats.data()?.length || 0) - (bytes || length) - coverBytes) });
    });
  };

  /** What the shelf shows of one document. */
  const card = (uid, admin, [documentId, doc]) => {
    const { title, authorName, publishedAt, pages, length, chunks, bytes, coverBytes, audience = 'all', allowDownload = true, viewers = [] } = doc;
    const mine = doc.authorId === uid;
    const thumb = coverBytes ? files?.coverLink(documentId) : doc.thumb;
    return {
      id: documentId, title, authorName, publishedAt, pages, chunks, size: bytes || Math.floor(length * 3 / 4), inFiles: Boolean(bytes), thumb,
      audience, mine, canDelete: admin || mine, canDownload: mine || allowDownload,
      // Who else was chosen is the author's business only.
      ...(mine && { allowDownload, viewers: viewers.map(({ name, shortId, uid: viewer }) => ({ name, shortId, uid: viewer })) }),
    };
  };
  const find = async (uid, search) => {
    const { docs } = await documents().orderBy('publishedAt', 'desc').limit(SEARCHED).select(...SEARCH_FIELDS).get();
    const allowed = docs.map(doc => [doc.id, doc.data()]).filter(([, doc]) => canView(uid, doc));
    const found = rankBySearch(search, allowed, ([, doc]) => `${doc.title} ${doc.authorName}`).slice(0, FOUND);
    const inside = found.filter(([, doc]) => !doc.coverBytes); // covers that are still in Firestore
    if (inside.length) {
      const covers = await db.getAll(...inside.map(([documentId]) => documents().doc(documentId)), { fieldMask: ['thumb'] });
      inside.forEach(([, doc], i) => { doc.thumb = covers[i].data()?.thumb; });
    }
    return found;
  };

  return {
    async createDocument(uid, { title, length, bytes, pages, thumb, ...settings } = {}) {
      const name = typeof title === 'string' ? title.trim() : '';
      if (!name || name.length > DOCUMENT_LIMITS.title) fail('invalid-argument', `Tên tài liệu cần từ 1 đến ${DOCUMENT_LIMITS.title} ký tự.`);
      if (!whole(length, 8, DOCUMENT_LIMITS.length)) fail('invalid-argument', 'File PDF phải nhỏ hơn 30 MB.');
      // Only a page that knows about R2 sends `bytes`; one opened before that still sends parts.
      const inFiles = Boolean(files) && bytes !== undefined;
      if (inFiles && (!Number.isInteger(bytes) || Math.ceil(bytes / 3) * 4 !== length)) fail('invalid-argument', 'Kích thước file không hợp lệ.');
      if (!whole(pages, 1, DOCUMENT_LIMITS.pages)) fail('invalid-argument', 'Số trang không hợp lệ.');
      if (typeof thumb !== 'string' || thumb.length > DOCUMENT_LIMITS.thumb || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(thumb))
        fail('invalid-argument', 'Ảnh bìa không hợp lệ.');
      const access = await privacy(settings);

      // Uploads abandoned half way are cleared before space is counted.
      const stale = await documents().where('expiresAt', '<', now()).limit(10).get();
      for (const doc of stale.docs) await remove(doc.ref, doc.data().bytes);
      const mine = await documents().where('authorId', '==', uid).limit(DOCUMENT_LIMITS.perUser + 1).select().get();
      if (mine.docs.length >= DOCUMENT_LIMITS.perUser) fail('resource-exhausted', `Mỗi tài khoản đăng tối đa ${DOCUMENT_LIMITS.perUser} tài liệu. Hãy xóa bớt.`);

      const profile = (await db.collection('users').doc(uid).get()).data();
      const ref = documents().doc(), chunks = inFiles ? 0 : Math.ceil(length / DOCUMENT_LIMITS.chunk);
      const cover = inFiles ? Buffer.from(thumb.slice(thumb.indexOf(',') + 1), 'base64') : null;
      const size = inFiles ? bytes + cover.length : length, limit = inFiles ? DOCUMENT_LIMITS.filesTotal : DOCUMENT_LIMITS.total;
      await db.runTransaction(async tx => {
        const used = (await tx.get(totals(inFiles))).data()?.length || 0;
        if (used + size > limit) fail('resource-exhausted', 'Kho tài liệu đã đầy. Cần xóa bớt tài liệu cũ.');
        tx.set(totals(inFiles), { length: used + size });
        tx.set(ref, {
          title: name, authorId: uid, authorName: String(profile?.displayName || 'Người dùng').slice(0, 100),
          pages, length, chunks, ...(inFiles ? { bytes, coverBytes: cover.length } : { thumb }), ...access, status: 'uploading', expiresAt: now() + 3600000,
        });
      });
      if (inFiles) {
        // If this fails, the record is cleared with the other unfinished uploads after an hour.
        await files.putCover(ref.id, cover);
        return { documentId: ref.id, uploadUrl: files.uploadLink(ref.id, bytes) };
      }
      return { documentId: ref.id, chunkSize: DOCUMENT_LIMITS.chunk };
    },

    async uploadDocumentPart(uid, { documentId, index, data } = {}) {
      const { ref, data: doc } = await ownUpload(uid, documentId);
      if (!whole(index, 0, doc.chunks - 1)) fail('invalid-argument', 'Phần tải lên không hợp lệ.');
      const expected = index < doc.chunks - 1 ? DOCUMENT_LIMITS.chunk : doc.length - DOCUMENT_LIMITS.chunk * (doc.chunks - 1);
      // "JVBERi" is base64 for "%PDF-": nothing but a PDF is ever served to readers.
      if (typeof data !== 'string' || data.length !== expected || !/^[A-Za-z0-9+/]*={0,2}$/.test(data) || (index === 0 && !data.startsWith('JVBERi')))
        fail('invalid-argument', 'Dữ liệu tải lên không phải PDF.');
      await db.runTransaction(async tx => { tx.set(ref.collection('parts').doc(String(index)), { bytes: Buffer.from(data, 'base64') }); });
      return {};
    },

    async publishDocument(uid, { documentId } = {}) {
      const { ref, data: doc } = await ownUpload(uid, documentId);
      if (doc.bytes) {
        if (!await store().keep(ref.id, doc.bytes)) fail('failed-precondition', 'File tải lên chưa đủ hoặc không phải PDF.');
      } else {
        // Names only: reading a 30 MB file back just to count its parts would waste the free quota.
        // Part numbers are checked on the way in, so the right count means all of them.
        const parts = await ref.collection('parts').select().get();
        if (parts.docs.length !== doc.chunks) fail('failed-precondition', 'Tài liệu chưa tải lên đủ.');
      }
      await db.runTransaction(async tx => { tx.update(ref, { status: 'ready', publishedAt: now(), expiresAt: null }); });
      return {};
    },

    async listDocuments(uid, { before, search = '', limit } = {}) {
      const size = Number.isInteger(limit) && limit > 0 && limit < PAGE ? limit : PAGE;
      if (typeof search !== 'string' || search.length > 100) fail('invalid-argument', 'Từ khóa tìm kiếm quá dài.');
      const admin = (await db.collection('users').doc(uid).get()).data()?.role === 'admin';
      if (search.trim()) return { more: false, next: null, documents: (await find(uid, search)).map(entry => card(uid, admin, entry)) };
      const visible = [];
      let cursor = Number.isFinite(before) ? before : null, more = false;
      // Other people's private files are skipped here, so several reads may make up one page.
      for (let round = 1; ; round++) {
        // Only published documents have publishedAt, so unfinished uploads never appear.
        let query = documents().orderBy('publishedAt', 'desc');
        if (cursor !== null) query = query.where('publishedAt', '<', cursor);
        const { docs } = await query.limit(size + 1).get();
        for (const doc of docs) {
          const data = doc.data();
          if (canView(uid, data)) {
            if (visible.length === size) { more = true; break; }
            visible.push([doc.id, data]);
          }
          cursor = data.publishedAt;
        }
        if (more || docs.length <= size) break;
        if (round === 5) { more = true; break; }
      }
      return {
        more,
        next: cursor,
        documents: visible.map(entry => card(uid, admin, entry)),
      };
    },

    async updateDocument(uid, { documentId, ...settings } = {}) {
      const { ref, data: doc } = await load(documentId, ['authorId']);
      if (doc.authorId !== uid) fail('permission-denied', 'Chỉ người đăng mới đổi được quyền riêng tư.');
      const access = await privacy(settings);
      await db.runTransaction(async tx => { tx.update(ref, access); });
      return access;
    },

    async getDocumentPart(uid, { documentId, index } = {}) {
      const { ref, data: doc } = await load(documentId, ['authorId', 'status', 'chunks', 'audience', 'viewers']);
      // The same answer for a private file as for a missing one.
      if (doc.status !== 'ready' || !canView(uid, doc) || !whole(index, 0, doc.chunks - 1)) fail('not-found', 'Tài liệu không còn nữa.');
      const part = await ref.collection('parts').doc(String(index)).get();
      if (!part.exists) fail('not-found', 'Tài liệu bị thiếu dữ liệu.');
      const { bytes, data } = part.data(); // `data`: files uploaded before parts were stored as bytes
      return { data: data ?? bytes.toString('base64'), chunks: doc.chunks };
    },

    /** A link to the file itself, good for a few minutes; the reader then asks again and is checked again. */
    async getDocumentLink(uid, { documentId } = {}) {
      const { ref, data: doc } = await load(documentId, ['authorId', 'status', 'bytes', 'audience', 'viewers']);
      if (doc.status !== 'ready' || !doc.bytes || !canView(uid, doc)) fail('not-found', 'Tài liệu không còn nữa.');
      return { url: store().readLink(ref.id), seconds: files.linkSeconds };
    },

    async deleteDocument(uid, { documentId } = {}) {
      const { ref, data: doc } = await load(documentId, ['authorId', 'bytes']);
      if (doc.authorId !== uid && (await db.collection('users').doc(uid).get()).data()?.role !== 'admin')
        fail('permission-denied', 'Chỉ người đăng mới được xóa tài liệu này.');
      await remove(ref, doc.bytes);
      return {};
    },
  };
}
