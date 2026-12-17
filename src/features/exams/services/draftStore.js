// IndexedDB uses structured clone (File, Blob and shared references included).
let opening,connection;
function database() {
    if(!opening) opening=new Promise((resolve,reject)=>{
        const req=indexedDB.open('dolphin-exam-drafts',1);
        req.onupgradeneeded=()=>req.result.createObjectStore('work');
        req.onsuccess=()=>{connection=req.result;resolve(connection);};
        req.onerror=()=>reject(req.error);
    });
    return opening;
}
async function operation(mode,run) {
    const db=connection || await database();
    return new Promise((resolve,reject)=>{
        const tx=db.transaction('work',mode);
        const req=run(tx.objectStore('work'));
        tx.oncomplete=()=>resolve(req.result);
        tx.onabort=()=>reject(tx.error);
    });
}
export async function loadDraft(key) {
    const stored=await operation('readonly',s=>s.get(key));
    if(stored) return stored;
    const legacy=JSON.parse(localStorage.getItem(key)||'null');
    if(legacy) return {...legacy,examSecurityLevel:legacy.securityLevel,examAllowMobile:legacy.allowMobile};
}
export async function writeDraft(key,draft) {
    await operation('readwrite',s=>draft ? s.put(draft,key) : s.delete(key));
    try{ localStorage.removeItem(key); }catch{ /* storage disabled */ }
}

// Delete a scan and its page records in a single transaction.
export function deleteScanRecords(key){
    return operation('readwrite',store=>store.delete(IDBKeyRange.bound(key,key+'\uffff')));
}
