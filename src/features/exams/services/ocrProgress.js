import {loadDraft,writeDraft,deleteScanRecords} from './draftStore.js';

export function pauseControl(signal){
    let release,wait;
    function resume(){release?.();release=null;wait=null;}
    signal.addEventListener('abort',resume,{once:true});
    return {
        pause(){if(!signal.aborted&&!wait)wait=new Promise(resolve=>{release=resolve;});},
        resume,
        async ready(){if(wait)await wait;signal.throwIfAborted();}
    };
}

// One resumable scan per user. Store only OCR output and source positions, never a PDF.
export async function pageReader({file,uid,remember,read,report,control,progress,storage={loadDraft,writeDraft,deleteScanRecords}}){
    const key='dolphin-scan-v8-'+JSON.stringify(uid)+':';
    let digest,active=remember&&uid;
    const disable=()=>{active=false;report.cacheFailed=true;};
    if(active){
        try{
            const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
            digest=Array.from(new Uint8Array(hash)).join('.');
            const old=await storage.loadDraft(key);
            if(old?.digest!==digest){
                if(old)await clearScan(uid,storage);
                await storage.writeDraft(key,{digest});
            }
        }catch{disable();}
    }
    const arrays=['lines','ocrChecks','uncertainPages','repairedLabels','ocrKeyNumbers'];
    return async(page,n,total)=>{
        await control.ready();
        const id=key+'-'+n;
        const before=Object.fromEntries(arrays.map(k=>[k,report[k]?.length||0]));
        const state={last:report.lastOcrNumber,bytes:report.imageBytes||0};
        let saved;
        if(active){
            try{saved=await storage.loadDraft(id);}catch{disable();}
        }
        const reused=saved?.digest===digest && !!saved && saved.state.last===state.last && saved.state.bytes===state.bytes;
        let html;
        if(reused){
            html=saved.html;
            for(const k of arrays)if(saved.delta[k]?.length)(report[k]??=[]).push(...saved.delta[k]);
            Object.assign(report,saved.counts);
            if(saved.marked)(report.markedPages??=new Set()).add(n);
            for(const k of ['rotations','columns'])if(saved[k])(report[k]??={})[n]=saved[k];
        }else{
            html=await read(page,n,total);
            if(active){
                const delta=Object.fromEntries(arrays.map(k=>[k,report[k]?.slice(before[k])]));
                const counts={lastOcrNumber:report.lastOcrNumber,mathImages:report.mathImages,imageBytes:report.imageBytes};
                try{
                    await storage.writeDraft(id,{digest,state,delta,counts,html,rotations:report.rotations?.[n],
                        columns:report.columns?.[n],marked:report.markedPages?.has(n)});
                }catch{disable();}
            }
        }
        progress({n,total,reused,lines:report.lines.length-before.lines,sample:report.lines[before.lines]?.text?.slice(0,80),failed:report.cacheFailed});
        await control.ready();
        return html;
    };
}
export async function clearScan(uid,storage={deleteScanRecords}){
    const key='dolphin-scan-v8-'+JSON.stringify(uid)+':';
    return storage.deleteScanRecords(key);
}
