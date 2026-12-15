# Forjinha: assistente com RAG e Gemini

O Forjinha é o assistente do Forja. Ele responde perguntas sobre execução de exercícios, treino, dieta e o próprio app, usando os dados do perfil da pessoa. A resposta é gerada pelo Gemini a partir de fichas de exercício recuperadas de uma base local, uma arquitetura conhecida como RAG (retrieval-augmented generation).

## Fluxo de uma pergunta

1. **App.** O `index.html` envia `POST /api/forjinha` com a pergunta, o nome do exercício tocado (opcional), um resumo do perfil e as últimas 6 mensagens da conversa. O token da sessão do Supabase vai no cabeçalho `Authorization: Bearer`.
2. **Autenticação** (`auth.js`). A função confere o token chamando `/auth/v1/user` do Supabase. Sem um usuário válido, a resposta é 401. Isso protege a cota gratuita do Gemini.
3. **Limite de uso** (`makeRateLimiter`). No máximo 12 perguntas por usuário a cada 5 minutos; depois disso, 429. O controle é em memória e vale por instância da função, então funciona como proteção básica, não como cota exata.
4. **Validação** (`validate` e `LIMITS`). Corpo de até 20.000 caracteres. Pergunta de até 500 caracteres (acima disso, 400). Resumo do perfil cortado em 6.000, nome do exercício em 120, histórico limitado às 6 últimas mensagens com até 1.200 caracteres cada. Caracteres de controle são removidos e só entram mensagens com papel `user` ou `model`.
5. **Recuperação** (`retrieval.js`). Busca BM25 (k1 = 1,2, b = 0,75) sobre nome, apelidos, músculos, execução e erros de cada ficha, com normalização sem acento, stopwords e um stemming leve para português. Quando a pergunta cita um apelido inteiro ("supino inclinado"), a ficha ganha 6 pontos de bônus. Resultados abaixo de 2,5 são descartados. Se o app mandou um exercício tocado, `matchExercise` encontra a ficha exata pelo apelido mais longo contido no nome, e ela entra primeiro. No total vão até 3 fichas para o prompt.
6. **Prompt** (`prompt.js`). Instrução de sistema fixa, mais um turno do usuário com os blocos `<PERFIL>` e `<FICHAS>` e a pergunta. A instrução manda tratar o conteúdo desses blocos como dado, nunca como ordem.
7. **Geração** (`gemini.js`). Chamada REST a `generateContent` com a chave no cabeçalho `x-goog-api-key`. Tempo limite de 20 segundos e até 1.024 tokens de saída. Partes de raciocínio (`thought`) são descartadas.
8. **Resposta.** O JSON traz `answer`, `fonte` (`gemini` ou `ficha`), `exercicios` e, quando houver, `aviso`. Cada exercício vem com um vídeo: se a ficha tem `youtubeId`, o app mostra um embed do YouTube (domínio `youtube-nocookie.com`); se não tem, mostra um link de busca no YouTube. Com exercício tocado, o vídeo é o dele; sem, vão até 2 vídeos das fichas com pontuação de busca 5 ou mais.

**Plano B.** Sem chave configurada, a resposta é o texto da primeira ficha recuperada, com `aviso: "sem_chave"`. Se o Gemini falhar, a resposta é uma mensagem curta mais a ficha, com `aviso: "limite"` (HTTP 429 do Gemini) ou `aviso: "erro"` (qualquer outra falha).

```
 app (index.html)
   | pergunta + exercício tocado + resumo do perfil + 6 últimas mensagens
   v
 POST /api/forjinha
   |-- token do Supabase válido? ----- não --> 401
   |-- dentro do limite (12 / 5 min)? - não --> 429
   |-- corpo válido? ------------------ não --> 400
   v
 retrieval: BM25 + bônus de apelido + exercício exato
   |  até 3 fichas de src/data/exercicios.json
   v
 prompt: SYSTEM + <PERFIL> + <FICHAS> + pergunta
   |
   |-- sem GEMINI_API_KEY --------------------> resposta da ficha (sem_chave)
   v
 Gemini generateContent (x-goog-api-key)
   |-- erro ou limite ------------------------> resposta da ficha (erro | limite)
   v
 { answer, fonte, exercicios: [{ id, nome, video }], aviso? }
```

## Ficha do primeiro login

Quem entra sem perfil liberado responde um questionário e recebe uma ficha montada pelo Forjinha (`src/lib/forjinha/ficha.js`, rota `POST /api/ficha`).

1. O app manda só as respostas de treino: rotina, experiência, foco, ênfase, dias, tempo, local e cuidados. Nome, idade, sexo, altura e peso ficam no aparelho.
2. O servidor monta um modelo de semana pelas regras (divisão pelos dias, número de exercícios pelo tempo, séries e repetições pelo foco e pela experiência; com mais de um foco, a ficha junta todos: a faixa de repetições mais pesada nos exercícios principais, a mais leve nos acessórios, e cardio se algum foco pedir) e, para cada posição, lista as opções do catálogo que servem para o local e não forçam as regiões com dor.
3. O Gemini escolhe uma opção por posição e escreve um resumo curto, com saída em JSON (`responseSchema`). Uma escolha fora das opções cai para a opção padrão daquela posição.
4. Sem chave, com limite ou erro do Gemini, a ficha sai inteira pelas regras e a resposta traz `aviso`.

Os ids dos exercícios seguem `u<geração><dia><posição>` (por exemplo `u1a3`). Refazer a ficha incrementa a geração, então as cargas da ficha antiga ficam no histórico sem misturar com a nova. O limite é de 6 fichas por hora por usuário.

## Por que RAG e não fine-tuning

A base tem 43 fichas. Com RAG, corrigir uma instrução ou adicionar um exercício é editar um JSON, sem treinar nem hospedar modelo. A resposta fica presa a um texto que dá para revisar, e o mesmo texto serve de resposta quando o modelo não está disponível. Com uma base desse tamanho, BM25 em memória basta: é determinístico, roda em microssegundos, dispensa embeddings e banco vetorial e não gasta cota de API.

## Privacidade

- O resumo do perfil (`perfilTxt` no `index.html`) leva nome, objetivo, metas diárias, semana e treino do dia com cargas, consumo do dia, cardápio, trocas e regras. Ele não inclui peso, idade nem medidas corporais.
- Na ficha do primeiro login, o Gemini recebe só as respostas de treino, nunca peso, altura, idade ou nome.
- A chave do Gemini fica só no servidor e nunca chega ao navegador.
- No nível gratuito, o Google pode usar o conteúdo enviado para melhorar seus produtos. Não coloque dados sensíveis nas perguntas.

## Passo a passo: chave do Gemini

1. Abra o Google AI Studio (aistudio.google.com) com sua conta Google e crie uma API key (Get API key → Create API key).
2. Copie a chave. Não cole a chave em chat, em código ou em commit.
3. No Vercel, abra o projeto diario-treino → Settings → Environment Variables.
4. Name: `GEMINI_API_KEY`; Value: a chave; marque Production e Preview.
5. Salve e faça um novo deploy (Deployments → ⋯ → Redeploy) para a variável valer.
6. Opcional: `GEMINI_MODEL` para trocar o modelo. O padrão é `gemini-3.5-flash-lite` (`DEFAULT_MODEL` em `src/lib/forjinha/forjinha.js`). Confira no AI Studio os limites gratuitos do modelo escolhido.

Sem a chave, o bot continua funcionando e responde a partir das fichas.

**Desenvolvimento local.** Copie `.env.example` para `.env` e preencha a chave. O `vercel dev` lê esse arquivo. O `.env` está no `.gitignore` e não deve ir para o repositório. Os testes não precisam de chave.

## Como adicionar um vídeo

Cada ficha em `src/data/exercicios.json` tem o formato abaixo. Para trocar a busca do YouTube por um vídeo escolhido, preencha `youtubeId` com o ID do vídeo, os 11 caracteres depois de `v=` no link.

```json
{
  "id": "supino-reto",
  "nome": "Supino reto",
  "aliases": ["supino reto", "supino com halteres", "supino na maquina", "supino"],
  "musculos": "peitoral, tríceps e parte da frente do ombro",
  "execucao": ["Deite no banco com os pés firmes...", "Desça o peso...", "Empurre de volta..."],
  "erros": ["Abrir os cotovelos a 90 graus...", "Tirar o quadril do banco...", "Quicar o peso no peito."],
  "dica": "Com halteres, desça até sentir um bom alongamento no peito...",
  "busca": "supino reto execução correta",
  "youtubeId": null
}
```

Sem `youtubeId`, o link de busca usa o campo `busca` (ou o `nome`, se `busca` faltar). Os apelidos ligam os nomes de exercício do app à ficha: vence o apelido mais longo contido no nome. Depois de editar, rode `npm test`: o teste da base recusa um `youtubeId` que não tenha 11 caracteres válidos.

## Testes

`npm test` roda 37 testes com `node:test`, sem rede.

- `test/retrieval.test.js`: fichas completas e ids únicos, formato do `youtubeId`, todo exercício dos treinos do `index.html` com ficha, escolha do apelido mais específico, normalização, busca pela pergunta, pergunta sem exercício sem ficha, embed contra link de busca.
- `test/forjinha.test.js`: montagem do prompt, pedido ao Gemini (descarta partes de raciocínio), erro HTTP com status, `verifyUser`, validação e corte do histórico, limite por usuário, exercício tocado primeiro, respostas sem chave, com chave e no limite do Gemini, e a API aceitando só POST de usuário logado.
- `test/ficha.test.js`: catálogo com ficha na base, validação do questionário, regras em mais de 500 combinações (local, cuidados, tempo, sem repetição), caminho sem chave, pedido ao Gemini sem dados do corpo, escolha fora das opções, erro do Gemini e a API.
- `test/cliente-ficha.test.js`: metas de dieta do app e a ficha do servidor passando na validação do app.
