'use strict';
/*
 * Recuperação (o "R" do RAG) do Forjinha.
 *
 * A base é pequena (umas 40 fichas), então não precisa de embeddings nem banco
 * vetorial: um BM25 em memória resolve, é determinístico, roda em microssegundos
 * e não gasta cota de API. Duas pistas se somam:
 *   1. BM25 sobre nome, aliases, músculos, execução e erros de cada ficha;
 *   2. um bônus quando a pergunta cita um alias inteiro ("supino inclinado").
 */
const KB = require('../../data/exercicios.json');

const STOP = new Set(('a o as os um uma uns umas de do da dos das no na nos nas em e ou que com sem por para pra pro ' +
  'como qual quais quanto quantos quantas meu minha meus minhas seu sua eu voce me te se ao aos isso esse essa este esta ' +
  'faco fazer faz fazendo hoje sobre mais menos muito pouco ja nao sim tem ter ser estar era foi vai vou posso pode devo ' +
  'certo certa jeito forma correta correto melhor bom boa ele ela dele dela tipo quero queria sei saber explica explicar ' +
  'mostra mostrar video exercicio exercicios treino').split(' '));

/** minúsculas, sem acento, só letras/números/hífen e espaços simples */
function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9-]+/g, ' ')
    .trim();
}

/** stemming leve para português: tira plural e algumas terminações comuns */
function stem(w) {
  if (w.length > 4) w = w.replace(/(oes|aes)$/, 'ao').replace(/s$/, '');
  if (w.length > 5) w = w.replace(/(cao|mente)$/, '');
  return w;
}

function tokenize(s) {
  return normalize(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w)).map(stem);
}

function docText(e) {
  return [e.nome, e.nome, e.aliases.join(' '), e.aliases.join(' '), e.musculos, e.execucao.join(' '), e.erros.join(' '), e.dica || ''].join(' ');
}

/** índice BM25 (k1=1.2, b=0.75) construído uma vez por instância da função */
function buildIndex(docs) {
  const toks = docs.map((d) => tokenize(docText(d)));
  const avg = toks.reduce((s, t) => s + t.length, 0) / Math.max(1, toks.length);
  const df = new Map();
  toks.forEach((t) => new Set(t).forEach((w) => df.set(w, (df.get(w) || 0) + 1)));
  const tf = toks.map((t) => {
    const m = new Map();
    t.forEach((w) => m.set(w, (m.get(w) || 0) + 1));
    return m;
  });
  return { docs, toks, avg, df, tf, N: docs.length };
}

function bm25(index, query, k1 = 1.2, b = 0.75) {
  const q = [...new Set(tokenize(query))];
  return index.docs.map((doc, i) => {
    let score = 0;
    const len = index.toks[i].length;
    q.forEach((w) => {
      const f = index.tf[i].get(w);
      if (!f) return;
      const n = index.df.get(w);
      const idf = Math.log(1 + (index.N - n + 0.5) / (n + 0.5));
      score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * len / index.avg));
    });
    return { doc, score };
  });
}

const INDEX = buildIndex(KB.exercicios);
const ALIAS_BONUS = 6;
const MIN_SCORE = 2.5;

/**
 * Devolve as fichas mais relevantes para a pergunta.
 * @param {string} query pergunta do usuário (pode incluir o nome do exercício)
 * @param {{k?: number, minScore?: number}} [opts]
 * @returns {{doc: object, score: number}[]}
 */
function search(query, opts = {}) {
  const k = opts.k || 3;
  const minScore = opts.minScore != null ? opts.minScore : MIN_SCORE;
  const nq = ' ' + normalize(query) + ' ';
  return bm25(INDEX, query)
    .map((r) => {
      const hit = r.doc.aliases.some((a) => nq.includes(' ' + normalize(a) + ' '));
      return { doc: r.doc, score: r.score + (hit ? ALIAS_BONUS : 0) };
    })
    .filter((r) => r.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

/**
 * Liga um nome de exercício do app à ficha da base: vence o alias mais longo
 * contido no nome ("Crucifixo inverso no peck deck" -> crucifixo-inverso, não crucifixo).
 * @returns {object|null}
 */
function matchExercise(name) {
  const n = ' ' + normalize(name) + ' ';
  let best = null;
  let bestLen = 0;
  KB.exercicios.forEach((e) => {
    e.aliases.forEach((a) => {
      const na = normalize(a);
      if (na.length > bestLen && n.includes(' ' + na + ' ')) {
        best = e;
        bestLen = na.length;
      }
    });
  });
  return best;
}

/** link do vídeo: o vídeo escolhido, se houver, senão uma busca no YouTube */
function videoFor(e) {
  if (e.youtubeId) return { tipo: 'video', youtubeId: e.youtubeId, url: 'https://www.youtube.com/watch?v=' + encodeURIComponent(e.youtubeId) };
  return { tipo: 'busca', url: 'https://www.youtube.com/results?search_query=' + encodeURIComponent(e.busca || e.nome) };
}

module.exports = { normalize, tokenize, search, matchExercise, videoFor, KB };
