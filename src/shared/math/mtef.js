// MathType's MTEF 5 record format: https://rtf2latex2e.sourceforge.net/MTEF5.html
// Only read the Equation Native stream. No embedded programs or external links run.
function check(ok) {
    if (!ok) throw new Error('Không đọc được cấu trúc công thức MathType.');
}

const symbols = {
    '∯':'\\oiint ', '∰':'\\oiiint ', '∝':'\\propto ', '≡':'\\equiv ', '∓':'\\mp ',
    'ℝ':'\\mathbb{R}', 'ℂ':'\\mathbb{C}', 'ℤ':'\\mathbb{Z}', 'ℕ':'\\mathbb{N}', 'ℚ':'\\mathbb{Q}',
    'δ':'\\delta ', 'ξ':'\\xi ', 'ζ':'\\zeta ', 'Φ':'\\Phi ', 'ψ':'\\psi ', 'ν':'\\nu ',
    'κ':'\\kappa ', 'Γ':'\\Gamma ', 'Λ':'\\Lambda ', 'Σ':'\\Sigma ', 'χ':'\\chi ', 'ϑ':'\\vartheta ',
    '⇌':'\\rightleftharpoons ', '⇄':'\\rightleftarrows ', '⇔':'\\Leftrightarrow ', '⇒':'\\Rightarrow ', '↔':'\\leftrightarrow ',
    '←':'\\leftarrow ', '↑':'\\uparrow ', '↓':'\\downarrow ', '∇':'\\nabla ', '⊥':'\\perp ', '≈':'\\approx ',
    '∅':'\\emptyset ', '∉':'\\notin ', '∀':'\\forall ', '∃':'\\exists ', '⊂':'\\subset ', '⊆':'\\subseteq ',
    '∪':'\\cup ', '∩':'\\cap ', '∮':'\\oint ', '∬':'\\iint ', '∭':'\\iiint ', '∠':'\\angle ', '∼':'\\sim ',
    'φ':'\\varphi ', 'μ':'\\mu ', 'ρ':'\\rho ', 'ε':'\\varepsilon ', 'σ':'\\sigma ', 'τ':'\\tau ', 'η':'\\eta ', 'Ω':'\\Omega ',
    '−': '-', '×': '\\times ', '÷': '\\div ', '±': '\\pm ', '≠': '\\ne ', '≤': '\\le ', '≥': '\\ge ',
    '∞': '\\infty ', '→': '\\to ', '∈': '\\in ', '⋅': '\\cdot ', '∂': '\\partial ', '°': '^{\\circ}',
    'α': '\\alpha ', 'β': '\\beta ', 'γ': '\\gamma ', 'θ': '\\theta ', 'π': '\\pi ', 'λ': '\\lambda ',
    'Δ': '\\Delta ', 'ω': '\\omega ', '∑': '\\sum ', '∫': '\\int ', '∏': '\\prod ',
    '{': '\\{', '}': '\\}', '#': '\\#', '%': '\\%', '&': '\\&', '_': '\\_', '\\': '\\backslash ',
    '^': '\\wedge ', '~': '\\sim ', '\u200b': '', '\u2061': '', '\u2062': '', '\u00a0': '\\,',
};

function character(code, marks) {
    check(code >= 32 && code !== 36 && !(code >= 0xd800 && code <= 0xf8ff));
    const ch = String.fromCharCode(code);
    let value = symbols[ch] ?? ch;
    for (const { value: id } of marks) {
        const accent = { 2:'dot', 3:'ddot', 4:'dddot', 8:'tilde', 9:'hat', 10:'not', 11:'vec', 12:'overleftarrow', 13:'overleftrightarrow', 17:'bar' }[id];
        if (id === 5 || id === 6) value += id === 5 ? "'" : "''";
        else {
            check(accent);
            value = '\\' + accent + '{' + value + '}';
        }
    }
    return value;
}

function template(id, variant, children) {
    // Template glyphs (a bracket, a sigma, etc.) are separate from the slots.
    const slots = children.filter(c => c.type !== 2).map(c => c.value);
    const [a, b, c] = slots;
    check(a != null);
    const scripts = (lo, hi) => (lo ? '_{' + lo + '}' : '') + (hi ? '^{' + hi + '}' : '');
    if (id <= 7) {
        const [left, right] = [['\\langle ', '\\rangle '], ['(', ')'], ['\\{', '\\}'], ['[', ']'],
            ['|', '|'], ['\\Vert ', '\\Vert '], ['\\lfloor ', '\\rfloor '], ['\\lceil ', '\\rceil ']][id];
        if(id===2 && (variant&3)===1 && a.startsWith('\\begin{gathered}')) {
            return a.replace('\\begin{gathered}','\\begin{cases}').replace('\\end{gathered}','\\end{cases}');
        }
        return '\\left' + (variant & 1 ? left : '.') + a + '\\right' + (variant & 2 ? right : '.');
    }
    if (id === 10) {
        check(!variant || b);
        return '\\sqrt' + (variant ? '[' + b + ']' : '') + '{' + a + '}';
    }
    if (id === 11) {
        check(a && b);
        return '\\frac{' + a + '}{' + b + '}';
    }
    if ((id===12 || id===13) && (variant&1)) {
        const bar=id===12?'\\underline':'\\overline';
        return bar+'{'+bar+'{'+a+'}}';
    }
    if (id===14) {
        check(!(variant&3) && (variant&48));
        const arrow=(variant&48)===48?'\\longleftrightarrow':variant&16?'\\longleftarrow':'\\longrightarrow';
        const upper=variant&4?a:'', lower=variant&8?(variant&4?b:a):'';
        check((variant&12)!==12 || b!=null);
        const base=upper?'\\overset{'+upper+'}{'+arrow+'}':arrow;
        return lower?'\\underset{'+lower+'}{'+base+'}':base;
    }
    if (id === 25) {
        const label=b||'';
        return (variant&1?'\\overset{':'\\underset{')+label+'}{'+(variant&1?'\\overset{⎴}':'\\underset{⎵}')+'{'+a+'}}';
    }
    if (id === 24) return (variant&1?'\\overbrace{':'\\underbrace{')+a+'}'+(b?(variant&1?'^{':'_{')+b+'}':'');
    if (id === 30) {
        check(variant&3);
        return (variant&1?'\\langle '+a:'')+'\\vert '+(variant&2?b??a:'')+(variant&2?'\\rangle ':'');
    }
    if (id===34) return '\\overset{\\frown}{'+a+'}';
    if (id===36 && !(variant&1)) {
        const slash={2:'cancel',4:'bcancel',6:'xcancel'}[variant&6];
        check(slash);
        return '\\'+slash+'{'+a+'}';
    }
    if (id >= 15 && id <= 20) {
        const integral = ['\\int', '\\int', '\\iint', '\\iiint'][variant & 3];
        check(id !== 15 || !(variant & 12) || ((variant & 12) === 4 && (variant & 3) >= 1));
        const op = [variant & 4 ? ['','\\oint','\\oiint','\\oiiint'][variant & 3] : integral, '\\sum', '\\prod', '\\coprod', '\\bigcup', '\\bigcap'][id - 15];
        return op + scripts(c, b) + ' ' + a;
    }
    if (id === 23) return (a === 'lim' ? '\\lim ' : a) + scripts(b, c);
    if (id >= 27 && id <= 29) {
        check((variant===0 || variant===1) && (a || b));
        return (variant?'{}':'') + (id === 28 ? scripts('', b || a) : scripts(a, b));
    }
    const accents = { 12:'underline', 13:'overline', 31:'overrightarrow', 32:'widetilde', 33:'widehat', 37:'boxed' };
    if (id === 31) {
        const dir = ['','left','right','leftright'][variant & 3];
        check(dir);
        accents[31] = (variant & 4 ? 'under' : 'over') + dir + 'arrow';
    }
    check(accents[id]);
    return '\\' + accents[id] + '{' + a + '}';
}

// Equation Editor 3.x uses a packed tag and a different template directory.
// Ambiguous symbol fonts and unsupported records must use the Word preview.
function legacy(bytes) {
    let pos=5, records=0;
    const byte=()=>{check(pos<bytes.length);return bytes[pos++];};
    function list(depth) {
        check(depth<48);
        const out=[];
        while(true){
            check(++records<12000);
            const tag=byte(), type=tag&15, flags=tag>>4;
            if(!tag)return out;
            if(type>=10 && type<=14)continue;
            if(type===9){const size=byte();pos+=size===101?2:size===100?3:1;continue;}
            if(type===8){pos+=2;while(byte()!==0){/* font name */}continue;}
            if(flags&8){const dx=byte(),dy=byte();if(!dx&&!dy)pos+=4;}
            let value;
            if(type===2){
                const face=byte()-128, code=byte()+byte()*256;
                check(!(flags&2) && [1,2,3,7,8].includes(face));
                value=character(code,[]);
            }else if(type===1){
                check(!(flags&2));
                if(flags&4)pos+=2;
                value=flags&1?'':list(depth+1).map(x=>x.value).join('');
            }else if(type===3){
                const selector=byte(),variation=byte(); byte();
                const parts=list(depth+1);
                if(selector>=21&&selector<=23){
                    check(variation<=(selector===21?4:3));
                    const loop=variation>=(selector===21?3:2);
                    value=template(15,(selector-20)|(loop?4:0),parts);
                }else if(selector===27||selector===28)value=template(24,selector===27?1:0,parts);
                else if(selector>=29&&selector<=38)value=template(16+Math.floor((selector-29)/2),0,parts);
                else if(selector===39)value=template(23,0,parts);
                else{
                const mapped={13:10,14:11,15:[28,27,29][variation],16:12,17:13};
                const id=selector<8?selector:mapped[selector];
                check(id!==undefined && variation<=2);
                value=template(id,selector<8?[3,1,2][variation]:selector===15?0:variation,parts);
                }
            }else if(type===4 || type===5){
                check(!(flags&2));
                pos+=2;
                let rows,cols=1;
                if(type===5){
                    byte();rows=byte();cols=byte();
                    check(rows && cols && rows*cols<=512);
                    pos+=Math.ceil((rows+1)/4)+Math.ceil((cols+1)/4);
                }
                const values=list(depth+1).map(p=>p.value);
                if(type===5)check(values.length===rows*cols);
                const env=type===4?'gathered':'matrix';
                value='\\begin{'+env+'}'+values.map((x,i)=>(i?(i%cols?'&':'\\\\'):'')+x).join('')+'\\end{'+env+'}';
            }else check(false);
            check(value.length<20000);
            out.push({type,value});
        }
    }
    const result=list(0).map(v=>v.value).join('').trim();
    check(result && result.length<=20000);
    return result;
}

export function decodeMtef(bytes) {
    if(bytes[0]===3)return legacy(bytes);
    let pos = 0, records = 0;
    const byte = () => { check(pos < bytes.length); return bytes[pos++]; };
    const word = () => byte() + 256 * byte();
    const integer = () => { const n = byte(); return n === 255 ? word() : n; };
    const skip = n => { pos += n; check(pos <= bytes.length); };
    const string = () => { while (byte() !== 0) { /* terminated string */ } };
    function dimensions() {
        let count = byte();
        while (count > 0) {
            const pair = byte();
            if ((pair >> 4) === 15) count--;
            if ((pair & 15) === 15) count--;
        }
    }
    function metadata(type) {
        switch (type) {
            case 7: skip(3 * byte()); break;
            case 8: integer(); skip(1); break;
            case 9: { const n = byte(); skip(n === 100 ? 3 : n === 101 ? 2 : 1); break; }
            case 10: case 11: case 12: case 13: case 14: break;
            case 15: integer(); break;
            case 16: {
                const flags = byte();
                skip(flags & 1 ? 8 : 6);
                if (flags & 4) string();
                break;
            }
            case 17: integer(); string(); break;
            case 18:
                skip(1);
                dimensions();
                dimensions();
                for (let i = byte(); i > 0; i--) if (integer()) skip(1);
                break;
            case 19: string(); break;
            default: check(type >= 100); skip(integer());
        }
    }

    function sequence(depth) {
        check(depth < 48);
        const result = [];
        for (let type = byte(); type; type = byte()) {
            check(++records <= 12000);
            if (type > 6) { metadata(type); continue; }
            const flags = byte();
            if (flags & 8) {
                const x = byte(), y = byte();
                if (x === 128 && y === 128) skip(4);
            }
            const next = () => sequence(depth + 1);
            let value;
            if (type === 1) {
                if (flags & 4) skip(2);
                value = flags & 1 ? '' : next().map(c => c.value).join('');
            } else if (type === 2) {
                integer(); // typeface
                const code = flags & 32 ? null : word();
                if (flags & 4) skip(1);
                if (flags & 16) skip(2);
                value = character(code, flags & 1 ? next() : []);
            } else if (type === 3) {
                const id = byte(), v = byte();
                const variant = v & 128 ? (v & 127) + byte() * 256 : v;
                skip(1);
                value = template(id, variant, next());
            } else if (type === 4) {
                skip(2);
                value = '\\begin{gathered}' + next().map(c => c.value).join(' \\\\ ') + '\\end{gathered}';
            } else if (type === 5) {
                skip(3);
                const rows = byte(), cols = byte();
                check(rows && cols && rows * cols <= 1024);
                skip(Math.ceil((rows + 1) / 4) + Math.ceil((cols + 1) / 4));
                const cells = next().map(c => c.value);
                check(cells.length === rows * cols);
                const lines = Array.from({ length: rows }, (_, i) => cells.slice(i * cols, (i + 1) * cols).join(' & '));
                const rowGroup=lines.join(' \\\\ ');
                value = '\\begin{matrix}'+rowGroup+'\\end{matrix}';
            } else value = byte(); // embellishment
            result.push({type, value});
        }
        return result;
    }

    check(byte() === 5);
    skip(4);
    string();
    skip(1);
    const result = sequence(0).map(c => c.value).join('').trim();
    check(result && result.length <= 20000);
    return result;
}

export async function readMathType(file) {
    const bytes = await file.async('uint8array');
    check(bytes.length >= 512 && bytes.length <= 2_000_000 &&
        [208,207,17,224,161,177,26,225].every((b, i) => bytes[i] === b));
    const { default: CFB } = await import('cfb');
    const ole = CFB.read(bytes, {type:'array'});
    const native = new Uint8Array(CFB.find(ole, 'Equation Native')?.content);
    check(native?.length >= 28);
    const header = new DataView(native.buffer, native.byteOffset, native.byteLength);
    const offset = header.getUint16(0, true);
    const size = header.getUint32(8, true);
    check(offset === 28 && size > 0 && offset + size <= native.length);
    return decodeMtef(native.subarray(offset, offset + size));
}
