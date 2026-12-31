import { lazy, Suspense, useState } from 'react';
import { examActive, useExamActive } from '@/shared/utils/examActivity';

const ChatPanel = lazy(() => import('./ChatPanel'));

export default function DolphinAssistant({ isOpen, onClose }) {
  const examOpen = useExamActive();
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const getTimestamp = () => {
    return new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  };

  const handleSend = async (forcedInput = null) => {
    const textToSend = forcedInput || input.trim();
    if (!textToSend || isLoading) return;

    // A monitored attempt open in another tab: nothing is sent to the AI.
    if (examActive()) {
      setMessages(prev => [...prev, { sender: 'ai', text: 'Trợ lý AI tạm tắt trong khi bạn đang làm bài thi được giám sát.', time: getTimestamp() }]);
      setInput('');
      return;
    }
    const userMessage = { sender: 'user', text: textToSend, time: getTimestamp() };
    const newMessages = [...messages, userMessage];
    
    setMessages(newMessages);
    setInput('');
    setIsLoading(true);

    try {
      const { askGemini } = await import('../services/aiService');
      const response = await askGemini(newMessages);
      setMessages(prev => [...prev, { sender: 'ai', text: response, time: getTimestamp() }]);
    } catch (error) {
      const text = error.code?.startsWith('functions/') ? error.message : 'Chưa kết nối được trợ lý AI. Bạn thử lại sau nhé.';
      setMessages(prev => [...prev, { sender: 'ai', text, time: getTimestamp() }]);
    } finally {
      setIsLoading(false);
    }
  };

  if (!isOpen || examOpen) return null;
  return (
    <Suspense fallback={<p role="status">Đang mở trợ lý…</p>}>
      <ChatPanel isOpen={isOpen} onClose={onClose} messages={messages}
        input={input} setInput={setInput} onSend={handleSend} isLoading={isLoading} />
    </Suspense>
  );
}
