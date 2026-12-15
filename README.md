# Forja

Forja é um app web instalável (PWA) para acompanhar treino, dieta e medidas. É feito em JavaScript puro, sem framework e sem etapa de bundling: o app inteiro fica em um único `index.html`. Os dados ficam no aparelho e podem ser sincronizados com uma conta no Supabase. O deploy é feito na Vercel, no projeto `diario-treino`.

## O que há de novo nesta branch

**Navegação**

- Barra de navegação inferior com efeito de vidro e um botão central "+" para registro rápido.
- Quatro abas: Hoje, Dieta, Treino e Progresso.
- Hoje traz cartões rápidos de água, passos e peso.
- Progresso mostra os gráficos no topo e o histórico dia a dia logo abaixo.

**Perfil**

- O avatar no topo abre uma folha (bottom sheet) com conta, senha, plano, tema, lembretes e backup.
- O lembrete de treino fica na aba Treino. No perfil há um atalho para ele.

**Forjinha**

- Assistente com mascote em forma de chama, que responde dúvidas sobre treino, dieta e o próprio app.
- O mascote evolui em três estágios conforme os pontos dos últimos 28 dias: Faísca (0 a 11 pontos), Chama (a partir de 12) e Fogueira (a partir de 30).
- Pontuação: 1 ponto por dia treinado, 1 ponto a cada 2 dias com a meta de proteína batida e 2 pontos por semana completa seguida.
- As respostas usam RAG sobre uma base de fichas de exercício e o Gemini como modelo. A arquitetura está em [docs/forjinha.md](docs/forjinha.md).

**Ficha para quem é novo**

- Quem cria uma conta e não tem perfil liberado (Arthur, Larissa ou André) responde um questionário no primeiro login: nome, idade, sexo, altura, peso, rotina, experiência com musculação, foco (pode marcar mais de um), ênfase, dias por semana, tempo por treino, local e regiões com dor.
- O Forjinha monta a ficha (`POST /api/ficha`) só com os exercícios do catálogo, que já têm ficha na base. Se o Gemini não responder ou sair das opções, a ficha sai pelas regras do app.
- As metas de dieta são calculadas no aparelho (Mifflin-St Jeor, rotina e foco). Peso, altura e idade não saem do aparelho para o Gemini.
- Depois, no perfil, a pessoa pode mudar peso, rotina, foco, ênfase, dias, tempo, local e cuidados. Nome, idade, sexo, altura e experiência ficam como respondeu. Mudar o treino monta uma ficha nova.
- Os dados ficam no perfil `eu` dentro de `diario_state`, sem mudança no banco.

## Estrutura do projeto

```
src/
  index.html              o app inteiro (HTML, CSS e JS em um arquivo)
  sw.js                   service worker: cache offline e notificações
  manifest.webmanifest    manifesto do PWA
  build.js                gera os ícones e copia o site para src/public/
  vercel.json             redirecionamentos dos domínios antigos
  api/forjinha.js         função serverless POST /api/forjinha
  api/ficha.js            função serverless POST /api/ficha (ficha do primeiro login)
  lib/forjinha/           lógica do Forjinha
    auth.js               confere o token da sessão do Supabase
    forjinha.js           validação, limite de uso e orquestração
    retrieval.js          busca BM25 nas fichas
    prompt.js             instrução de sistema e montagem do prompt
    gemini.js             chamada REST ao Gemini
    ficha.js              questionário, catálogo de exercícios e montagem da ficha
  data/exercicios.json    base de conhecimento: 43 fichas de exercício
test/
  retrieval.test.js       testes da busca e da base de fichas
  forjinha.test.js        testes do prompt, do Gemini, da validação e da API
  ficha.test.js           testes da montagem da ficha e de /api/ficha
  cliente-ficha.test.js   testes das metas e da validação da ficha no app
```

`src/public/` é gerado pelo build e está no `.gitignore`.

## Testes

Os testes usam o executor nativo do Node (`node:test`), sem dependências. É preciso Node 18 ou mais recente.

```
npm test
```

Nenhum teste acessa a rede: o `fetch` do Gemini e do Supabase é substituído por versões falsas. Um dos testes lê o `src/index.html` e confere se todo exercício dos treinos do app tem uma ficha correspondente na base.

## Build

```
npm run build
```

O script entra em `src/`, gera os ícones PNG (192, 512, maskable e apple-touch) e copia `index.html`, `manifest.webmanifest` e `sw.js` para `src/public/`.

## Ligar o Forjinha (chave do Gemini)

O Forjinha funciona sem chave, mas nesse caso só responde com o texto das fichas de exercício. Para ativar as respostas do Gemini, crie uma chave no Google AI Studio e cadastre a variável `GEMINI_API_KEY` no projeto da Vercel. O passo a passo completo está em [docs/forjinha.md](docs/forjinha.md#passo-a-passo-chave-do-gemini).

O modelo padrão é `gemini-3.5-flash-lite`, que funciona com chaves novas do AI Studio (o `gemini-2.5-flash` só atende contas que já usavam a família 2.5). Para trocar, cadastre a variável opcional `GEMINI_MODEL` na Vercel.

## Referências de design

Mantive as cores e as fontes próprias do Forja. As referências abaixo entraram como critério, não como estilo copiado:

- [Emil Kowalski, skills](https://github.com/emilkowalski/skills): curva de easing da folha (drawer), leve redução de escala ao pressionar botões e respeito a `prefers-reduced-motion`.
- [Impeccable](https://github.com/pbakaus/impeccable): vidro só na barra de navegação, e não espalhado pela interface; cartões achatados dentro das folhas; hierarquia visual mais clara.
- [21st.dev](https://21st.dev): ideias de estrutura para a bottom sheet e para a tela de chat.
