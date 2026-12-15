'use strict';
/*
 * POST /api/ficha  (função serverless da Vercel)
 *
 * O Forjinha monta a ficha de treino de quem é novo no Forja, a partir do questionário
 * do primeiro login (ou de quando a pessoa muda o foco, os dias, o local ou os cuidados).
 *
 * Corpo: { respostas: { rotina, experiencia, foco[] (ou um foco só), enfase[], dias, tempo, local, cuidados[] }, gen? }
 * Cabeçalho: Authorization: Bearer <token da sessão do Supabase>
 * Resposta: { plan, auto, week, chips, resumo, dicas, fonte: "gemini" | "misto" | "regras", aviso? }
 *
 * Usa as mesmas variáveis de ambiente do /api/forjinha (GEMINI_API_KEY e GEMINI_MODEL).
 * Sem a chave, a ficha sai só pelas regras.
 */
const { verifyUser } = require('../lib/forjinha/auth');
const { makeRateLimiter } = require('../lib/forjinha/forjinha');
const { validate, gerarFicha } = require('../lib/forjinha/ficha');

const allow = makeRateLimiter({ max: 6, windowMs: 60 * 60 * 1000 });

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
    if (raw.length > 5000) throw new Error('grande demais');
  }
  return raw ? JSON.parse(raw) : null;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { error: 'Use POST.' });
  }

  const user = await verifyUser(req.headers.authorization);
  if (!user) return send(res, 401, { error: 'Entre na sua conta do Forja para montar sua ficha.' });
  if (!allow(user.id)) return send(res, 429, { error: 'Você já montou várias fichas nesta hora. Espere um pouco e tente de novo.' });

  let body;
  try {
    body = await readBody(req);
  } catch (e) {
    return send(res, 400, { error: 'Pedido inválido.' });
  }
  const v = validate(body);
  if (!v.ok) return send(res, 400, { error: v.error });

  const out = await gerarFicha(v.value, {
    apiKey: process.env.GEMINI_API_KEY,
    model: process.env.GEMINI_MODEL
  });
  return send(res, 200, out);
};
