'use strict';
/*
 * Orquestração do Forjinha: valida o pedido, recupera as fichas, monta o prompt,
 * chama o Gemini e, se ele falhar, responde com a ficha do exercício.
 * As dependências (fetch, chave, relógio) entram por parâmetro para dar para testar sem rede.
 */
const { search, matchExercise, videoFor } = require('./retrieval');
const { SYSTEM, buildUserTurn, fallbackAnswer } = require('./prompt');
const { generate } = require('./gemini');

const LIMITS = { question: 500, perfil: 6000, history: 6, historyText: 1200, exercicio: 120 };
const RATE = { max: 12, windowMs: 5 * 60 * 1000 };
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const VIDEO_SCORE = 5;

/* remove caracteres de controle (menos quebra de linha e tab) e corta no limite */
function clean(s, max) {
  return String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
}

/**
 * @param {unknown} body corpo JSON do pedido
 * @returns {{ok: true, value: object}|{ok: false, error: string}}
 */
function validate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Pedido inválido.' };
  if (typeof body.question !== 'string' || !body.question.trim()) return { ok: false, error: 'Escreva uma pergunta.' };
  if (body.question.length > LIMITS.question) return { ok: false, error: 'Pergunta longa demais. Resuma em até ' + LIMITS.question + ' caracteres.' };
  const history = Array.isArray(body.history) ? body.history.slice(-LIMITS.history) : [];
  return {
    ok: true,
    value: {
      question: clean(body.question, LIMITS.question),
      perfil: typeof body.perfil === 'string' ? clean(body.perfil, LIMITS.perfil) : '',
      exercicio: typeof body.exercicio === 'string' ? clean(body.exercicio, LIMITS.exercicio) : '',
      history: history
        .filter((m) => m && typeof m.text === 'string' && (m.role === 'user' || m.role === 'model'))
        .map((m) => ({ role: m.role, text: clean(m.text, LIMITS.historyText) }))
        .filter((m) => m.text)
    }
  };
}

/** limite por usuário, em memória: vale por instância da função, é uma proteção básica */
function makeRateLimiter(opts = RATE) {
  const hits = new Map();
  return function allow(key, now = Date.now()) {
    const arr = (hits.get(key) || []).filter((t) => now - t < opts.windowMs);
    if (arr.length >= opts.max) {
      hits.set(key, arr);
      return false;
    }
    arr.push(now);
    hits.set(key, arr);
    if (hits.size > 5000) hits.delete(hits.keys().next().value);
    return true;
  };
}

/**
 * escolhe as fichas: o exercício tocado no app vem primeiro, depois a busca.
 * Numa pergunta de seguimento ("tem vídeo disso?") a pergunta não cita o exercício,
 * então a busca volta pelas últimas perguntas do usuário no histórico.
 */
function pickFichas(q) {
  const tapped = q.exercicio ? matchExercise(q.exercicio) : null;
  let found = search((q.exercicio ? q.exercicio + ' ' : '') + q.question, { k: 3 });
  if (!tapped && !found.some((r) => r.score >= VIDEO_SCORE)) {
    const anteriores = (q.history || []).filter((m) => m.role === 'user').reverse();
    for (const m of anteriores) {
      const r = search(m.text, { k: 3 });
      if (r.some((x) => x.score >= VIDEO_SCORE)) { found = r; break; }
    }
  }
  const fichas = [];
  if (tapped) fichas.push(tapped);
  found.forEach((r) => { if (!fichas.includes(r.doc)) fichas.push(r.doc); });
  /* segundo vídeo só se a ficha estiver quase empatada com a primeira, para não mostrar vídeo de outro exercício */
  const topo = found.length ? found[0].score : 0;
  const comVideo = tapped ? [tapped] : found.filter((r) => r.score >= VIDEO_SCORE && r.score >= topo * 0.7).slice(0, 2).map((r) => r.doc);
  return { fichas: fichas.slice(0, 3), comVideo };
}

function exercicioOut(e) {
  return { id: e.id, nome: e.nome, video: videoFor(e) };
}

/**
 * @param {object} q pedido já validado
 * @param {{apiKey?: string, model?: string, fetchImpl?: Function}} deps
 * @returns {Promise<{answer: string, fonte: string, exercicios: object[], aviso?: string}>}
 */
async function answer(q, deps = {}) {
  const { fichas, comVideo } = pickFichas(q);
  const exercicios = comVideo.map(exercicioOut);
  const fallback = fallbackAnswer(fichas);

  if (!deps.apiKey) {
    return {
      answer: fallback || 'Ainda estou sem a chave do Gemini, então por enquanto só sei explicar exercícios. Pergunte como fazer algum do seu treino.',
      fonte: 'ficha',
      aviso: 'sem_chave',
      exercicios
    };
  }

  try {
    const text = await generate({
      apiKey: deps.apiKey,
      model: deps.model || DEFAULT_MODEL,
      system: SYSTEM,
      history: q.history,
      userTurn: buildUserTurn({ question: q.question, perfil: q.perfil, fichas, videos: comVideo.map((e) => e.nome) }),
      fetchImpl: deps.fetchImpl
    });
    return { answer: text, fonte: 'gemini', exercicios };
  } catch (e) {
    const busy = e && e.status === 429;
    const msg = busy
      ? 'Bati no limite grátis do Gemini agora. Tente de novo em um minuto.'
      : 'Não consegui falar com o Gemini agora.';
    return {
      answer: fallback ? msg + ' Enquanto isso, a ficha do exercício:\n' + fallback : msg,
      fonte: 'ficha',
      aviso: busy ? 'limite' : 'erro',
      exercicios
    };
  }
}

module.exports = { validate, answer, makeRateLimiter, pickFichas, LIMITS, DEFAULT_MODEL };
