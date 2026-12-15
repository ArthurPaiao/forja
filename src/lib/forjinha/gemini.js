'use strict';
/*
 * Chamada ao Gemini (o "G" do RAG), pela API REST generateContent.
 * Documentação: https://ai.google.dev/gemini-api/docs/generate-content/text-generation
 * A chave vai no cabeçalho x-goog-api-key e nunca sai do servidor.
 */

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/';

class GeminiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/**
 * @param {{apiKey: string, model: string, system: string, history: {role: string, text: string}[],
 *          userTurn: string, fetchImpl?: Function, timeoutMs?: number,
 *          schema?: object, maxOutputTokens?: number}} p
 *   schema: se vier, pede a resposta em JSON nesse formato (responseSchema)
 * @returns {Promise<string>} texto da resposta
 */
async function generate(p) {
  const fetchImpl = p.fetchImpl || fetch;
  const contents = (p.history || []).map((m) => ({
    role: m.role === 'model' ? 'model' : 'user',
    parts: [{ text: m.text }]
  }));
  contents.push({ role: 'user', parts: [{ text: p.userTurn }] });

  /* Os modelos 3.6+ ignoram temperature/top_p e vão recusá-los no futuro, então não mandamos. */
  const generationConfig = { maxOutputTokens: p.maxOutputTokens || 1024 };
  if (p.schema) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = p.schema;
  }
  const body = {
    system_instruction: { parts: [{ text: p.system }] },
    contents,
    generationConfig
  };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), p.timeoutMs || 20000);
  let res;
  try {
    res = await fetchImpl(ENDPOINT + encodeURIComponent(p.model) + ':generateContent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': p.apiKey },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
  } catch (e) {
    throw new GeminiError('falha de rede: ' + (e && e.name), 0);
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) throw new GeminiError('Gemini respondeu ' + res.status, res.status);
  const json = await res.json();
  const parts = (json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts) || [];
  const text = parts.filter((x) => typeof x.text === 'string' && !x.thought).map((x) => x.text).join('').trim();
  if (!text) throw new GeminiError('resposta vazia', 502);
  return text;
}

module.exports = { generate, GeminiError };
