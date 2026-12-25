// Model selection. Each entry is "provider:model-id"; the matching API key must be set.
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createGroq } from '@ai-sdk/groq';
import type { LanguageModel } from 'ai';

// USD per 1M tokens (input, output), for the eval cost column. Update if prices change.
const PRICES: Record<string, [number, number]> = {
  'gemini-3.5-flash-lite': [0.3, 2.5],
  'gemini-3.8-flash': [0.75, 3.75], // introductory price until 31 Dec 2026, then [1.5, 7.5]
  'gemini-2.5-flash': [0.3, 2.5],
  'gemini-2.5-flash-lite': [0.1, 0.4],
  'gemini-2.0-flash': [0.1, 0.4],
  'gpt-4.1-mini': [0.4, 1.6],
  'gpt-4o-mini': [0.15, 0.6],
  'llama-3.3-70b-versatile': [0.59, 0.79],
  'openai/gpt-oss-120b': [0.15, 0.75],
};

export interface ModelChoice { id: string; model: LanguageModel; price: [number, number] }

export function pickModel(spec: string): ModelChoice {
  const i = spec.indexOf(':');
  const provider = spec.slice(0, i);
  const id = spec.slice(i + 1);
  let model: LanguageModel;
  switch (provider) {
    case 'google': model = createGoogleGenerativeAI({ apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? process.env.GEMINI_API_KEY })(id); break;
    case 'openai': model = createOpenAI({ apiKey: process.env.OPENAI_API_KEY })(id); break;
    case 'groq': model = createGroq({ apiKey: process.env.GROQ_API_KEY })(id); break;
    case 'openrouter':
      model = createOpenAI({ apiKey: process.env.OPENROUTER_API_KEY, baseURL: 'https://openrouter.ai/api/v1' }).chat(id); break;
    default: throw new Error(`Unknown provider in GENIE_MODEL: ${spec}`);
  }
  return { id: spec, model, price: PRICES[id] ?? PRICES[id.split('/').pop()!] ?? [0.5, 1.5] };
}

// GENIE_MODEL may list fallbacks: "google:gemini-3.5-flash-lite,groq:openai/gpt-oss-120b".
export const modelSpecs = (list = process.env.GENIE_MODEL ?? 'google:gemini-3.5-flash-lite') => list.split(',').map((s) => s.trim()).filter(Boolean);

export function costUSD(price: [number, number], inTok = 0, outTok = 0) {
  return (inTok * price[0] + outTok * price[1]) / 1e6;
}
