import { lazy, Suspense, useState } from 'react';

// Loaded on first open: keeps the Gemini SDK out of the initial bundle.
const ChatPanel = lazy(() => import('./ChatPanel'));

export default function DolphinAssistant({ isOpen, onClose }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const getTimestamp = () => {
    return new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  };

  const handleSend = async (forcedInput = null) => {
    const textToSend = forcedInput || input.trim();
    if (!textToSend || isLoading) return;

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
      console.error("Gemini API Error:", error);
      setMessages(prev => [...prev, { 
        sender: 'ai', 
        text: `Xin lỗi, mình gặp sự cố kỹ thuật. Bạn thử lại sau hoặc liên hệ Zalo 0328635738 nhé!`,
        time: getTimestamp()
      }]);
    } finally {
      setIsLoading(false);
    }
  };

  if (!isOpen) return null;
  return (
    <Suspense fallback={<p role="status">Đang mở trợ lý…</p>}>
      <ChatPanel isOpen={isOpen} onClose={onClose} messages={messages}
        input={input} setInput={setInput} onSend={handleSend} isLoading={isLoading} />
    </Suspense>
  );
}
