const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { gerarFicha } = require('../src/lib/forjinha/ficha.js');

/* carrega do app só o trecho do perfil "eu" (questionário e metas), com o mínimo do resto em volta */
const html = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
const ini = html.indexOf('/* ---------- Quem é novo no Forja');
const fim = html.indexOf('var EXALL={};');
const idre = html.match(/IDRE=(\/\^.*?\$\/);/)[1];
function carrega() {
  const ctx = {
    GOAL: {}, MEALS: [], NOTE_PLAN: 'nota', A_FIXED: ['a'], EXALL: {},
    mkVariant: (pl) => JSON.parse(JSON.stringify(pl)),
    cap: (s) => s.charAt(0).toUpperCase() + s.slice(1),
    fi: (n) => String(Math.round(n)),
    PROFS: {},
  };
  vm.createContext(ctx);
  vm.runInContext(html.slice(ini, fim) + ';var IDRE=' + idre + ';', ctx);
  return ctx;
}
const R = { rotina: 'sedentario', experiencia: 'nunca', foco: 'emagrecer', enfase: ['abdomen'], dias: 3, tempo: 45, local: 'academia', cuidados: [] };
const BASE = { nome: 'Ana', idade: 30, sexo: 'f', alt: 165, peso: 70, r: R, gen: 1 };

test('metas: Mifflin-St Jeor com ajuste pelo foco e piso', () => {
  const c = carrega();
  const m = c.calcMetas(BASE);
  /* TMB = 700 + 1031,25 - 150 - 161 = 1420,25; fator 1,2 + 0,09 */
  assert.strictEqual(m.tdee, 1850);
  assert.strictEqual(m.kcal, 1450);
  assert.strictEqual(m.prot, 140);
  assert.strictEqual(m.min, 1400);
  const massa = c.calcMetas({ ...BASE, sexo: 'm', r: { ...R, foco: 'massa' } });
  assert.ok(massa.kcal > massa.tdee && massa.max === massa.kcal + 500);
  const baixo = c.calcMetas({ ...BASE, peso: 45, alt: 150, idade: 60 });
  assert.ok(baixo.kcal >= 1200, 'nunca abaixo do piso');
  const obeso = c.calcMetas({ ...BASE, peso: 130 });
  assert.ok(obeso.prot < 130 * 2, 'proteína pelo peso de referência no IMC alto');
});

test('a ficha que o servidor monta passa na validação do app e nos ids', async () => {
  const c = carrega();
  const re = new RegExp(idre.slice(1, -1));
  for (const foco of ['emagrecer', 'massa', 'definir', 'forca', 'saude']) {
    for (const dias of [2, 3, 4, 5, 6]) {
      const r = { ...R, foco, dias, local: dias % 2 ? 'casa' : 'academia' };
      const j = await gerarFicha({ respostas: r, gen: 3 }, { apiKey: '' });
      const s = c.normSetup({ ...BASE, r, gen: 3, plan: j.plan, auto: j.auto, resumo: j.resumo, dicas: j.dicas });
      assert.ok(s, foco + ' ' + dias);
      Object.values(s.plan).forEach((d) => d.ex.forEach((e) => assert.ok(re.test(e.id), e.id)));
      assert.strictEqual(s.week.filter((w) => s.plan[w[1]]).length, dias);
      c.applyEu(s);
      assert.strictEqual(c.PROFS.eu.name, 'Ana');
      assert.ok(c.PROFS.eu.base.kcal >= 1200);
    }
  }
});

test('setup inválido ou incompleto não entra', () => {
  const c = carrega();
  assert.strictEqual(c.normSetup(null), null);
  assert.strictEqual(c.normSetup({ ...BASE, plan: { A: { name: 'A', ex: [{ id: 'a1', n: 'x', s: 3, r: '10' }] } } }), null, 'id de outro perfil');
  assert.strictEqual(c.normSetup({ ...BASE, r: { ...R, foco: 'voar' }, plan: { A: { name: 'A', ex: [{ id: 'u1a1', n: 'x', s: 3, r: '10' }] } } }), null);
  const ok = c.normSetup({ ...BASE, nome: '<b>Ana</b>', plan: { A: { name: 'A', ex: [{ id: 'u1a1', n: 'x', s: 3, r: '10' }] } }, auto: { 1: 'A', 2: 'Z' } });
  assert.strictEqual(ok.nome, 'bAna/b');
  assert.strictEqual(ok.auto[2], 'rest');
});

test('mais de um foco: metas pela média, foco antigo como texto continua valendo', () => {
  const c = carrega();
  const um = c.calcMetas(BASE);
  const dois = c.calcMetas({ ...BASE, r: { ...R, foco: ['emagrecer', 'massa'] } });
  /* ajuste médio de -5%: menos corte que só perder gordura, sem o teto de quem só quer massa */
  assert.ok(dois.kcal > um.kcal && dois.kcal < dois.tdee, dois.kcal + ' ' + dois.tdee);
  assert.strictEqual(dois.max, undefined);
  assert.strictEqual(dois.prot, 140, 'proteína pelo foco que pede mais');
  const plano = { A: { name: 'A', ex: [{ id: 'u1a1', n: 'x', s: 3, r: '10' }] } };
  const velho = c.normSetup({ ...BASE, plan: plano });
  assert.deepStrictEqual(Array.from(velho.r.foco), ['emagrecer']);
  const novo = c.normSetup({ ...BASE, r: { ...R, foco: ['saude', 'massa', 'massa', 'voar'] }, plan: plano });
  assert.deepStrictEqual(Array.from(novo.r.foco), ['massa', 'saude']);
  assert.strictEqual(c.normSetup({ ...BASE, r: { ...R, foco: [] }, plan: plano }), null);
  c.applyEu(novo);
  assert.match(c.PROFS.eu.intro, /Foco: ganhar massa muscular e saúde e disposição/);
});
