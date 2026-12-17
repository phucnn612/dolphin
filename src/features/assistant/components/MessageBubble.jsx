import RichTextRenderer from '@/shared/components/RichTextRenderer';

const formatText = (text) => {
  if (!text) return text;
  let res = text.replace(/\\\((.*?)\\\)/gs, '$$$1$$');
  res = res.replace(/\\\[(.*?)\\\]/gs, '$$$$$1$$$$');
  res = res.replace(/\*\*(.*?)\*\*/g, '$1');
  return res;
};

export default function MessageBubble({ message }) {
  const isUser = message.sender === 'user';

  return (
    <div>
      <strong>{isUser ? 'Bạn' : 'Dolphin AI'}</strong> <small>{message.time}</small>
      {isUser
        ? <p className="whitespace-pre-wrap">{message.text}</p>
        : <RichTextRenderer content={formatText(message.text)} mathDict={{}} />}
    </div>
  );
}
