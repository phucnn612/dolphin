import { fieldValue, setField } from './documentLayout';

import { orientCanvas } from './pageLayout';
export async function openSource(file, loadPdfjs, rotations = {}) {
    const source=await loadSource(file,loadPdfjs);
    return {...source,async paint(n,canvas){
        await source.paint(n,canvas);
        orientCanvas(canvas,rotations[n]);
    }};
}
async function loadSource(file, loadPdfjs) {
    if (file.type.startsWith('image/')) {
        const image = await createImageBitmap(file);
        return {
            numPages:1, destroy:() => image.close(),
            async paint(_, canvas) {
                const ratio = Math.min(1, 3200 / Math.max(image.width, image.height), Math.sqrt(6e6 / (image.width * image.height)));
                canvas.width = Math.ceil(image.width * ratio);
                canvas.height = Math.ceil(image.height * ratio);
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = 'white';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
            },
        };
    }
    const lib = await loadPdfjs();
    const pdf = await lib.getDocument({data:await file.arrayBuffer()}).promise;
    return {
        numPages:pdf.numPages, destroy:() => pdf.destroy(),
        async paint(n, canvas) {
            const page = await pdf.getPage(n);
            const {width, height} = page.getViewport({scale:1});
            const scale = Math.min(1900 / width, 3300 / height, Math.sqrt(6e6 / (width * height)));
            const viewport = page.getViewport({scale});
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            try { await page.render({canvas, viewport}).promise; }
            finally { page.cleanup(); }
        },
    };
}

export function drawCrop(source, box, canvas) {
    const x = Math.floor(box.x * source.width), y = Math.floor(box.y * source.height);
    const w = Math.ceil(box.w * source.width), h = Math.ceil(box.h * source.height);
    if (w < 2 || h < 2) throw new Error('Khung quá nhỏ. Hãy kéo rộng khung.');
    const scale = Math.min(1, 1550 / Math.max(w,h));
    canvas.width = Math.ceil(w * scale);
    canvas.height = Math.ceil(h * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0,0, canvas.width, canvas.height);
    ctx.drawImage(source,x,y,w,h,0,0,canvas.width,canvas.height);
}

// Render each requested page once. Do not modify the working copy until
// every requested crop has succeeded. A cancelled batch leaves the draft intact.
export async function materialize(entries, source, onProgress, signal) {
    const jobs = new Map();
    const results = entries.map(e => ({ ...e, pending:{} }));
    const pieces = new Map();
    entries.forEach((entry, i) => {
        entry.boxes.forEach((box, index) => {
            if (!entry.pending[box.field]) return;
            if (!jobs.has(box.page)) jobs.set(box.page, []);
            jobs.get(box.page).push({box, i, index});
        });
    });
    if (!jobs.size) return results;
    const page = document.createElement('canvas'), cut = document.createElement('canvas');
    let length = 0, completed = 0;
    try {
        for (const [n, list] of jobs) {
            signal.throwIfAborted();
            onProgress('Đang cắt ảnh ' + (++completed) + '/' + jobs.size + ' trang…');
            await source.paint(n, page);
            for (const {box, i, index} of list) {
                signal.throwIfAborted();
                drawCrop(page, box, cut);
                const src = cut.toDataURL(cut.width * cut.height > 190000 ? 'image/jpeg' : 'image/png', .93);
                length += src.length;
                if (length > 32_000_000) throw new Error('Tổng dung lượng ảnh cắt quá lớn. Hãy chọn ít vùng hơn hoặc tách đề.');
                const id = i + '-' + box.field;
                if (!pieces.has(id)) pieces.set(id, []);
                pieces.get(id)[index] = '[IMG: ' + src + ']';
            }
        }
        for (const [id, images] of pieces) {
            const [i, field] = id.split('-').map(Number);
            const row = results[i];
            const before = entries[i].pending[field] === 'append' ? fieldValue(row.q, field) : '';
            row.q = setField(row.q, field, [before,...images].filter(Boolean).join('<br>'));
        }
        return results;
    } finally {
        page.width = page.height = cut.width = cut.height = 0;
    }
}
