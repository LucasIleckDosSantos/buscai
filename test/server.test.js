// Testes em modo simulado: nenhum deles usa o SDK do Copilot.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { criarApp, mensagemDeErro, LIMITES } from "../server.js";
import * as simulado from "../src/simulado.js";
import { criarConversas } from "../src/conversas.js";

simulado.config.pausa = 0;

async function subir(t, { assistente = {}, limites } = {}) {
  const app = criarApp({
    assistente: { ...simulado, ...assistente },
    simulado: true,
    limites: { ...LIMITES, ...limites },
  });
  const servidor = app.listen(0, "127.0.0.1");
  await new Promise((resolver) => servidor.once("listening", resolver));
  t.after(async () => {
    servidor.closeAllConnections();
    servidor.close();
    await app.locals.encerrar();
  });
  return servidor.address().port;
}

// Usa node:http porque o fetch não deixa trocar o cabeçalho Host.
function pedir(porta, { metodo = "GET", caminho = "/", cabecalhos = {}, corpo } = {}) {
  return new Promise((resolver, rejeitar) => {
    const req = http.request(
      { host: "127.0.0.1", port: porta, method: metodo, path: caminho, headers: cabecalhos },
      (res) => {
        let texto = "";
        res.setEncoding("utf8");
        res.on("data", (parte) => (texto += parte));
        res.on("end", () => resolver({ status: res.statusCode, texto }));
      },
    );
    req.on("error", rejeitar);
    req.end(corpo);
  });
}

const perguntar = (porta, dados, cabecalhos = {}) =>
  pedir(porta, {
    metodo: "POST",
    caminho: "/api/perguntar",
    cabecalhos: { "Content-Type": "application/json", ...cabecalhos },
    corpo: JSON.stringify(dados),
  });

const linhas = (resposta) => resposta.texto.trim().split("\n").map((linha) => JSON.parse(linha));

test("GET /api/estado informa o modo e os limites", async (t) => {
  const porta = await subir(t);
  const resposta = await pedir(porta, { caminho: "/api/estado" });
  assert.deepEqual(JSON.parse(resposta.texto), {
    simulado: true,
    conectado: true,
    maxCaracteres: 1000,
    maxPerguntas: 10,
  });
});

test("abrir a página e consultar o estado não criam sessão nem perguntam", async (t) => {
  const proibido = () => assert.fail("o Copilot não deveria ser chamado");
  const porta = await subir(t, { assistente: { criarSessao: proibido, perguntar: proibido } });
  assert.equal((await pedir(porta)).status, 200);
  assert.equal((await pedir(porta, { caminho: "/api/estado" })).status, 200);
});

test("responde em NDJSON: inicio, trechos e fim", async (t) => {
  const porta = await subir(t);
  const eventos = linhas(await perguntar(porta, { pergunta: "<b>teste</b>" }));
  assert.equal(eventos[0].tipo, "inicio");
  assert.equal(eventos[0].restantes, 9);
  assert.equal(eventos.at(-1).tipo, "fim");
  const texto = eventos.filter((e) => e.tipo === "trecho").map((e) => e.texto).join("");
  assert.match(texto, /^\[Simulado\]/);
  assert.match(texto, /<b>teste<\/b>/); // vai como texto; a página usa textContent
});

test("recusa pergunta vazia, longa, malformada ou fora de JSON", async (t) => {
  const porta = await subir(t);
  assert.equal((await perguntar(porta, { pergunta: "   " })).status, 400);
  assert.equal((await perguntar(porta, { pergunta: 5 })).status, 400);
  assert.equal((await perguntar(porta, { pergunta: "a".repeat(1001) })).status, 400);
  assert.equal((await perguntar(porta, { pergunta: "a".repeat(1000) })).status, 200);
  const semJson = await perguntar(porta, { pergunta: "oi" }, { "Content-Type": "text/plain" });
  assert.equal(semJson.status, 400);
  const quebrado = await pedir(porta, {
    metodo: "POST",
    caminho: "/api/perguntar",
    cabecalhos: { "Content-Type": "application/json" },
    corpo: "{",
  });
  assert.equal(quebrado.status, 400);
});

test("recusa Host e Origin de fora", async (t) => {
  const porta = await subir(t);
  const host = await perguntar(porta, { pergunta: "oi" }, { Host: "exemplo.com" });
  assert.equal(host.status, 403);
  const origem = await perguntar(porta, { pergunta: "oi" }, { Origin: "http://exemplo.com" });
  assert.equal(origem.status, 403);
  const local = await perguntar(
    porta,
    { pergunta: "oi" },
    { Host: `localhost:${porta}`, Origin: `http://localhost:${porta}` },
  );
  assert.equal(local.status, 200);
});

test("a 11ª pergunta da conversa é recusada", async (t) => {
  const porta = await subir(t);
  const [{ conversaId }] = linhas(await perguntar(porta, { pergunta: "1" }));
  for (let i = 2; i <= 10; i++) {
    const [inicio] = linhas(await perguntar(porta, { conversaId, pergunta: String(i) }));
    assert.equal(inicio.restantes, 10 - i);
  }
  assert.equal((await perguntar(porta, { conversaId, pergunta: "11" })).status, 429);
});

test("conversa desconhecida ou encerrada devolve 404", async (t) => {
  const porta = await subir(t);
  assert.equal((await perguntar(porta, { conversaId: "x", pergunta: "oi" })).status, 404);
  const [{ conversaId }] = linhas(await perguntar(porta, { pergunta: "oi" }));
  const apagar = await pedir(porta, { metodo: "DELETE", caminho: `/api/conversas/${conversaId}` });
  assert.equal(apagar.status, 204);
  assert.equal((await perguntar(porta, { conversaId, pergunta: "oi" })).status, 404);
});

test("recusa uma segunda resposta simultânea", async (t) => {
  let liberar;
  let comecou;
  const iniciada = new Promise((resolver) => (comecou = resolver));
  const porta = await subir(t, {
    assistente: {
      perguntar: () => {
        comecou();
        return new Promise((resolver) => (liberar = resolver));
      },
    },
  });
  const primeira = perguntar(porta, { pergunta: "1" });
  await iniciada;
  assert.equal((await perguntar(porta, { pergunta: "2" })).status, 409);
  liberar();
  assert.equal((await primeira).status, 200);
});

test("sem login devolve 503 com instruções", async (t) => {
  const porta = await subir(t, { assistente: { verificarLogin: async () => false } });
  const resposta = await perguntar(porta, { pergunta: "oi" });
  assert.equal(resposta.status, 503);
  assert.match(JSON.parse(resposta.texto).mensagem, /\/login/);
});

test("falha durante a resposta vira linha de erro sem detalhes técnicos", async (t) => {
  t.mock.method(console, "error", () => {});
  const porta = await subir(t, {
    assistente: {
      perguntar: async () => {
        throw new Error("detalhe interno");
      },
    },
  });
  const ultimo = linhas(await perguntar(porta, { pergunta: "oi" })).at(-1);
  assert.equal(ultimo.tipo, "erro");
  assert.doesNotMatch(ultimo.mensagem, /detalhe interno/);
});

test("respeita o tempo máximo por resposta", async (t) => {
  t.mock.method(console, "error", () => {});
  simulado.config.pausa = 20;
  t.after(() => (simulado.config.pausa = 0));
  const porta = await subir(t, { limites: { tempoMaximoResposta: 1 } });
  const ultimo = linhas(await perguntar(porta, { pergunta: "oi" })).at(-1);
  assert.match(ultimo.mensagem, /demorou demais/);
});

test("fechar a conexão cancela o pedido", async (t) => {
  let cancelar;
  const cancelado = new Promise((resolver) => (cancelar = resolver));
  const porta = await subir(t, {
    assistente: {
      criarSessao: async () => ({ abort: async () => cancelar() }),
      perguntar: () => cancelado,
    },
  });
  const controle = new AbortController();
  const resposta = await fetch(`http://127.0.0.1:${porta}/api/perguntar`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pergunta: "oi" }),
    signal: controle.signal,
  });
  await resposta.body.getReader().read(); // chegou a linha "inicio"
  controle.abort();
  await cancelado; // se não cancelar, o teste não termina e falha
});

test("conversa sem uso expira", async () => {
  const conversas = criarConversas(10);
  const { id } = conversas.criar({});
  assert.ok(conversas.obter(id));
  await new Promise((resolver) => setTimeout(resolver, 20));
  assert.equal(conversas.obter(id), undefined);
  assert.deepEqual(conversas.expiradas(), [id]);
});

test("escolhe a mensagem de erro certa", () => {
  assert.match(mensagemDeErro({ data: { errorType: "quota" } }), /cota/);
  assert.match(mensagemDeErro(new Error("Timeout after 60000ms")), /demorou/);
  assert.match(mensagemDeErro(new Error("qualquer")), /terminal/);
});
