// Rasterize only unresolved Office fallback images. OMML, MTEF and PNG
// alternatives have already taken priority. Do not insert SVG into the document.
export async function renderMetafiles(html, report) {
    const tokens = new Set(html.match(/data:image\/x-(?:wmf|emf);base64,[A-Za-z0-9+/=]+/g) || []);
    if (!tokens.size || !globalThis.document?.createElement) return html;
    const replacements = new Map();
    let total = 0;
    for (const src of tokens) {
        if (src.length > 4000000 || (total += src.length) > 24000000) continue;
        const canvas = document.createElement('canvas');
        try {
            const bytes = Uint8Array.from(atob(src.split(',')[1]), c => c.charCodeAt(0));
            if (bytes.length < 24) continue;
            const { renderToContext } = await import('wmf-emf-renderer');
            const ctx = canvas.getContext('2d', {willReadFrequently:true});
            const {width, height} = renderToContext(bytes, ctx, {viewWidth:1250, viewHeight:900});
            if (!width || !height || width * height > 2e6) continue;
            const pixels = ctx.getImageData(0,0,width,height).data;
            let ink = false;
            for (let k=0; k<pixels.length; k+=4) {
                if (pixels[k+3] && pixels[k]+pixels[k+1]+pixels[k+2] < 730) { ink = true; break; }
            }
            if (!ink) continue;
            replacements.set(src, canvas.toDataURL('image/png'));
        } catch { /* preserve the original marker so the teacher gets a warning */ }
        finally { canvas.width = canvas.height = 0; }
    }
    report.metafiles = replacements.size;
    return html.replace(/data:image\/x-(?:wmf|emf);base64,[A-Za-z0-9+/=]+/g, src => replacements.get(src) || src);
}
