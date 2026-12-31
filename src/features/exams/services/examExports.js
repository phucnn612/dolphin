import {toWordMath} from './wordMath.js';
import JSZip from 'jszip';
import {answerText, plain} from '../utils/examStudio.js';
// XML 1.0 cannot represent these control bytes.
// eslint-disable-next-line no-control-regex
export const esc=s=>String(s??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export const ns='http://schemas.openxmlformats.org/';
const office=ns+'officeDocument/2006/relationships';
export const rels=items=>'<Relationships xmlns="'+ns+'package/2006/relationships">'+items.map(([type,path],i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+office+'/'+type+'" Target="'+path+'"/>').join('')+'</Relationships>';
export function container(parts){
  const zip=new JSZip();
  zip.file('_rels/.rels',rels([['officeDocument',parts[0][0]]]));
  zip.file('[Content_Types].xml','<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>'+parts.map(([path,type])=>'<Override PartName="/'+path+'" ContentType="application/vnd.openxmlformats-officedocument.'+type+'+xml"/>').join('')+'</Types>');
  return zip;
}
/** Embeds a data: picture in a Word package and returns the run that shows it. */
export async function pictureRun(zip,pictures,data){
  if(!/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(data))throw Error('Cần thay ảnh không đọc được trước khi xuất Word.');
  const bmp=await createImageBitmap(await (await fetch(data)).blob());
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,1600/bmp.width,1800/bmp.height);
  canvas.width=Math.max(1,bmp.width*scale);canvas.height=Math.max(1,bmp.height*scale);
  canvas.getContext('2d').drawImage(bmp,0,0,canvas.width,canvas.height);bmp.close();
  const id=pictures.length+1,path='media/i'+id+'.png';
  pictures.push(['image',path]);
  zip.file('word/'+path,canvas.toDataURL().split(',')[1],{base64:true});
  const factor=Math.min(9525,5200000/canvas.width,7000000/canvas.height);
  const size='cx="'+Math.round(canvas.width*factor)+'" cy="'+Math.round(canvas.height*factor)+'"';
  return '<w:r><w:drawing><wp:inline><wp:extent '+size+'/><wp:docPr id="'+id+'" name="Hình '+id+'"/><a:graphic><a:graphicData uri="'+ns+'drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="'+id+'" name="image"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId'+id+'"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext '+size+'/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
}
export const documentXml=body=>'<w:document xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w="'+ns+'wordprocessingml/2006/main" xmlns:r="'+office+'" xmlns:wp="'+ns+'drawingml/2006/wordprocessingDrawing" xmlns:a="'+ns+'drawingml/2006/main" xmlns:pic="'+ns+'drawingml/2006/picture"><w:body>'+body+'</w:body></w:document>';
export function spreadsheet(rows){
  const zip=container([['xl/workbook.xml','spreadsheetml.sheet.main'],['xl/worksheets/sheet1.xml','spreadsheetml.worksheet']]);
  const sheet=ns+'spreadsheetml/2006/main';
  zip.file('xl/workbook.xml','<workbook xmlns="'+sheet+'" xmlns:r="'+office+'"><sheets><sheet name="Dolphin" sheetId="1" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels',rels([['worksheet','worksheets/sheet1.xml']]));
  const cells=rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((text,j)=>{
    if(String(text).length>32767)throw Error('Có ô vượt giới hạn 32767 ký tự của Excel.');
    let col='';
    for(let n=j+1;n>0;n=Math.floor((n-1)/26))col=String.fromCharCode(65+(n-1)%26)+col;
    return '<c r="'+col+(i+1)+'" t="inlineStr"><is><t xml:space="preserve">'+esc(text)+'</t></is></c>';
  }).join('')+'</row>').join('');
  zip.file('xl/worksheets/sheet1.xml','<worksheet xmlns="'+sheet+'"><sheetData>'+cells+'</sheetData></worksheet>');
  return zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
}
export function excelRows(rows){
  const n=Math.max(4,...rows.map(q=>q.options?.length||0));
  const letters=Array.from({length:n},(_,i)=>String.fromCharCode(65+i));
  const text=s=>plain((s||'').replace(/\[IMG:[^\]]*\]/g,'[Hình trong bản Word]'));
  return [['Câu hỏi',...letters,'Đáp án','Loại câu hỏi','Lời giải','Điểm','Danh sách chọn'],...rows.map(q=>[text(q.content),...letters.map((_,i)=>text(q.options?.[i])),answerText(q),q.type,text(q.explanation),q.points??'',(q.choices||[]).map(text).join(' | ')])];
}
export async function docx(rows,title){
  const zip=container([['word/document.xml','wordprocessingml.document.main']]);
  const pictures=[],paragraphs=[];
  async function paragraph(content){
    let runs='';
    for(const part of content.split(/(\[IMG:[^\]]*\]|\$\$[^$]+\$\$|\$[^$\n]+\$)/g)){
      if(part.startsWith('$')&&part.endsWith('$')){
        const math=toWordMath(plain(part));
        if(math){runs+=math;continue;}
      }
      if(!part.startsWith('[IMG:')){
        runs+=plain(part).split('\n').map(s=>'<w:r><w:t xml:space="preserve">'+esc(s)+'</w:t></w:r>').join('<w:r><w:br/></w:r>');
        continue;
      }
      runs+=await pictureRun(zip,pictures,part.slice(5,-1).trim());
    }
    paragraphs.push('<w:p>'+runs+'</w:p>');
  }
  await paragraph(title);
  let section;
  for(const [i,q] of rows.entries()){
    if(q.section && section!==q.section)await paragraph('Phần '+q.section);
    section=q.section;
    await paragraph('Câu '+(i+1)+'. '+q.content);
    if(q.choices?.length)await paragraph('Chọn trong '+q.choices.join(' / '));
    for(const [j,v] of (q.options||[]).entries())await paragraph((q.type==='multi_true_false'?String.fromCharCode(97+j)+')':String.fromCharCode(65+j)+'.')+' '+v);
    if(q.type==='short_answer'||q.type==='essay')await paragraph('........................................................');
  }
  zip.file('word/_rels/document.xml.rels',rels(pictures));
  zip.file('word/document.xml',documentXml(paragraphs.join('')+'<w:sectPr/>'));
  return zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
}
export async function exportCodes(sets,title){
  const zip=new JSZip();
  const table=[['Mã đề',...sets[0].map((_,i)=>i+1)]];
  for(const [i,rows] of sets.entries()){
    const code=101+i;
    zip.file(code+'.docx',await docx(rows,title+' · Mã đề '+code));
    table.push([code,...rows.map(answerText)]);
  }
  zip.file('dap-an.xlsx',await spreadsheet(table));
  return zip.generateAsync({type:'uint8array'});
}
export function download(bytes,name){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([bytes]));
  a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
