import { useEffect, useRef, useState } from 'react';
import MessageBubble from './MessageBubble';
import WelcomeState from './WelcomeState';

export default function ChatPanel({ isOpen, onClose, messages, input, setInput, onSend, isLoading }) {
  const [minimized, setMinimized] = useState(false);
  const history = useRef(null);
  useEffect(() => {
    const list = history.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages, isOpen, minimized, isLoading]);

  if (!isOpen) return null;
  function send(event) {
    event.preventDefault();
    if (input.trim() && !isLoading) onSend();
  }
  return (
    <aside className="assistant-panel" aria-label="Dolphin AI" onKeyDown={e => {
      if (e.key === 'Escape') onClose();
    }}>
      <header className="action-row">
        <strong className="mr-auto">Dolphin AI</strong>
        <button onClick={() => setMinimized(!minimized)}>{minimized ? 'Mở rộng' : 'Thu nhỏ'}</button>
        <button onClick={() => { setMinimized(false); onClose(); }}>Đóng</button>
      </header>
      {!minimized && <>
        <div className="assistant-history" ref={history} role="log">
          {!messages.length && <WelcomeState onSuggestionClick={onSend} />}
          {messages.map((message, i) => <MessageBubble key={i} message={message} />)}
          {isLoading && <p role="status">Đang trả lời…</p>}
        </div>
        <form className="action-row" onSubmit={send}>
          <textarea rows={2} aria-label="Tin nhắn cho Dolphin AI" placeholder="Nhập câu hỏi…"
            value={input} onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e);
            }} />
          <button className="button-primary" disabled={!input.trim() || isLoading}>Gửi</button>
        </form>
      </>}
    </aside>
  );
}
