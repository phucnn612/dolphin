// PDF.js reports image corners and path bounds as fractions of the rendered
// page. Keep the same bottom-up coordinates as the text until cropping.
function imageRegions(coords, width, height) {
    const regions = [];
    for (let i = 0; i + 5 < (coords?.length || 0); i += 6) {
        const [x, y, a, b, c, d] = coords.subarray(i, i + 6);
        const xs = [x, a, c, a + c - x], ys = [y, b, d, b + d - y];
        regions.push({
            left: Math.min(...xs) * width, right: Math.max(...xs) * width,
            bottom: (1 - Math.max(...ys)) * height, top: (1 - Math.min(...ys)) * height,
        });
    }
    return regions;
}

const intersects = (a, b, gap = 0) => a.right + gap >= b.left && b.right + gap >= a.left &&
    a.top + gap >= b.bottom && b.top + gap >= a.bottom;

function pathRegions(boxes, ops, pathCode, width, height) {
    const regions = [];
    if (!boxes?.minX || !pathCode) return regions;
    for (let i = 0; i < boxes.length && regions.length < 250; i++) {
        if (ops[i] !== pathCode || boxes.isEmpty(i)) continue;
        const box = {
            left: boxes.minX(i) * width, right: boxes.maxX(i) * width,
            bottom: (1 - boxes.maxY(i)) * height, top: (1 - boxes.minY(i)) * height,
        };
        // Discard rules, backgrounds, table borders and page frames.
        if (box.right - box.left < 7 || box.top - box.bottom < 7 ||
            box.right - box.left > width * 0.9 || box.top - box.bottom > height * 0.6) continue;
        for (let j = regions.length - 1; j >= 0; j--) {
            const prev = regions[j];
            if (!intersects(box, prev, 2)) continue;
            box.left = Math.min(box.left, prev.left);
            box.right = Math.max(box.right, prev.right);
            box.top = Math.max(box.top, prev.top);
            box.bottom = Math.min(box.bottom, prev.bottom);
            regions.splice(j, 1);
        }
        regions.push(box);
    }
    return regions.filter(r => r.right - r.left > 25 && r.top - r.bottom > 18);
}

// A continuous stroke just beneath an option label is evidence of an underline.
// Inspect only the marker so an underlined word in the option cannot set its key.
function markUnderlines(ctx, items, scale, height) {
    for (const item of items) {
        const marker = item.str.match(/^([A-H][.)]|[a-h]\))(?=\s|$)/);
        if (!marker || item.size < 5) continue;
        const x = Math.round((item.x + item.size * .07) * scale);
        const y = Math.round((height - item.y) * scale) + 1;
        const w = Math.max(4, Math.round(Math.min(item.w, item.size * .61) * scale));
        const h = Math.max(2, Math.ceil(item.size * .21 * scale));
        const tag=ctx.getImageData(x-w,y-2*w,3*w,3*w).data;
        let ink=0, edge=0;
        for(let k=0;k<tag.length;k+=4){
            if(tag[k+3]<150 || Math.max(tag[k],tag[k+1],tag[k+2])-Math.min(tag[k],tag[k+1],tag[k+2])<85) continue;
            ink++;
            const u=k/4%(3*w),v=Math.floor(k/4/(3*w));
            if(u<.7*w || u>2.3*w || v<.45*w || v>2.25*w) edge++;
        }
        if(ink>w*w*.16) item.markerColor=edge>ink*.2?'FFA000':'D00000';
        const data = ctx.getImageData(x, y, w, h).data;
        for (let row = 0; row < h; row++) {
            let dark = 0;
            for (let k = row * w * 4; k < (row + 1) * w * 4; k += 4) {
                if (data[k] + data[k + 1] + data[k + 2] < 600 && data[k + 3] > 150) dark++;
            }
            if (dark >= w * .9) { item.underline = marker[1].length; break; }
        }
    }
}


// Require both the vertical layout and a printed horizontal rule. Two ordinary
// lines of numbers must not become fractions just because they happen to align.
function joinFractions(ctx, items, scale, height) {
    const symbols = items.filter(it => /^[a-zA-Z0-9+−-]{1,10}$/.test(it.str.trim()) && it.w > 0 && it.size >= 5)
        .sort((a, b) => a.x + a.w / 2 - b.x - b.w / 2);
    const consumed = new Set();
    for (let i = 0; i < symbols.length; i++) {
        const a = symbols[i], mid = a.x + a.w / 2;
        if (consumed.has(a) || a.fraction) continue;
        for (let j = i + 1; j < symbols.length && j < i + 64; j++) {
            const b = symbols[j];
            if (b.x + b.w / 2 - mid > a.size * .15) break;
            if (consumed.has(b) || b.fraction || Math.abs(a.size - b.size) > .2 * a.size) continue;
            const [upper, lower] = a.y > b.y ? [a, b] : [b, a];
            const gap = upper.y - lower.y;
            if (gap < a.size * .92 || gap > a.size * 1.85) continue;
            const w = Math.max(a.w, b.w);
            const x = Math.round((mid - w / 2 - 1) * scale);
            const y = Math.round((height - upper.y) * scale);
            const width = Math.max(5, Math.round((w + 2) * scale));
            const rows = Math.ceil((gap - .7 * lower.size) * scale);
            const pixels = ctx.getImageData(x, y, width, rows).data;
            let bar = -1;
            for (let r = 0; r < rows; r++) {
                let ink = 0;
                for (let k = r * width * 4; k < (r + 1) * width * 4; k += 4) {
                    if (pixels[k] + pixels[k + 1] + pixels[k + 2] < 600 && pixels[k + 3] > 150) ink++;
                }
                if (ink >= width * .92) { bar = r; break; }
            }
            if (bar === -1) continue;
            upper.str = '$\\frac{' + upper.str.trim() + '}{' + lower.str.trim() + '}$';
            upper.bounds = {top:upper.y + upper.size, bottom:lower.y - lower.size * .27};
            upper.x = mid - w / 2;
            upper.w = w;
            upper.y = height - (y + bar) / scale - a.size * .32;
            upper.size *= 1.25;
            upper.eol = false;
            upper.fraction = true;
            consumed.add(lower);
            break;
        }
    }
    return items.filter(it => !consumed.has(it));
}

function crop(canvas, box, scale, height) {
    const x = Math.max(0, Math.floor(box.left * scale));
    const y = Math.max(0, Math.floor((height - box.top) * scale));
    const w = Math.min(canvas.width - x, Math.ceil((box.right - box.left) * scale));
    const h = Math.min(canvas.height - y, Math.ceil((box.top - box.bottom) * scale));
    if (w <= 1 || h <= 1) return null;
    const cut = document.createElement('canvas');
    const factor = Math.min(1, 1400 / Math.max(w, h));
    cut.width = Math.ceil(w * factor);
    cut.height = Math.ceil(h * factor);
    const ctx = cut.getContext('2d');
    ctx.drawImage(canvas, x, y, w, h, 0, 0, cut.width, cut.height);
    const result = cut.toDataURL(cut.width * cut.height > 260000 ? 'image/jpeg' : 'image/png', .93);
    cut.width = cut.height = 0;
    return result;
}

function placeRegion(box, items, src) {
    const h = box.top - box.bottom, w = box.right - box.left;
    const center = (box.top + box.bottom) / 2;
    const nearby = items.find(it => it.str.trim() && Math.abs(it.y + it.size * .32 - center) < it.size * .65 &&
        (it.x + it.w <= box.left + 2 || it.x >= box.right - 2));
    // A tall drawing belongs at its top edge. Small objects like inline maths
    // and picture choices should share the baseline of the surrounding text.
    const inline = nearby && (h <= nearby.size * 3 || /^[a-h][.)]$/i.test(nearby.str.trim()));
    return {
        str: '[IMG: ' + src + ']', visual: true, bounds: box, x: box.left, w,
        y: inline ? nearby.y : box.top - Math.min(10, h / 2),
        size: inline ? nearby.size : 10, st: {}, eol: false,
    };
}

export async function addPdfVisuals(page, viewport, items, operators, ops, report) {
    if (!page.render || !ops || !viewport?.height || !items.some(it => it.str.trim())) return;
    const { width, height } = viewport;
    const scale = Math.min(2.5, 3600 / Math.max(width, height), Math.sqrt(5_000_000 / (width * height)));
    if (!Number.isFinite(scale) || scale <= 0) return;
    const canvas = document.createElement('canvas');
    try {
        const view = page.getViewport({ scale });
        canvas.width = Math.ceil(view.width);
        canvas.height = Math.ceil(view.height);
        const render = page.render({ canvas, viewport: view, recordImages: true, recordOperations: true });
        await render.promise;
        const ctx = canvas.getContext('2d');
        markUnderlines(ctx, items, scale, height);
        const maths = joinFractions(ctx, items, scale, height);
        if (maths.length !== items.length) items.splice(0, items.length, ...maths);
        const images = imageRegions(page.imageCoordinates ?? render.imageCoordinates, width, height);
        const paths = pathRegions(page.recordedBBoxes, operators?.fnArray || [], ops.constructPath, width, height);
        const regions = [...images, ...paths.filter(path => !images.some(image => intersects(image, path)))];
        const visuals = [];
        const labels = new Set();
        for (const box of regions) {
            const w = box.right - box.left, h = box.top - box.bottom;
            if (w < 4 || h < 4) continue;
            const inside = items.filter(it => it.str.trim() && it.x + it.w * .5 > box.left && it.x + it.w * .5 < box.right &&
                it.y + it.size * .35 > box.bottom && it.y + it.size * .35 < box.top);
            // A page-sized scan or a frame around a question may include the key.
            // Never insert such an area into a student's question.
            if (w * h > width * height * .48 || inside.some(it => it.str.trim().length > 12 ||
                /^(?:câu|bài|question|đáp án|answer|lời giải|[a-h][.)])/i.test(it.str.trim()))) continue;
            if (visuals.length >= 80 || (report.imageBytes || 0) >= 24_000_000) {
                report.warning = 'PDF chứa quá nhiều hình. Hãy chia nhỏ file để đọc đủ hình.';
                break;
            }
            const src = crop(canvas, box, scale, height);
            if (!src) continue;
            report.imageBytes = (report.imageBytes || 0) + src.length;
            visuals.push(placeRegion(box, items, src));
            inside.forEach(it => labels.add(it));
        }
        if (visuals.length) {
            items.splice(0, items.length, ...items.filter(it => !labels.has(it)), ...visuals);
            report.imageCount = (report.imageCount || 0) + visuals.length;
        }
    } catch {
        report.warning = 'Không dựng được một số hình PDF. Hãy kiểm tra hình và đáp án gạch chân trong bản xem trước.';
    } finally {
        canvas.width = canvas.height = 0;
    }
}
