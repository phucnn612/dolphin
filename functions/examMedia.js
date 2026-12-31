import { monitored, examForStudent } from './strictDelivery.js';
import { fail, id, publicQuestions, reviewAllowed } from './policy.js';

const urlPrefix='https://dolphin.invalid/media/';
const assetPattern=/https:\/\/dolphin\.invalid\/media\/([a-zA-Z0-9]{20})/g;
const chunkSize=700000;

export function mediaService(db,now,stateId) {
  const get=async (col,key)=>(await db.collection(col).doc(id(key)).get()).data();
  return {
    async storeExamImage(uid,{data}) {
      const profile=await get('users',uid);
      if(!['teacher','admin'].includes(profile?.role)) fail('permission-denied','Cần tài khoản giáo viên để lưu ảnh đề.');
      if(typeof data!=='string' || data.length>4000000 ||
        !/^data:image\/(?:jpeg|jpg|png|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(data))
        fail('invalid-argument','Ảnh không hợp lệ hoặc quá 3 MB.');
      const doc=db.collection('examMedia').doc(), batch=db.batch();
      const chunks=Math.ceil(data.length/chunkSize);
      const expiresAt=new Date(now()+86400000);
      batch.set(doc,{teacherId:uid,chunks,expiresAt});
      for(let i=0;i<chunks;i++) batch.set(doc.collection('parts').doc(String(i)),{data:data.slice(i*chunkSize,(i+1)*chunkSize)});
      await batch.commit();
      return {url:urlPrefix+doc.id};
    },
    async getExamImage(uid,{imageId,pageId}) {
      const doc=db.collection('examMedia').doc(id(imageId));
      const asset=(await doc.get()).data();
      const deny=()=>fail('permission-denied','Không có quyền xem ảnh này.');
      if(!asset?.examId) deny();
      if(uid!==asset.teacherId){
        const state=await get('attemptStates',stateId(uid,asset.examId));
        if(!state?.activeId) deny();
        const attempt=await get('attempts',state.activeId);
        if(attempt?.studentId!==uid || attempt.examId!==asset.examId) deny();
        const exam=await get('exams',asset.examId);
        const active=attempt.status==='active' && attempt.deadline>now() && !asset.reviewOnly;
        const review=(attempt.status==='submitted' || state.count>1) && exam && reviewAllowed(exam,uid,now());
        if(!active && !review) deny();
        if (attempt.status === 'active' && monitored(attempt.exam)) {
          if (!active || !pageId || pageId !== attempt.activePage || attempt.pageUntil <= now() ||
              !Number.isInteger(attempt.deliveryIndex)) deny();
          const current = examForStudent(attempt);
          if (!JSON.stringify([current.questions, current.mathDictionary, current.originalPaper]).includes(urlPrefix + imageId)) deny();
        }
      }
      const parts=await Promise.all(Array.from({length:asset.chunks},(_,i)=>doc.collection('parts').doc(String(i)).get()));
      if(parts.some(p=>!p.exists)) fail('not-found','Thiếu dữ liệu ảnh.');
      return {data:parts.map(p=>p.data().data).join('')};
    },
  };
}

// Discard abandoned uploads in bounded batches. An attachment that won the
// race with cleanup is protected by the update-time precondition.
export async function sweepMedia(db, now) {
  const stale=await db.collection('examMedia').where('expiresAt','>',new Date(0))
    .where('expiresAt','<',new Date(now())).limit(25).get();
  if(stale.empty) return;
  const batch=db.batch();
  for(const doc of stale.docs){
    const {chunks,examId}=doc.data();
    if(examId) continue;
    batch.delete(doc.ref,{lastUpdateTime:doc.updateTime});
    for(let i=0;i<chunks;i++) batch.delete(doc.ref.collection('parts').doc(String(i)));
  }
  await batch.commit();
}

// Attach once, in the same atomic commit as the exam. An uploaded image ID
// from another teacher or a previous publication is never transferable.
export async function attachMedia(db,batch,uid,examId,questions,paper,now) {
  const ids=value=>new Set(Array.from(JSON.stringify(value).matchAll(assetPattern),m=>m[1]));
  const visible=ids([publicQuestions(questions),paper]);
  const all=ids([questions,paper]);
  if(!all.size) return;
  if(all.size>490) fail('invalid-argument','Đề vượt giới hạn 490 ảnh. Hãy chia nhỏ đề.');
  const refs=[...all].map(k=>db.collection('examMedia').doc(k));
  for(let i=0;i<refs.length;i+=50){
    const snapshots=await db.getAll(...refs.slice(i,i+50));
    for(const snap of snapshots){
      const asset=snap.data();
      if(!asset || asset.teacherId!==uid || asset.examId || asset.expiresAt.toMillis()<=now())
        fail('permission-denied','Ảnh không thuộc phiên tải đề này.');
      batch.update(snap.ref,{examId,reviewOnly:!visible.has(snap.id),expiresAt:null},{lastUpdateTime:snap.updateTime});
    }
  }
}
