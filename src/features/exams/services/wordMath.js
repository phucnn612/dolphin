import katex from 'katex';

const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const wrap=(tag,v)=>'<m:'+tag+'>'+v+'</m:'+tag+'>';
const EMPTY_BODY='<m:e></m:e></m:nary>';
const DOUBLE_STRUCK={C:'ℂ',N:'ℕ',P:'ℙ',Q:'ℚ',R:'ℝ',Z:'ℤ'};
function convert(node){
    const children=Array.from(node.childNodes).filter(n=>n.nodeType===1);
    // What follows an integral or sum is its body; an empty body shows as a gap in Word.
    const parts=()=>children.map(convert).reduceRight((rest,one)=>one.endsWith(EMPTY_BODY)
        ? one.slice(0,-EMPTY_BODY.length)+wrap('e',rest)+'</m:nary>' : one+rest,'');
    const at=i=>convert(children[i]);
    const tag=node.localName||node.nodeName;
    switch(tag){
        case 'math':case 'mrow':case 'mstyle':case 'mpadded':return parts();
        case 'semantics':return at(0);
        case 'mi':case 'mo':case 'mn':case 'mtext':case 'ms':{
            const text=node.getAttribute('mathvariant')==='double-struck'
                ? Array.from(node.textContent,c=>DOUBLE_STRUCK[c]||c).join('') : node.textContent;
            return wrap('r','<m:t xml:space="preserve">'+esc(text)+'</m:t>');
        }
        case 'mspace':return wrap('r','<m:t xml:space="preserve"> </m:t>');
        case 'mfrac':return wrap('f',wrap('num',at(0))+wrap('den',at(1)));
        case 'msqrt':case 'mroot':return wrap('rad',(tag==='msqrt'?'<m:radPr><m:degHide m:val="1"/></m:radPr>':'')+
            wrap('deg',tag==='msqrt'?'':at(1))+wrap('e',tag==='msqrt'?parts():at(0)));
        case 'msup':case 'msub':case 'msubsup':case 'munder':case 'mover':case 'munderover':{
            const both=tag==='msubsup'||tag==='munderover',sub=both||tag==='msub'||tag==='munder';
            const op=children[0]?.textContent;
            if(children[0]?.localName==='mo' && /^[∫∬∭∮∯∰∑∏∐⋃⋂]$/.test(op)){
                const under=tag==='munder'||tag==='munderover'||tag==='mover';
                const lo=sub?at(1):'',hi=both?at(2):sub?'':at(1);
                const props='<m:chr m:val="'+op+'"/><m:limLoc m:val="'+(under?'undOvr':'subSup')+'"/>'+
                    (lo?'':'<m:subHide m:val="1"/>')+(hi?'':'<m:supHide m:val="1"/>');
                return wrap('nary',wrap('naryPr',props)+wrap('sub',lo)+wrap('sup',hi)+wrap('e',''));
            }
            if(node.getAttribute('accent')==='true'||node.getAttribute('accentunder')==='true')throw Error();
            return wrap(both?'sSubSup':sub?'sSub':'sSup',wrap('e',at(0))+(sub?wrap('sub',at(1)):'')+
                (both||!sub?wrap('sup',at(both?2:1)):''));
        }
        case 'mtable':return wrap('m',parts());
        case 'mtr':return wrap('mr',parts());
        case 'mtd':return wrap('e',parts());
        default:throw Error();
    }
}
export function toWordMath(token){
    if(typeof DOMParser==='undefined'||token.length>5000)return '';
    const tex=token.replace(/^\$\$?|\$\$?$/g,'');
    if(!tex.trim())return '';
    try{
        const output=katex.renderToString(tex,{output:'mathml',throwOnError:true,trust:false,maxExpand:500,maxSize:30});
        const xml=new DOMParser().parseFromString(output,'application/xml');
        const math=xml.getElementsByTagName('math')[0];
        if(!math||xml.getElementsByTagName('parsererror').length)return '';
        const content=convert(math);
        return content?wrap('oMath',content):'';
    }catch{return '';}
}
