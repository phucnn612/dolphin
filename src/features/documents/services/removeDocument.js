import { deleteDocument } from '@/features/exams/services/examApi';

/** Asks, then deletes a document. Returns whether it is gone. */
export async function removeDocument(info) {
  if (!window.confirm(`Xóa "${info.title}"? Không lấy lại được.`)) return false;
  try { await deleteDocument({ documentId: info.id }); return true; } catch (e) { window.alert(e.message); return false; }
}
