'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { gerarFicha, validate, modelo, confere, CATALOGO, ENUMS, userTurn } = require('../src/lib/forjinha/ficha');
const { matchExercise } = require('../src/lib/forjinha/retrieval');
const handler = require('../src/api/ficha');

const BASE = { rotina: 'sedentario', experiencia: 'nunca', foco: 'emagrecer', enfase: ['pernas'], dias: 3, tempo: 45, local: 'academia', cuidados: [] };
const IDRE = /^u[1-9][a-f](?:[1-9]|1[0-2])$/;
const REPS = new Set(['5 a 8', '8 a 10', '10 a 12', '12 a 15', '10 por perna', '12 por perna']);

function fakeFetch(status, json) {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init }); return { ok: status >= 200 && status < 300, status, json: async () => json }; };
  fn.calls = calls;
  return fn;
}
const geminiJson = (obj) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });

test('todo exercício do catálogo tem ficha na base do Forjinha', () => {
  CATALOGO.forEach((o) => assert.ok(matchExercise(o.n), o.n));
  assert.equal(new Set(CATALOGO.map((o) => o.id)).size, CATALOGO.length);
});

test('questionário: valida, filtra e não leva dados do corpo', () => {
  assert.equal(validate(null).ok, false);
  assert.equal(validate({ respostas: { ...BASE, foco: 'voar' } }).ok, false);
  assert.equal(validate({ respostas: { ...BASE, dias: 7 } }).ok, false);
  const v = validate({ respostas: { ...BASE, enfase: ['pernas', 'pernas', 'costas', 'abdomen', 'x'], peso: 90, altura: 170, nome: 'Fulano' }, gen: 3 });
  assert.equal(v.ok, true);
  assert.deepEqual(v.value.respostas.enfase, ['pernas', 'costas']);
  assert.equal(v.value.gen, 3);
  assert.equal(v.value.respostas.peso, undefined);
  assert.equal(v.value.respostas.nome, undefined);
  assert.equal(validate({ respostas: BASE, gen: 42 }).value.gen, 1);
});

test('regras: respeitam local, cuidados, tempo e não repetem exercício no dia', () => {
  const loc = { academia: 'a', halteres: 'h', casa: 'c' };
  let combos = 0;
  for (const local of ENUMS.local) for (const dias of [2, 3, 4, 5, 6]) for (const experiencia of ENUMS.experiencia)
    for (const tempo of ENUMS.tempo) for (const cuidados of [[], ['joelho'], ['lombar', 'ombro'], ['punho']]) {
      const a = { ...BASE, local, dias, experiencia, tempo, cuidados };
      const m = modelo(a);
      combos++;
      assert.equal(m.length, dias);
      m.forEach((d) => {
        assert.ok(d.pos.length >= 3, JSON.stringify(a) + ' ' + d.nome);
        assert.ok(d.pos.length <= ({ 30: 4, 45: 5, 60: 6, 75: 7 })[tempo]);
        if (experiencia === 'nunca' || experiencia === 'parado') assert.ok(d.pos.length <= 6);
        const ids = d.pos.map((p) => p.padrao);
        assert.equal(new Set(ids).size, ids.length);
        d.pos.forEach((p) => p.ops.forEach((id) => {
          const o = CATALOGO.find((x) => x.id === id);
          assert.ok(o.eq.includes(loc[local]), o.n + ' em ' + local);
          assert.ok(!o.av.some((c) => cuidados.includes(c)), o.n + ' com ' + cuidados);
        }));
      });
    }
  assert.ok(combos > 500);
});

test('sem chave: ficha pelas regras, no formato do app', async () => {
  const out = await gerarFicha({ respostas: BASE, gen: 2 }, {});
  assert.equal(out.fonte, 'regras');
  assert.equal(out.aviso, 'sem_chave');
  assert.deepEqual(Object.keys(out.plan), ['A', 'B', 'C']);
  Object.values(out.plan).forEach((d) => d.ex.forEach((e) => {
    assert.match(e.id, IDRE);
    assert.ok(e.id.startsWith('u2'));
    assert.ok(e.nl || REPS.has(e.r) || e.r === '12 a 15', e.n + ' ' + e.r);
  }));
  assert.equal(out.week.length, 7);
  assert.equal(out.week.filter((w) => /^[A-F]$/.test(w[1])).length, 3);
  assert.equal(out.auto[1], 'A');
  assert.ok(out.resumo.length > 20);
});

test('com chave: o Gemini escolhe entre as opções e o servidor confere', async () => {
  const m = modelo(BASE);
  const escolha = m.map((d) => ({ letra: d.letra, exercicios: d.pos.map((p) => p.ops[p.ops.length - 1]) }));
  /* evita repetir no dia: usa a última opção de cada posição e, se repetir, a padrão */
  escolha.forEach((d, di) => {
    const vistos = new Set();
    d.exercicios = d.exercicios.map((id, i) => (vistos.has(id) ? m[di].pos[i].padrao : (vistos.add(id), id)));
  });
  const f = fakeFetch(200, geminiJson({ dias: escolha, resumo: 'Ficha <b>leve</b> para começar.', dicas: ['Aqueça antes.'] }));
  const out = await gerarFicha({ respostas: BASE, gen: 1 }, { apiKey: 'k', fetchImpl: f });
  const body = JSON.parse(f.calls[0].init.body);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.ok(body.generationConfig.responseSchema);
  assert.ok(!/peso|altura|kg/i.test(body.contents[0].parts[0].text));
  assert.equal(out.fonte, 'gemini');
  assert.equal(out.resumo, 'Ficha b leve /b para começar.');
  assert.deepEqual(out.dicas, ['Aqueça antes.']);
  const nomes = out.plan.A.ex.map((e) => e.n);
  assert.deepEqual(nomes, escolha[0].exercicios.map((id) => CATALOGO.find((o) => o.id === id).n));
});

test('Gemini fora das opções: o dia volta para a regra', async () => {
  const m = modelo(BASE);
  const dias = m.map((d) => ({ letra: d.letra, exercicios: d.pos.map((p) => p.padrao) }));
  dias[0].exercicios[0] = 'zz';
  const r = confere({ dias, resumo: 'ok' }, m);
  assert.equal(r.escolhas[0], null);
  assert.ok(r.escolhas[1]);
  const f = fakeFetch(200, geminiJson({ dias, resumo: 'ok' }));
  const out = await gerarFicha({ respostas: BASE, gen: 1 }, { apiKey: 'k', fetchImpl: f });
  assert.equal(out.fonte, 'misto');
  assert.equal(out.plan.A.ex[0].n, CATALOGO.find((o) => o.id === m[0].pos[0].padrao).n);
});

test('Gemini no limite ou com JSON quebrado: ficha pelas regras', async () => {
  const out = await gerarFicha({ respostas: BASE, gen: 1 }, { apiKey: 'k', fetchImpl: fakeFetch(429, {}) });
  assert.equal(out.aviso, 'limite');
  assert.equal(out.fonte, 'regras');
  const out2 = await gerarFicha({ respostas: BASE, gen: 1 }, { apiKey: 'k', fetchImpl: fakeFetch(200, { candidates: [{ content: { parts: [{ text: 'não é json' }] } }] }) });
  assert.equal(out2.aviso, 'erro');
  assert.ok(out2.plan.A.ex.length);
});

test('o pedido ao Gemini marca as respostas como dado', () => {
  const t = userTurn(BASE, modelo(BASE));
  assert.match(t, /<RESPOSTAS>[\s\S]*<\/RESPOSTAS>/);
  assert.match(t, /Dia A/);
});

function fakeRes() {
  return { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = JSON.parse(b); } };
}

test('API da ficha: só POST e só logado', async () => {
  const r1 = fakeRes();
  await handler({ method: 'GET', headers: {} }, r1);
  assert.equal(r1.statusCode, 405);
  const r2 = fakeRes();
  await handler({ method: 'POST', headers: {}, body: { respostas: BASE } }, r2);
  assert.equal(r2.statusCode, 401);
});

test('mais de um foco: lista na ordem fixa e ficha que junta os focos', async () => {
  const { esquema, divisao } = require('../src/lib/forjinha/ficha');
  const v = validate({ respostas: { ...BASE, foco: ['forca', 'emagrecer', 'forca', 'voar'] } });
  assert.equal(v.ok, true);
  assert.deepEqual(v.value.respostas.foco, ['emagrecer', 'forca']);
  assert.deepEqual(validate({ respostas: { ...BASE, foco: 'massa' } }).value.respostas.foco, ['massa']);
  assert.equal(validate({ respostas: { ...BASE, foco: [] } }).ok, false);
  assert.equal(validate({ respostas: { ...BASE, foco: ['voar'] } }).ok, false);

  const inter = { ...BASE, experiencia: 'intermediario' };
  const e = esquema({ ...inter, foco: ['emagrecer', 'forca'] });
  assert.equal(e.main, '5 a 8', 'o principal fica com a faixa da força');
  assert.equal(e.acc, '12 a 15', 'os acessórios ficam com a faixa de quem quer perder gordura');
  assert.equal(e.sMain, 4);
  assert.deepEqual(divisao({ ...inter, foco: ['emagrecer', 'saude'] }), ['fullA', 'fullB', 'fullC']);
  assert.deepEqual(divisao({ ...inter, foco: ['emagrecer', 'massa'] }), ['push', 'pull', 'legs']);

  const q = validate({ respostas: { ...inter, foco: ['massa', 'definir'] } }).value;
  const f = await gerarFicha(q, { apiKey: '' });
  assert.ok(f.week.some((w) => w[1] === 'cardio'), 'definir pede cardio mesmo junto com massa');
  assert.match(f.resumo, /ganhar massa muscular e definir o corpo/);
  assert.match(userTurn(q.respostas, modelo(q.respostas)), /Foco: ganhar massa muscular e definir o corpo/);
});
