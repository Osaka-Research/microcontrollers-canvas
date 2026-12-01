// Universal LLM provider helper for Blockcraft Pinout wiring planner.
// Supports OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, xAI, DeepSeek,
// Mistral, Together, Fireworks, and custom OpenAI-compatible HTTPS endpoints.

export const LLM_PROVIDERS = {
  openai: {
    id: 'openai',
    label: 'OpenAI',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1-mini'
  },
  anthropic: {
    id: 'anthropic',
    label: 'Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514'
  },
  gemini: {
    id: 'gemini',
    label: 'Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash'
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4.1-mini'
  },
  groq: {
    id: 'groq',
    label: 'Groq',
    protocol: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile'
  },
  xai: {
    id: 'xai',
    label: 'xAI',
    protocol: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-3-mini'
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat'
  },
  mistral: {
    id: 'mistral',
    label: 'Mistral',
    protocol: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest'
  },
  together: {
    id: 'together',
    label: 'Together',
    protocol: 'openai',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo'
  },
  fireworks: {
    id: 'fireworks',
    label: 'Fireworks',
    protocol: 'openai',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    defaultModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct'
  },
  custom: {
    id: 'custom',
    label: 'Custom LLM',
    protocol: 'openai',
    baseUrl: '',
    defaultModel: 'gpt-4o-mini'
  }
};

function isSafeHttpsUrl(raw) {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (parsed.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(parsed.hostname)) return false;
    if (parsed.username || parsed.password) return false;
    return true;
  } catch {
    return false;
  }
}

export function normalizeLlmConfig(input) {
  if (!input || typeof input !== 'object') return null;
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  if (!apiKey || apiKey.length < 8 || apiKey.length > 512 || /\s/.test(apiKey)) return null;
  let providerId = typeof input.provider === 'string' ? input.provider.trim().toLowerCase() : '';
  if (!LLM_PROVIDERS[providerId]) {
    if (apiKey.startsWith('sk-ant-')) providerId = 'anthropic';
    else if (apiKey.startsWith('sk-or-v1-') || apiKey.startsWith('sk-or-')) providerId = 'openrouter';
    else if (apiKey.startsWith('AIza')) providerId = 'gemini';
    else if (apiKey.startsWith('gsk_')) providerId = 'groq';
    else if (apiKey.startsWith('xai-')) providerId = 'xai';
    else if (apiKey.startsWith('fw_')) providerId = 'fireworks';
    else if (apiKey.startsWith('sk-')) providerId = 'openai';
    else providerId = 'openai';
  }
  const spec = LLM_PROVIDERS[providerId];
  const rawBase = typeof input.baseUrl === 'string' ? input.baseUrl.trim().replace(/\/+$/, '') : '';
  const baseUrl = rawBase || spec.baseUrl;
  if (!baseUrl || !isSafeHttpsUrl(baseUrl)) {
    throw new Error('Provide a valid HTTPS base URL for this custom LLM provider.');
  }
  const model = (typeof input.model === 'string' && input.model.trim().slice(0, 120)) || spec.defaultModel;
  return {
    provider: spec.id,
    label: spec.label,
    protocol: spec.protocol,
    apiKey,
    baseUrl,
    model
  };
}

export async function runPinoutLlm(prompt, configInput, { fetchImpl = fetch, timeoutMs = 90000 } = {}) {
  const config = normalizeLlmConfig(configInput);
  if (!config) throw new Error('A valid LLM API key is required.');
  const signal = AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined;

  if (config.protocol === 'gemini') {
    const endpoint = `${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 }
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data?.error?.message || `Gemini request failed (${response.status}).`);
    }
    const text = (data?.candidates?.[0]?.content?.parts || [])
      .map(part => (typeof part?.text === 'string' ? part.text : ''))
      .join('')
      .trim();
    if (!text) throw new Error('Gemini returned an empty pinout response.');
    return text;
  }

  if (config.protocol === 'anthropic') {
    const endpoint = `${config.baseUrl}/messages`;
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: 2048,
        temperature: 0.2,
        system: 'Return only a single valid JSON object matching the requested schema, with no markdown fences or extra prose.',
        messages: [{ role: 'user', content: prompt }]
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data?.error?.message || `Anthropic request failed (${response.status}).`);
    }
    const text = (data?.content || [])
      .filter(block => block?.type === 'text' && typeof block.text === 'string')
      .map(block => block.text)
      .join('')
      .trim();
    if (!text) throw new Error('Anthropic returned an empty pinout response.');
    return text;
  }

  // OpenAI-compatible chat completions (OpenAI, OpenRouter, Groq, xAI, DeepSeek, Mistral, Together, Fireworks, Custom)
  const endpoint = config.baseUrl.endsWith('/chat/completions')
    ? config.baseUrl
    : `${config.baseUrl}/chat/completions`;
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${config.apiKey}`
  };
  if (config.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://microcontrollers-canvas.local';
    headers['X-Title'] = 'Blockcraft Pinout Lab';
  }
  const makeRequest = async useJsonFormat => {
    const body = {
      model: config.model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: 'Return only a single valid JSON object matching the requested schema.' },
        { role: 'user', content: prompt }
      ]
    };
    if (useJsonFormat) body.response_format = { type: 'json_object' };
    return fetchImpl(endpoint, {
      method: 'POST',
      signal,
      headers,
      body: JSON.stringify(body)
    });
  };
  let response = await makeRequest(true);
  if (response.status === 400) {
    // Some OpenAI-compatible servers/models reject response_format: json_object; retry cleanly without it.
    response = await makeRequest(false);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error?.message || `${config.label} request failed (${response.status}).`);
  }
  const content = data?.choices?.[0]?.message?.content;
  const text = typeof content === 'string'
    ? content.trim()
    : Array.isArray(content)
      ? content.map(part => (typeof part?.text === 'string' ? part.text : '')).join('').trim()
      : '';
  if (!text) throw new Error(`${config.label} returned an empty pinout response.`);
  return text;
}
