import { GoogleGenerativeAI, SchemaType } from '@google/generative-ai';

// Server-side Gemini client for importService. GEMINI_API_KEY lives only in the server
// environment (Vercel → Environment Variables), never in a VITE_ variable.
export function createGeminiModel({ apiKey = process.env.GEMINI_API_KEY, model = process.env.GEMINI_MODEL || 'gemini-2.5-flash' } = {}) {
  if (!apiKey) throw new Error('GEMINI_API_KEY is not set');
  const client = new GoogleGenerativeAI(apiKey).getGenerativeModel({
    model,
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: SchemaType.OBJECT,
        properties: { text: { type: SchemaType.STRING }, warnings: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } } },
        required: ['text'],
      },
    },
  });
  return {
    async generate({ mimeType, data, prompt }) {
      const result = await client.generateContent([{ inlineData: { mimeType, data } }, { text: prompt }]);
      return result.response.text();
    },
  };
}
