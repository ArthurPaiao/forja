'use strict';
/*
 * POST /api/forjinha  (função serverless da Vercel)
 *
 * Corpo: { question, perfil?, exercicio?, history? }
 * Cabeçalho: Authorization: Bearer <token da sessão do Supabase>
 * Resposta: { answer, fonte: "gemini" | "ficha", exercicios: [{ id, nome, video }], aviso? }
 *
 * Variáveis de ambiente (Vercel > Settings > Environment Variables):
 *   GEMINI_API_KEY  chave do Google AI Studio (obrigatória para usar o Gemini)
 *   GEMINI_MODEL    opcional, padrão gemini-3.5-flash-lite
 */
const { verifyUser } = require('../lib/forjinha/auth');
const { validate, answer, makeRateLimiter } = require('../lib/forjinha/forjinha');

const allow = makeRateLimiter();

function send(res, status, json) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(json));
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 20000) throw new Error('grande demais');
  }
  return raw ? JSON.parse(raw) : null;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { error: 'Use POST.' });
  }

  const user = await verifyUser(req.headers.authorization);
  if (!user) return send(res, 401, { error: 'Entre na sua conta do Forja para conversar com o Forjinha.' });
  if (!allow(user.id)) return send(res, 429, { error: 'Muitas perguntas seguidas. Espere uns minutos e tente de novo.' });

  let body;
  try {
    body = await readBody(req);
  } catch (e) {
    return send(res, 400, { error: 'Pedido inválido.' });
  }
  const v = validate(body);
  if (!v.ok) return send(res, 400, { error: v.error });

  const out = await answer(v.value, {
    apiKey: process.env.GEMINI_API_KEY,
    model: process.env.GEMINI_MODEL
  });
  return send(res, 200, out);
};
