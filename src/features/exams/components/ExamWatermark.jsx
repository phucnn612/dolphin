import { useEffect, useMemo, useState } from 'react';
import { WATERMARK } from '../../../../functions/monitorConfig.js';
import { watermarkLayout } from '../utils/watermarkLayout';

const clock = () => new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
const reducedMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const viewport = () => ({ width: window.innerWidth || 1024, height: window.innerHeight || 768 });

/**
 * Over the exam paper only (it lives inside the shielded content): student code, short attempt
 * code, the question or page on screen and the time. Never the name or e-mail. Pointer events
 * pass through. With reduced motion the marks move only when the question changes.
 */
export default function ExamWatermark({ base, subject }) {
  const [size, setSize] = useState(viewport);
  const [time, setTime] = useState(clock);
  const [period, setPeriod] = useState(0);
  const [reduced, setReduced] = useState(reducedMotion);

  useEffect(() => {
    let frame = 0;
    const resize = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => setSize(viewport())); };
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const motion = () => setReduced(!!media?.matches);
    window.addEventListener('resize', resize);
    media?.addEventListener?.('change', motion);
    const tick = setInterval(() => setTime(clock()), WATERMARK.clockMs);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
      media?.removeEventListener?.('change', motion);
      clearInterval(tick);
    };
  }, []);
  useEffect(() => {
    if (reduced) return undefined;
    const move = setInterval(() => setPeriod(p => p + 1), WATERMARK.moveMs);
    return () => clearInterval(move);
  }, [reduced]);

  const marks = useMemo(() => watermarkLayout(size.width, size.height, base + '|' + subject, period),
    [size.width, size.height, base, subject, period]);
  const text = [base, subject, time].filter(Boolean).join(' · ');
  return (
    <div className="exam-watermark" aria-hidden="true" data-reduced={reduced || undefined}>
      {marks.map((mark, i) => <span key={i} style={{ left: mark.left + '%', top: mark.top + '%' }}>{text}</span>)}
    </div>
  );
}
