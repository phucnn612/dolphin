import { useEffect, useRef } from 'react';
import { fieldName, dragBox } from '../parsers/documentLayout';

export default function PageView({ canvas, zoom, boxes, active, onSelect, onBoxes, field, page, focusToken }) {
    const host = useRef(null);
    const surface = useRef(null);
    const selected = useRef(null);
    const drag = useRef(null);
    useEffect(() => {
        host.current.replaceChildren(canvas);
        return () => canvas.remove();
    }, [canvas]);
    useEffect(() => {
        selected.current?.scrollIntoView({block:'center', inline:'nearest'});
    }, [active, canvas, focusToken]);

    const point = e => {
        const r = surface.current.getBoundingClientRect();
        return {x:(e.clientX-r.left)/r.width, y:(e.clientY-r.top)/r.height};
    };
    const down = e => {
        if (e.button !== 0 || drag.current) return;
        const target = e.target.closest('[data-box]');
        const index = target ? Number(target.dataset.box) : boxes.length;
        const mode = target ? (e.target.dataset.corner || 'move') : 'draw';
        const origin = point(e);
        const box = boxes[index] || {...origin, w:0, h:0, field, page};
        drag.current = {id:e.pointerId, index, mode, box, origin, boxes};
        surface.current.setPointerCapture(e.pointerId);
        if (target) onSelect(index);
        e.preventDefault();
    };
    const move = (e, finish = false) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        const p = point(e);
        const update = dragBox(d.box, d.mode, p.x - d.origin.x, p.y - d.origin.y);
        const next = [...d.boxes];
        if (update.w >= .004 && update.h >= .004) {
            next[d.index] = update;
            const modified = Math.abs(p.x - d.origin.x) + Math.abs(p.y - d.origin.y) > .001;
            onBoxes(next, d.index, modified);
        } else if (finish) onBoxes(next, next.length ? Math.min(d.index,next.length-1) : -1);
        if (finish) drag.current = null;
    };
    return <div className="dr-paper" style={{width:zoom + '%'}} ref={surface}
        onPointerDown={down} onPointerMove={e => move(e)} onPointerUp={e => move(e,true)}
        onPointerCancel={() => { drag.current = null; }}>
        <div ref={host} />
        {boxes.map((b,i) => b.page === page && <div key={i} data-box={i}
            ref={i === active ? selected : null}
            className={'dr-box' + (Number.isFinite(b.confidence) ? b.confidence<55?' dr-low':b.confidence<80?' dr-check':' dr-good' : '') + (i === active ? ' dr-selected' : '')}
            style={{left:b.x*100+'%',top:b.y*100+'%',width:b.w*100+'%',height:b.h*100+'%'}}
            title={fieldName(b.field)}>
            <span>{b.field ? String.fromCharCode(64 + b.field) : 'Câu'}</span>
            {i === active && ['nw','ne','sw','se'].map(k => <i key={k} data-corner={k} />)}
        </div>)}
    </div>;
}
