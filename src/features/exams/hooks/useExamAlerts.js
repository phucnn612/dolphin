import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { db } from '@/shared/config/firestore';

/**
 * A shared live listener for an exam's monitoring alerts (one small document per attempt,
 * readable only by the responsible teacher). Every panel on the page reads from it.
 * Unsubscribes when the teacher leaves the exam or monitoring is off.
 */
export default function useExamAlerts(examId, enabled) {
  const [state, setState] = useState({ alerts: [], error: false, ready: false, examId: null });
  useEffect(() => {
    if (!enabled || !examId) return undefined;
    const source = collection(db, 'exams', examId, 'alerts');
    const live = query(source, orderBy('receivedAt', 'desc'), limit(200));
    let recent = [], ongoing = [], stopOverflow, cancelled = false;
    const read = snapshot => snapshot.docs.map(item => ({ ...item.data(), id: item.id }));
    const publish = () => {
      if (cancelled) return;
      // Both snapshots may include the same attempt and arrive in either order.
      const all = new Map(recent.map(a => [a.id, a]));
      for (const row of ongoing) {
        const current = all.get(row.id);
        if (!current || row.updatedAt?.toMillis() > current.updatedAt?.toMillis()) all.set(row.id, row);
      }
      setState({ alerts: [...all.values()], error: false, ready: true, examId });
    };
    const failed = () => {
      if (cancelled) return;
      cancelled = true;
      setState({ alerts: [], error: true, ready: false, examId });
    };
    const stop = onSnapshot(live, { includeMetadataChanges: true }, snapshot => {
      if (snapshot.metadata.fromCache || cancelled) return;
      recent = read(snapshot);
      // A large class must not crowd quiet students out of the bounded history.
      if (recent.length === 200 && !stopOverflow) {
        stopOverflow = onSnapshot(query(source, where('status', 'in', ['active', 'paused'])),
          { includeMetadataChanges: true }, extra => {
            if (extra.metadata.fromCache) return;
            ongoing = read(extra);
            publish();
          }, failed);
      }
      publish();
    }, failed);
    return () => { cancelled = true; stop(); stopOverflow?.(); };
  }, [examId, enabled]);
  // Never show another exam's alerts while the new subscription starts.
  return enabled && state.examId === examId ? state : { alerts: [], error: false, ready: false };
}
