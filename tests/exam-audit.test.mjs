import test from 'node:test';
import assert from 'node:assert/strict';
import {auditQuestions,frameWarning,suggestedMasks} from '../src/features/exams/utils/examAudit.js';

test('warnings distinguish duplicates, OCR, leaked keys, layout and broken math', () => {
    const good = {num:1,content:'Giải $\\frac{x}{y}$',options:['$x$','$X$']};
    const broken = {num:3,content:'$\\frac{x}$ Đáp án: A',options:['A và B','A và B','[Cần bổ sung hình]']};
    const rows = auditQuestions([good,broken,good,{content:'<img src=""> $x'}],{shuffleOptions:true});
    assert.deepEqual(rows[0],[]);
    assert.match(rows[1].join(' '), /Nhảy số.*trùng.*lộ đáp án.*LaTeX.*đảo đáp án.*thiếu hình/);
    assert.match(rows[2].join(' '), /Trùng số.*Trùng nội dung/);
    assert.match(rows[3].join(' '), /Ảnh thiếu.*dấu \$/);
    assert.deepEqual(auditQuestions([{content:'<code>var x = $</code>'}]),[[]]);
});

test('a cropped image is checked for clipping separately from missing images', () => {
    const q = {content:'[IMG: data:image/png;base64,AAAA]', options:[]};
    assert.deepEqual(auditQuestions([q]),[[]]);
    assert.deepEqual(auditQuestions([{...q,cropWarnings:{0:'Kiểm tra khung'}}]),[['Kiểm tra khung']]);
});

test('mask suggestions follow solution lines up to the next question and flag clipped text', () => {
    const line = (text,top) => ({text,page:1,top,bottom:top+.04,parts:[{offset:0,end:text.length,x:.2,right:.6}]});
    const lines = [line('Đáp án: A',.1),line('Lời giải:',.2),line('2 x 3 = 6',.3),line('Câu 2. Một câu khác',.4)];
    const masks = suggestedMasks(lines);
    assert.equal(masks.length,3);
    assert.match(frameWarning(masks[0],lines),/đáp án/);
    assert.match(frameWarning({...masks[2],y:.31},lines),/cắt mất/);
    assert.equal(frameWarning({...masks[0],page:2},lines),'');
});
