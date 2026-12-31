import { GoogleGenerativeAI, SchemaType } from '@google/generative-ai';

import { assistantPrompt } from './assistantPrompt.js';

// Server-side Gemini client for importService. GEMINI_API_KEY lives only in the server
// environment (Vercel → Environment Variables), never in a VITE_ variable.
export function createGeminiModel({ apiKey = process.env.GEMINI_API_KEY, model = process.env.GEMINI_MODEL || 'gemini-2.5-flash' } = {}) {
  if (!apiKey) throw new Error('GEMINI_API_KEY is not set');
  const sdk = new GoogleGenerativeAI(apiKey);
  const client = sdk.getGenerativeModel({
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
  const regionClient = sdk.getGenerativeModel({ model, generationConfig:{
    temperature:0, responseMimeType:'application/json', responseSchema:{
      type:SchemaType.OBJECT, required:['regions'], properties:{
        regions:{type:SchemaType.ARRAY, items:{type:SchemaType.OBJECT,
          required:['kind','text','rect','confidence'],properties:{
            kind:{type:SchemaType.STRING},text:{type:SchemaType.STRING},
            rect:{type:SchemaType.ARRAY,items:{type:SchemaType.INTEGER}},confidence:{type:SchemaType.INTEGER},
          }}},
      },
    },
  }});
  return {
    async chat(contents) {
      const assistant = sdk.getGenerativeModel({ model, systemInstruction: assistantPrompt, generationConfig: { maxOutputTokens: 4096 } });
      const result = await assistant.generateContent({ contents });
      return result.response.text();
    },
    async generate({ mimeType, data, prompt, layout }) {
      const result = await (layout ? regionClient : client).generateContent(data ? [{ inlineData: { mimeType, data } }, { text: prompt }] : prompt);
      return result.response.text();
    },
  };
}
