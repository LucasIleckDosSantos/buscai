# Buscaí

Aplicativo web local com aparência de buscador que funciona como chatbot. A pergunta é repassada ao GitHub Copilot e a resposta aparece aos poucos. Trabalho de pós-graduação.

Código gerado com Claude Code; integração feita com o GitHub Copilot SDK.

## Arquitetura

    Navegador (public/)  ->  server.js  ->  src/copilot.js  ->  Copilot CLI  ->  GitHub Copilot

| Arquivo | Responsabilidade |
|---|---|
| `server.js` | rotas, validação, limites e segurança |
| `src/copilot.js` | única parte que conhece o SDK |
| `src/simulado.js` | mesma interface, com respostas falsas |
| `src/conversas.js` | conversas em memória |
| `public/` | página em HTML, CSS e JavaScript puro |
| `test/` | testes automáticos (`node:test`) |

Cada conversa usa uma sessão do SDK, que guarda o contexto. A resposta chega à página em NDJSON (um JSON por linha).

## Instalação

Requer Node.js 22.12 ou superior.

    npm install

## Login do Copilot (só para o modo real)

Cada pessoa usa a própria conta: é preciso ter o Copilot ativo nela (o plano Free serve). O projeto não vem com chave nem token, e não há nenhum para configurar.

    npm install -g @github/copilot
    copilot

Digite `/login`, siga as instruções e saia com `/exit`. O projeto aproveita esse login.

## Configuração (opcional)

A única variável é `PORT`, a porta do servidor (padrão 3000). Para usar um arquivo `.env`, copie `.env.example` para `.env`, preencha o valor e inicie com:

    node --env-file=.env server.js

Os comandos `npm` abaixo não leem o `.env`.

## Execução

    npm run simulado   # respostas falsas, sem gastar créditos
    npm start          # usa o Copilot
    npm test           # testes, sempre em modo simulado

Abra http://localhost:3000 e encerre com Ctrl+C.

## Limites de consumo

O Copilot só é chamado para responder quando uma pergunta é enviada. Os limites valem no servidor:

| Limite | Valor |
|---|---|
| Caracteres por pergunta | 1.000 |
| Perguntas por conversa | 10 |
| Respostas simultâneas | 1 |
| Tempo máximo por resposta | 60 segundos |
| Conversa sem uso | encerrada após 30 minutos |

"Nova conversa" abre outra contagem de 10 perguntas: o limite não é uma cota diária.

## Segurança

- Nenhuma credencial no projeto: o acesso usa o login do Copilot CLI, e o `.env` fica fora do Git.
- O servidor escuta só em `127.0.0.1` e recusa `Host` e `Origin` de fora, para que outro site não gaste a cota.
- O texto do modelo é exibido com `textContent`, nunca como HTML.
- O chatbot não tem ferramentas (`availableTools: []`): não lê nem altera arquivos.
- Detalhes de erros aparecem só no terminal.
- Este projeto é para uso local: não coloque o site no ar.

## Observação sobre o SDK

A versão usada, `@github/copilot-sdk` 1.0.34, está marcada no npm como descontinuada, com indicação de migrar para `@microsoft/copilot-sdk`. A migração fica como melhoria futura.
