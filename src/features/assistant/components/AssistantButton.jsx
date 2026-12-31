import { useContext } from 'react';
import { AssistantContext } from '../AssistantContext';
import { useExamActive } from '@/shared/utils/examActivity';

export default function AssistantButton() {
  const setOpen = useContext(AssistantContext);
  // Off in every tab while a monitored attempt is open in this browser.
  const examOpen = useExamActive();
  if (!setOpen || examOpen) return null;
  return (
    <button className="assistant-launcher" onClick={() => setOpen(true)} aria-label="Mở trợ lý Dolphin AI">
      Hỏi AI
    </button>
  );
}
