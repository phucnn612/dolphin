import { useContext } from 'react';
import { AssistantContext } from '../AssistantContext';

export default function AssistantButton() {
  const setOpen = useContext(AssistantContext);
  if (!setOpen) return null;
  return (
    <button className="assistant-launcher" onClick={() => setOpen(true)} aria-label="Mở trợ lý Dolphin AI">
      Hỏi AI
    </button>
  );
}
