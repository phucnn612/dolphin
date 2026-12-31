import { useEffect, useMemo } from 'react';
import { examImages } from '@/shared/utils/examImages';

/** While `active`, reads the pictures from question `first` on, before the student gets there. */
export default function useImagesAhead(active, exam, first) {
  const ids = useMemo(() => {
    if (!active || navigator.connection?.saveData) return '';
    const text = JSON.stringify([exam.questions.slice(first), exam.mathDictionary, exam.originalPaper?.pages]);
    return [...new Set(Array.from(text.matchAll(/https:\/\/dolphin\.invalid\/media\/([A-Za-z0-9]{20})/g), m => m[1]))].join();
  }, [active, exam, first]);
  useEffect(() => (ids ? examImages.ahead(ids.split(',')) : undefined), [ids]);
}
