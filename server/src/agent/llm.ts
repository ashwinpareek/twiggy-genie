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
  'openai/gpt-oss-120b': [0.33, 0.71],
  'openai/gpt-oss-20b': [0.17, 0.36],
  'qwen/qwen3.8-27b': [0.8, 4.0],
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

// GENIE_MODEL may list several models, tried in order: "groq:openai/gpt-oss-120b,groq:qwen/qwen3.8-27b".
export const modelSpecs = (list = process.env.GENIE_MODEL ?? 'google:gemini-3.5-flash-lite') => list.split(',').map((s) => s.trim()).filter(Boolean);

export interface Meter { cost: number; models: Set<string> }

// When a provider says "slow down", remember until when, across all users.
const coolingUntil = new Map<string, number>();
const MAX_WAIT_MS = Number(process.env.MODEL_MAX_WAIT_SEC ?? 20) * 1000;
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((ok, no) => {
  const t = setTimeout(ok, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); no(signal.reason); }, { once: true });
});

function retryAfterMs(e: any): number {
  const h = Number(e?.responseHeaders?.['retry-after']);
  return Number.isFinite(h) && h > 0 ? h * 1000 : e?.statusCode === 429 ? 15_000 : 60_000;
}

// One model made of several. The switch happens per request, not per turn: tools
// that already ran stay done, and the next model continues from their results.
export function fallbackModel(specs: string[], meter: Meter): LanguageModel {
  const choices = specs.map(pickModel);

  async function open(c: ModelChoice, options: any) {
    const effort = /gpt-oss/.test(c.id) ? { groq: { reasoningEffort: 'low' } } : /qwen/.test(c.id) ? { groq: { reasoningFormat: 'parsed' } } : {};
    const res = await (c.model as any).doStream({ ...options, providerOptions: { ...options.providerOptions, ...effort } });
    // Hold the stream until real output starts. Groq reports a malformed tool call
    // as an error inside the stream, and nothing has reached the user by then.
    const reader = res.stream.getReader();
    const held: any[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value.type === 'error') throw value.error;
      held.push(value);
      if (['text-delta', 'tool-call', 'finish'].includes(value.type)) break;
    }
    const note = (v: any) => {
      if (v.type === 'finish') { meter.cost += costUSD(c.price, v.usage?.inputTokens?.total, v.usage?.outputTokens?.total); meter.models.add(c.id); }
      return v;
    };
    const stream = new ReadableStream({
      async pull(ctl) {
        if (held.length) return ctl.enqueue(note(held.shift()));
        const { value, done } = await reader.read();
        if (done) ctl.close(); else ctl.enqueue(note(value));
      },
      cancel: (r) => reader.cancel(r),
    });
    return { ...res, stream };
  }

  return {
    specificationVersion: 'v4', provider: 'twiggy', modelId: specs.join(','), supportedUrls: {},
    doGenerate: async () => { throw new Error('Genie only streams'); },
    async doStream(options: any) {
      const deadline = Date.now() + MAX_WAIT_MS;
      let last: any;
      for (;;) {
        for (const c of choices) {
          if ((coolingUntil.get(c.id) ?? 0) > Date.now()) continue;
          try { return await open(c, options); }
          catch (e: any) {
            if (options.abortSignal?.aborted) throw e;
            last = e;
            if (e?.statusCode) coolingUntil.set(c.id, Date.now() + retryAfterMs(e)); // refused, not a one-off bad output
            console.warn(`genie: ${c.id} ${e?.statusCode ?? ''} ${String(e?.message).slice(0, 160)}`);
          }
        }
        const next = Math.min(...choices.map((c) => coolingUntil.get(c.id) ?? 0)) - Date.now();
        if (Date.now() + Math.max(next, 0) > deadline) throw last ?? Object.assign(new Error('All models are rate limited'), { statusCode: 429 });
        await sleep(Math.max(next, 300) + 100, options.abortSignal);
      }
    },
  } as unknown as LanguageModel;
}

export function costUSD(price: [number, number], inTok = 0, outTok = 0) {
  return (inTok * price[0] + outTok * price[1]) / 1e6;
}
