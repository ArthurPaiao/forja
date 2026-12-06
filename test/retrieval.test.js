'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { normalize, search, matchExercise, videoFor, KB } = require('../src/lib/forjinha/retrieval');

/* nomes de exercício que o app usa: os planos ({id, n, s}) e as trocas das variantes (SUBS) */
function appExerciseNames() {
  const html = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
  const names = new Set();
  for (const m of html.matchAll(/\{id:'[^']+',n:'([^']+)',s:/g)) names.add(m[1]);
  for (const blk of html.matchAll(/var SUBS(?:_A)?=\{([\s\S]*?)\n\};/g)) {
    for (const m of blk[1].matchAll(/\b[a-z]{1,3}\d+:'([^']+)'/g)) names.add(m[1]);
  }
  return [...names];
}

test('a base tem fichas completas e ids únicos', () => {
  const ids = new Set();
  for (const e of KB.exercicios) {
    assert.ok(!ids.has(e.id), 'id repetido: ' + e.id);
    ids.add(e.id);
    assert.ok(e.nome && e.musculos, e.id);
    assert.ok(e.execucao.length >= 3, e.id + ' precisa de pelo menos 3 passos');
    assert.ok(e.erros.length >= 1, e.id);
    assert.ok(e.aliases.length >= 1, e.id);
    assert.ok(e.youtubeId === null || /^[A-Za-z0-9_-]{11}$/.test(e.youtubeId), e.id + ' youtubeId inválido');
  }
});

test('todo exercício dos treinos do app tem ficha', () => {
  const names = appExerciseNames();
  assert.ok(names.length > 100, 'extração achou poucos nomes: ' + names.length);
  const missing = names.filter((n) => !matchExercise(n));
  assert.deepEqual(missing, []);
});

test('matchExercise escolhe o apelido mais específico', () => {
  assert.equal(matchExercise('Crucifixo inverso no peck deck').id, 'crucifixo-inverso');
  assert.equal(matchExercise('Agachamento búlgaro com halteres').id, 'agachamento-bulgaro');
  assert.equal(matchExercise('Panturrilha sentada').id, 'panturrilha-sentado');
  assert.equal(matchExercise('Agachamento livre').id, 'agachamento-livre');
  assert.equal(matchExercise('Agachamento goblet').id, 'agachamento');
  assert.equal(matchExercise('Café da manhã'), null);
});

test('normalize tira acento e caixa', () => {
  assert.equal(normalize('Elevação PÉLVICA'), 'elevacao pelvica');
});

test('a busca acha o exercício certo pela pergunta', () => {
  const casos = [
    ['como faço o stiff sem doer a lombar?', 'stiff'],
    ['qual o jeito certo de fazer hip thrust', 'elevacao-pelvica'],
    ['meu joelho entra no agachamento búlgaro', 'agachamento-bulgaro'],
    ['tríceps na corda, cotovelo abre muito', 'triceps-polia'],
    ['dicas pra puxada frontal', 'puxada'],
    ['como faço o agachamento livre certo?', 'agachamento-livre']
  ];
  for (const [q, id] of casos) assert.equal(search(q)[0] && search(q)[0].doc.id, id, q);
});

test('pergunta sem exercício não traz ficha', () => {
  assert.deepEqual(search('quantas calorias tem uma banana?'), []);
});

test('vídeo: busca no YouTube quando não há id, embed quando há', () => {
  const e = matchExercise('Leg press');
  assert.equal(videoFor({ ...e, youtubeId: null }).tipo, 'busca');
  assert.match(videoFor({ ...e, youtubeId: null }).url, /^https:\/\/www\.youtube\.com\/results\?search_query=/);
  const v = videoFor({ ...e, youtubeId: 'abcdefghijk' });
  assert.equal(v.tipo, 'video');
  assert.equal(v.youtubeId, 'abcdefghijk');
});
