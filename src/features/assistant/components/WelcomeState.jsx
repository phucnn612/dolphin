const suggestions = ['Cách tạo đề thi?', 'Làm sao để làm bài?', 'Xem điểm ở đâu?', 'Tính năng Bạn bè là gì?'];

export default function WelcomeState({ onSuggestionClick }) {
  return (
    <div className="grid gap-2">
      {suggestions.map(question => (
        <button key={question} className="text-left" onClick={() => onSuggestionClick(question)}>
          {question}
        </button>
      ))}
    </div>
  );
}
