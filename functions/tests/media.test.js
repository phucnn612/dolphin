import test from 'node:test';
import assert from 'node:assert/strict';
import {mediaService,attachMedia} from '../examMedia.js';

test('private images bind once and respect teacher, attempt and review access',async()=>{
  const m=new Map([['users/t',{role:'teacher'}],['users/s',{role:'student'}]]);
  let seq=0;
  const collection=name=>({doc:(id=String(++seq).padStart(20,'0'))=>{
    const path=name+'/'+id;
    const ref={path,id,collection:k=>collection(path+'/'+k),get:async()=>({id,ref,exists:m.has(path),data:()=>m.get(path)})};
    return ref;
  }});
  const db={collection,getAll:(...refs)=>Promise.all(refs.map(r=>r.get())),batch:()=>({
      set:(ref,data)=>m.set(ref.path,data.expiresAt?{...data,expiresAt:{toMillis:()=>data.expiresAt.getTime()}}:data),
      update:(ref,patch)=>m.set(ref.path,{...m.get(ref.path),...patch}),commit:async()=>{},
  })};
  const svc=mediaService(db,()=>10,(uid,e)=>uid+'-'+e);
  const data='data:image/png;base64,'+'AAAA'.repeat(200000);
  await assert.rejects(svc.storeExamImage('s',{data}),{code:'permission-denied'});
  const {url}=await svc.storeExamImage('t',{data});
  const hidden=await svc.storeExamImage('t',{data});
  const get=(uid,src=url)=>svc.getExamImage(uid,{imageId:src.split('/').pop()});
  const attach=uid=>attachMedia(db,db.batch(),uid,'e',[{content:'[IMG: '+url+']',explanation:'[IMG: '+hidden.url+']'}],null,()=>10);
  await assert.rejects(get('t'));
  await assert.rejects(attach('s'));
  await attach('t');
  await assert.rejects(attach('t'));
  assert.equal((await get('t')).data,data);
  await assert.rejects(get('s'));
  m.set('attemptStates/s-e',{activeId:'a',count:1});
  const attempt={studentId:'s',examId:'e',deadline:20,status:'active'};
  const exam={teacherId:'t',reviewSettings:{mode:'never'}};
  m.set('attempts/a',attempt);
  m.set('exams/e',exam);
  assert.equal((await get('s')).data,data);
  const imageId=url.split('/').pop();
  const strict={...attempt,exam:{securityLevel:'strict'},pageUntil:19,activePage:'writer',deliveryIndex:0,
    questions:[{content:url},{content:'other'}]};
  m.set('attempts/a',strict);
  await assert.rejects(get('s'),{code:'permission-denied'});
  assert.equal((await svc.getExamImage('s',{imageId,pageId:'writer'})).data,data);
  strict.deliveryIndex=1;
  await assert.rejects(svc.getExamImage('s',{imageId,pageId:'writer'}),{code:'permission-denied'});
  m.set('attempts/a',attempt);
  await assert.rejects(get('s',hidden.url));
  attempt.status='submitted';
  await assert.rejects(get('s'));
  exam.reviewSettings.mode='always';
  assert.equal((await get('s',hidden.url)).data,data);
});
