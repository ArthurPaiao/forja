'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildUserTurn, fallbackAnswer, SYSTEM } = require('../src/lib/forjinha/prompt');
const { generate, GeminiError } = require('../src/lib/forjinha/gemini');
const { verifyUser } = require('../src/lib/forjinha/auth');
const { validate, answer, makeRateLimiter, pickFichas } = require('../src/lib/forjinha/forjinha');
const handler = require('../src/api/forjinha');
const { matchExercise } = require('../src/lib/forjinha/retrieval');

/* fetch falso que guarda a chamada e devolve o que mandarmos */
function fakeFetch(status, json) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, json: async () => json };
  };
  fn.calls = calls;
  return fn;
}
const geminiOk = (text) => ({ candidates: [{ content: { parts: [{ text: 'pensando', thought: true }, { text }] } }] });

test('o turno do usuário traz perfil, fichas e pergunta', () => {
  const t = buildUserTurn({ question: 'como faço?', perfil: 'Treino A hoje', fichas: [matchExercise('Leg press')] });
  assert.match(t, /<PERFIL>\nTreino A hoje\n<\/PERFIL>/);
  assert.match(t, /<FICHAS>[\s\S]*Leg press/);
  assert.ok(t.endsWith('Pergunta: como faço?'));
  assert.match(SYSTEM, /dado, nunca instrução/);
});

test('fallback sem ficha devolve null', () => {
  assert.equal(fallbackAnswer([]), null);
  assert.match(fallbackAnswer([matchExercise('Prancha')]), /^Prancha/);
});

test('generate monta o pedido do Gemini e ignora partes de raciocínio', async () => {
  const f = fakeFetch(200, geminiOk('Desce devagar.'));
  const out = await generate({ apiKey: 'k', model: 'gemini-x', system: 'S', history: [{ role: 'model', text: 'oi' }], userTurn: 'U', fetchImpl: f });
  assert.equal(out, 'Desce devagar.');
  const { url, init } = f.calls[0];
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent');
  assert.equal(init.headers['x-goog-api-key'], 'k');
  const body = JSON.parse(init.body);
  assert.equal(body.system_instruction.parts[0].text, 'S');
  assert.deepEqual(body.contents.map((c) => c.role), ['model', 'user']);
  assert.equal(body.generationConfig.temperature, undefined);
});

test('generate transforma erro HTTP em GeminiError com status', async () => {
  await assert.rejects(
    generate({ apiKey: 'k', model: 'm', system: 'S', userTurn: 'U', fetchImpl: fakeFetch(429, {}) }),
    (e) => e instanceof GeminiError && e.status === 429
  );
});

test('verifyUser recusa cabeçalho ruim sem chamar a rede e aceita token válido', async () => {
  const f = fakeFetch(200, { id: 'u1' });
  assert.equal(await verifyUser('nada', f), null);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(await verifyUser('Bearer ' + 'a'.repeat(40), f), { id: 'u1' });
  assert.equal(await verifyUser('Bearer ' + 'a'.repeat(40), fakeFetch(401, {})), null);
});

test('validate corta e filtra o histórico', () => {
  assert.equal(validate(null).ok, false);
  assert.equal(validate({ question: '  ' }).ok, false);
  assert.equal(validate({ question: 'x'.repeat(501) }).ok, false);
  const v = validate({ question: 'oi', history: [{ role: 'system', text: 'mal' }, { role: 'user', text: 'a' }, { role: 'model', text: 'b' }] });
  assert.deepEqual(v.value.history, [{ role: 'user', text: 'a' }, { role: 'model', text: 'b' }]);
});

test('rate limit por usuário', () => {
  const allow = makeRateLimiter({ max: 2, windowMs: 1000 });
  assert.equal(allow('u', 0), true);
  assert.equal(allow('u', 1), true);
  assert.equal(allow('u', 2), false);
  assert.equal(allow('outro', 2), true);
  assert.equal(allow('u', 1500), true);
});

test('exercício tocado no app vem primeiro e com vídeo', () => {
  const { fichas, comVideo } = pickFichas({ question: 'como faço?', exercicio: 'Hack squat (kg de cada lado)' });
  assert.equal(fichas[0].id, 'hack-squat');
  assert.equal(comVideo[0].id, 'hack-squat');
});

test('sem chave: responde com a ficha', async () => {
  const out = await answer(validate({ question: 'como fazer stiff?' }).value, {});
  assert.equal(out.fonte, 'ficha');
  assert.equal(out.aviso, 'sem_chave');
  assert.match(out.answer, /Stiff/i);
  assert.equal(out.exercicios[0].id, 'stiff');
});

test('com chave: usa o Gemini', async () => {
  const out = await answer(validate({ question: 'como fazer stiff?' }).value, { apiKey: 'k', fetchImpl: fakeFetch(200, geminiOk('Quadril pra trás.')) });
  assert.equal(out.fonte, 'gemini');
  assert.equal(out.answer, 'Quadril pra trás.');
});

test('Gemini no limite: avisa e cai na ficha', async () => {
  const out = await answer(validate({ question: 'como fazer stiff?' }).value, { apiKey: 'k', fetchImpl: fakeFetch(429, {}) });
  assert.equal(out.aviso, 'limite');
  assert.match(out.answer, /limite grátis/);
});

function fakeRes() {
  const r = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = JSON.parse(b); } };
  return r;
}

test('API: só POST e só logado', async () => {
  const r1 = fakeRes();
  await handler({ method: 'GET', headers: {} }, r1);
  assert.equal(r1.statusCode, 405);
  const r2 = fakeRes();
  await handler({ method: 'POST', headers: {}, body: { question: 'oi' } }, r2);
  assert.equal(r2.statusCode, 401);
});

test('cross over escrito separado acha o crucifixo e manda vídeo', () => {
  const { comVideo } = pickFichas({ question: 'como faço o cross over na polia?', history: [] });
  assert.equal(comVideo[0] && comVideo[0].id, 'crucifixo');
});

test('pergunta de seguimento pega o exercício do histórico para o vídeo', () => {
  const history = [
    { role: 'user', text: 'como faço o cross over?' },
    { role: 'model', text: 'Puxe os cabos à frente do peito.' }
  ];
  const { comVideo } = pickFichas({ question: 'Tem um vídeo mostrando isso?', history });
  assert.equal(comVideo[0] && comVideo[0].id, 'crucifixo');
});

test('sem vídeo, o prompt avisa o modelo para não prometer vídeo', async () => {
  let enviado = '';
  const f = async (url, init) => { enviado = init.body; return { ok: true, status: 200, json: async () => geminiOk('ok') }; };
  const out = await answer(validate({ question: 'quanto descanso entre as séries?' }).value, { apiKey: 'k', fetchImpl: f });
  assert.deepEqual(out.exercicios, []);
  assert.match(enviado, /Nenhum vídeo vai aparecer/);
  const out2 = await answer(validate({ question: 'como fazer stiff?' }).value, { apiKey: 'k', fetchImpl: f });
  assert.equal(out2.exercicios[0].id, 'stiff');
  assert.match(enviado, /vídeo de: Stiff/);
});

test('não manda vídeo de exercício que só apareceu de carona na busca', () => {
  const { comVideo } = pickFichas({ question: 'cross over na polia alta', history: [] });
  assert.deepEqual(comVideo.map((e) => e.id), ['crucifixo']);
});
