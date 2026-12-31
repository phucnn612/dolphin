import { requestAi } from '@/shared/utils/aiApi';
import { examActive } from '@/shared/utils/examActivity';

export async function askGemini(messages) {
  if (examActive()) throw new Error('Trợ lý AI tạm tắt khi bạn đang thi.');
  const turns = messages.slice(-21).map(({ sender, text }) => ({ sender, text }));
  const response = await requestAi('askAssistant', { messages: turns });
  return response.text;
}
