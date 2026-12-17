import {useEffect,useRef,useState} from 'react';
import {paperCorners} from '../parsers/zones';
import {rectify} from '../parsers/scanRepair';
export default function ScanCorners({file,onFile}){
    const canvas=useRef();
    const [bend,setBend]=useState(0);
    const [points,setPoints]=useState([]);
    const [error,setError]=useState('');
    useEffect(()=>{
        let live=true;
        createImageBitmap(file).then(image=>{
            if(live){
                const c=canvas.current,scale=Math.min(1,2400/Math.max(image.width,image.height));
                c.width=image.width*scale;c.height=image.height*scale;
                c.getContext('2d').drawImage(image,0,0,c.width,c.height);
            }
            image.close();
        }).catch(()=>{if(live)setError('Không mở được ảnh.');});
        return ()=>{live=false;};
    },[file]);
    return <details className="studio">
        <summary>Chỉnh phối cảnh ảnh chụp</summary>
        <p>Chọn bốn góc giấy từ trên trái theo chiều kim đồng hồ. Bản đã căn dùng để đọc và cắt đề.</p>
        <div className="relative max-w-lg">
            <canvas ref={canvas} className="w-full cursor-crosshair" onClick={e=>{
                const rect=e.currentTarget.getBoundingClientRect();
                if(points.length<4)setPoints([...points,[(e.clientX-rect.left)/rect.width,(e.clientY-rect.top)/rect.height]]);
            }}/>
            {points.map(([x,y],i)=><b key={i} className="absolute bg-white text-blue-700 border pointer-events-none" style={{top:y*100+'%',left:x*100+'%',transform:'translate(-50%,-50%)'}}>{i+1}</b>)}
        </div>
        <label>Độ cong giữa trang (%) <input type="number" min="-12" max="12" value={bend} onChange={e=>setBend(e.target.value)}/></label>
        <p>Nhập số dương nếu dòng chữ võng xuống, số âm nếu võng lên. Để 0 với giấy phẳng.</p>
        <button type="button" onClick={()=>{try{setPoints(paperCorners(canvas.current));setError('');}catch(e){setError(e.message);}}}>Tự tìm góc giấy</button>
        <button type="button" onClick={()=>setPoints([])}>Chọn lại</button>
        <button type="button" disabled={points.length!==4} onClick={async()=>{
            try{const c=canvas.current;onFile(await rectify(c,points.map(([x,y])=>[x*c.width,y*c.height]),Number(bend)/100));setPoints([]);}
            catch(e){setError(e.message);}
        }}>Dùng ảnh đã căn</button>
        {error}
    </details>;
}
