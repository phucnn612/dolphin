import { monitored, examForStudent } from './strictDelivery.js';
import { FieldValue } from 'firebase-admin/firestore';
import { r2Store, R2_TOTAL } from './r2.js';
import { fail, id, publicQuestions, reviewAllowed } from './policy.js';

const urlPrefix='https://dolphin.invalid/media/';
const assetPattern=/https:\/\/dolphin\.invalid\/media\/([a-zA-Z0-9]{20})/g;
const chunkSize=700000;

// Pictures in R2 share one total with the documents there.
const filesTotal=db=>db.collection('documentStats').doc('files');

export function mediaService(db,now,stateId,files=r2Store()) {
  const get=async (col,key)=>(await db.collection(col).doc(id(key)).get()).data();
  /** What someone may see of an exam's pictures, and whether the browser may keep them for a while. */
  const access=async (uid,{teacherId,examId},pageId)=>{
    if(uid===teacherId) return {keep:true,sees:()=>true};
    const none={keep:false,sees:()=>false};
    const [state,exam]=await Promise.all([get('attemptStates',stateId(uid,examId)),get('exams',examId)]);
    const attempt=state?.activeId && await get('attempts',state.activeId);
    if(!attempt || attempt.studentId!==uid || attempt.examId!==examId) return none;
    const active=attempt.status==='active' && attempt.deadline>now();
    const review=(attempt.status==='submitted' || state.count>1) && exam && reviewAllowed(exam,uid,now());
    if(attempt.status==='active' && monitored(attempt.exam)){
      if(!active || !pageId || pageId!==attempt.activePage || attempt.pageUntil<=now() || !Number.isInteger(attempt.deliveryIndex)) return none;
      const current=examForStudent(attempt), shown=JSON.stringify([current.questions,current.mathDictionary,current.originalPaper]);
      return {keep:false,sees:(imageId,asset)=>!asset.reviewOnly && shown.includes(urlPrefix+imageId)};
    }
    return {keep:!monitored(attempt.exam) && !monitored(exam),sees:(imageId,asset)=>Boolean((active && !asset.reviewOnly) || review)};
  };
  return {
    async storeExamImage(uid,{data}) {
      const profile=await get('users',uid);
      if(!['teacher','admin'].includes(profile?.role)) fail('permission-denied','Cần tài khoản giáo viên để lưu ảnh đề.');
      if(typeof data!=='string' || data.length>4000000 ||
        !/^data:image\/(?:jpeg|jpg|png|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(data))
        fail('invalid-argument','Ảnh không hợp lệ hoặc quá 3 MB.');
      const doc=db.collection('examMedia').doc(), batch=db.batch();
      const expiresAt=new Date(now()+86400000);
      if(files){
        const type=data.slice(5,data.indexOf(';')).replace('jpg','jpeg'), bytes=Buffer.from(data.slice(data.indexOf(',')+1),'base64');
        const used=(await filesTotal(db).get()).data()?.length||0;
        if(used+bytes.length>R2_TOTAL) fail('resource-exhausted','Kho ảnh đã đầy. Cần xóa bớt tài liệu cũ.');
        // The record goes first: if the picture then fails to arrive, the sweep clears both.
        batch.set(doc,{teacherId:uid,bytes:bytes.length,type,expiresAt});
        batch.set(filesTotal(db),{length:FieldValue.increment(bytes.length)},{merge:true});
        await batch.commit();
        await files.putImage(doc.id,bytes,type);
        return {url:urlPrefix+doc.id};
      }
      const chunks=Math.ceil(data.length/chunkSize);
      batch.set(doc,{teacherId:uid,chunks,expiresAt});
      for(let i=0;i<chunks;i++) batch.set(doc.collection('parts').doc(String(i)),{data:data.slice(i*chunkSize,(i+1)*chunkSize)});
      await batch.commit();
      return {url:urlPrefix+doc.id};
    },
    /** Links to several pictures of one page. One that may not be seen, or is not in R2, is left out. */
    async getExamImages(uid,{imageIds,pageId}) {
      if(!Array.isArray(imageIds) || !imageIds.length || imageIds.length>40) fail('invalid-argument','Danh sách ảnh không hợp lệ.');
      const found=await db.getAll(...[...new Set(imageIds)].map(key=>db.collection('examMedia').doc(id(key))));
      const rules=new Map(), links={};
      await Promise.all(found.map(async snapshot=>{
        const asset=snapshot.data();
        if(!asset?.examId || !asset.bytes || !files) return;
        const key=asset.examId+'/'+asset.teacherId;
        if(!rules.has(key)) rules.set(key,access(uid,asset,pageId));
        const rule=await rules.get(key);
        if(rule.sees(snapshot.id,asset)) links[snapshot.id]=files.imageLink(snapshot.id,rule.keep);
      }));
      return {links};
    },
    async getExamImage(uid,{imageId,pageId,link}) {
      const doc=db.collection('examMedia').doc(id(imageId));
      const asset=(await doc.get()).data();
      const rule=asset?.examId && await access(uid,asset,pageId);
      if(!rule || !rule.sees(imageId,asset)) fail('permission-denied','Không có quyền xem ảnh này.');
      if(asset.bytes){
        if(!files) fail('unavailable','Kho ảnh đang tạm ngưng. Vui lòng thử lại sau.');
        if(link===true) return {url:files.imageLink(doc.id,rule.keep)};
        // Pages opened before R2, and networks that block it, get the picture through this server.
        const bytes=await files.getImage(doc.id);
        if(!bytes) fail('not-found','Thiếu dữ liệu ảnh.');
        return {data:`data:${asset.type};base64,${bytes.toString('base64')}`};
      }
      const parts=await Promise.all(Array.from({length:asset.chunks},(_,i)=>doc.collection('parts').doc(String(i)).get()));
      if(parts.some(p=>!p.exists)) fail('not-found','Thiếu dữ liệu ảnh.');
      return {data:parts.map(p=>p.data().data).join('')};
    },
  };
}

// Discard abandoned uploads in bounded batches. An attachment that won the
// race with cleanup is protected by the update-time precondition.
export async function sweepMedia(db, now, files=r2Store()) {
  const stale=await db.collection('examMedia').where('expiresAt','>',new Date(0))
    .where('expiresAt','<',new Date(now())).limit(25).get();
  if(stale.empty) return;
  const batch=db.batch(), pictures=[];
  let freed=0;
  for(const doc of stale.docs){
    const {chunks=0,bytes,examId}=doc.data();
    if(examId || (bytes && !files)) continue;
    if(bytes){ pictures.push(doc.id); freed+=bytes; }
    batch.delete(doc.ref,{lastUpdateTime:doc.updateTime});
    for(let i=0;i<chunks;i++) batch.delete(doc.ref.collection('parts').doc(String(i)));
  }
  if(freed) batch.set(filesTotal(db),{length:FieldValue.increment(-freed)},{merge:true});
  await batch.commit();
  // Only after the records are gone: a picture attached meanwhile fails the commit and stays.
  await Promise.all(pictures.map(key=>files.removeImage(key)));
}

// Give up the pictures of a removed exam that nobody took. Its students would still need them for review.
// The exam is archived first, so no attempt can start after this looks; a failure is made up for by later sweeps.
export async function releaseMedia(db, examId, now, files=r2Store()) {
  const taken=await Promise.all(['attempts','submissions'].map(name=>db.collection(name).where('examId','==',examId).limit(1).get()));
  if(taken.some(found=>found.docs.length)) return;
  const {docs}=await db.collection('examMedia').where('examId','==',examId).get();
  if(!docs.length) return;
  const batch=db.batch();
  for(const doc of docs) batch.update(doc.ref,{examId:null,expiresAt:new Date(now()-1)});
  await batch.commit();
  for(let swept=0;swept<docs.length;swept+=25) await sweepMedia(db,now,files);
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
