// The "Tài liệu" shelf: any signed-in user may publish a PDF. Its author decides who may see it
// (everyone signed in, or only chosen people) and whether those readers may download it.
// The browser converts files to PDF; the PDF is kept in Firestore as binary parts, because the
// free plan has no file storage and one request body on Vercel is limited to 4.5 MB. Parts travel
// as base64 and are stored as bytes: a quarter less space and database traffic.
import { fail, id } from './policy.js';
import { rosterResolver } from './roster.js';
import { rankBySearch } from './searchRank.js';

export const DOCUMENT_LIMITS = {
  length: Math.ceil(30 * 1024 * 1024 / 3) * 4, // a 30 MB PDF, in base64 characters
  chunk: 1300000,                              // base64 characters; 975 000 bytes, under Firestore's 1 MiB
  perUser: 20,
  // Everything together: 500 MB stored, counted like `length`. The exam data shares the same free
  // 1 GiB, so the shelf may not fill it.
  total: Math.ceil(500 * 1000 * 1000 / 3) * 4,
  thumb: 60000,
  title: 150,
  pages: 1000,
  viewers: 100,
};

const PAGE = 24;
// A search looks at the newest thousand documents, without their covers (60 KB each).
const SEARCHED = 1000;
const FOUND = 48;
const SEARCH_FIELDS = ['title', 'authorId', 'authorName', 'publishedAt', 'pages', 'length', 'chunks', 'audience', 'allowDownload', 'viewers'];
const whole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
// A private file is for its author and the chosen people only; an admin does not see it either.
const canView = (uid, doc) => doc.authorId === uid || doc.audience !== 'chosen' || Boolean(doc.viewers?.some(v => v.uid === uid));

export function documentService(db, now = Date.now) {
  const documents = () => db.collection('documents');
  const totals = () => db.collection('documentStats').doc('all');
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
    const found = await load(documentId, ['authorId', 'status', 'chunks', 'length']);
    if (found.data.authorId !== uid || found.data.status !== 'uploading')
      fail('permission-denied', 'Không thể ghi vào tài liệu này.');
    return found;
  };
  /** Delete a document with its parts and give its space back. */
  const remove = ref => db.runTransaction(async tx => {
    const [snapshot, stats] = await Promise.all([tx.get(ref), tx.get(totals())]);
    if (!snapshot.exists) return;
    const { chunks, length } = snapshot.data();
    for (let i = 0; i < chunks; i++) tx.delete(ref.collection('parts').doc(String(i)));
    tx.delete(ref);
    tx.set(totals(), { length: Math.max(0, (stats.data()?.length || 0) - length) });
  });

  /** What the shelf shows of one document. */
  const card = (uid, admin, [documentId, doc]) => {
    const { title, authorName, publishedAt, pages, length, chunks, thumb, audience = 'all', allowDownload = true, viewers = [] } = doc;
    const mine = doc.authorId === uid;
    return {
      id: documentId, title, authorName, publishedAt, pages, chunks, size: Math.floor(length * 3 / 4), thumb,
      audience, mine, canDelete: admin || mine, canDownload: mine || allowDownload,
      // Who else was chosen is the author's business only.
      ...(mine && { allowDownload, viewers: viewers.map(({ name, shortId, uid: viewer }) => ({ name, shortId, uid: viewer })) }),
    };
  };
  const find = async (uid, search) => {
    const { docs } = await documents().orderBy('publishedAt', 'desc').limit(SEARCHED).select(...SEARCH_FIELDS).get();
    const allowed = docs.map(doc => [doc.id, doc.data()]).filter(([, doc]) => canView(uid, doc));
    const found = rankBySearch(search, allowed, ([, doc]) => `${doc.title} ${doc.authorName}`).slice(0, FOUND);
    if (!found.length) return [];
    const covers = await db.getAll(...found.map(([documentId]) => documents().doc(documentId)), { fieldMask: ['thumb'] });
    return found.map(([documentId, doc], i) => [documentId, { ...doc, thumb: covers[i].data()?.thumb }]);
  };

  return {
    async createDocument(uid, { title, length, pages, thumb, ...settings } = {}) {
      const name = typeof title === 'string' ? title.trim() : '';
      if (!name || name.length > DOCUMENT_LIMITS.title) fail('invalid-argument', `Tên tài liệu cần từ 1 đến ${DOCUMENT_LIMITS.title} ký tự.`);
      if (!whole(length, 8, DOCUMENT_LIMITS.length)) fail('invalid-argument', 'File PDF phải nhỏ hơn 30 MB.');
      if (!whole(pages, 1, DOCUMENT_LIMITS.pages)) fail('invalid-argument', 'Số trang không hợp lệ.');
      if (typeof thumb !== 'string' || thumb.length > DOCUMENT_LIMITS.thumb || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(thumb))
        fail('invalid-argument', 'Ảnh bìa không hợp lệ.');
      const access = await privacy(settings);

      // Uploads abandoned half way are cleared before space is counted.
      const stale = await documents().where('expiresAt', '<', now()).limit(10).get();
      for (const doc of stale.docs) await remove(doc.ref);
      const mine = await documents().where('authorId', '==', uid).limit(DOCUMENT_LIMITS.perUser + 1).select().get();
      if (mine.docs.length >= DOCUMENT_LIMITS.perUser) fail('resource-exhausted', `Mỗi tài khoản đăng tối đa ${DOCUMENT_LIMITS.perUser} tài liệu. Hãy xóa bớt.`);

      const profile = (await db.collection('users').doc(uid).get()).data();
      const ref = documents().doc(), chunks = Math.ceil(length / DOCUMENT_LIMITS.chunk);
      await db.runTransaction(async tx => {
        const used = (await tx.get(totals())).data()?.length || 0;
        if (used + length > DOCUMENT_LIMITS.total) fail('resource-exhausted', 'Kho tài liệu đã đầy. Cần xóa bớt tài liệu cũ.');
        tx.set(totals(), { length: used + length });
        tx.set(ref, {
          title: name, authorId: uid, authorName: String(profile?.displayName || 'Người dùng').slice(0, 100),
          pages, length, chunks, thumb, ...access, status: 'uploading', expiresAt: now() + 3600000,
        });
      });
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
      // Names only: reading a 30 MB file back just to count its parts would waste the free quota.
      // Part numbers are checked on the way in, so the right count means all of them.
      const parts = await ref.collection('parts').select().get();
      if (parts.docs.length !== doc.chunks) fail('failed-precondition', 'Tài liệu chưa tải lên đủ.');
      await db.runTransaction(async tx => { tx.update(ref, { status: 'ready', publishedAt: now(), expiresAt: null }); });
      return {};
    },

    async listDocuments(uid, { before, search = '' } = {}) {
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
        const { docs } = await query.limit(PAGE + 1).get();
        for (const doc of docs) {
          const data = doc.data();
          if (canView(uid, data)) {
            if (visible.length === PAGE) { more = true; break; }
            visible.push([doc.id, data]);
          }
          cursor = data.publishedAt;
        }
        if (more || docs.length <= PAGE) break;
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

    async deleteDocument(uid, { documentId } = {}) {
      const { ref, data: doc } = await load(documentId, ['authorId']);
      if (doc.authorId !== uid && (await db.collection('users').doc(uid).get()).data()?.role !== 'admin')
        fail('permission-denied', 'Chỉ người đăng mới được xóa tài liệu này.');
      await remove(ref);
      return {};
    },
  };
}
