// Servidor do Buscaí: rotas, validação e limites.
import express from "express";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { criarConversas } from "./src/conversas.js";

export const LIMITES = {
  maxCaracteres: 1000,
  maxPerguntas: 10,
  tempoMaximoResposta: 60_000,
  tempoSemUso: 30 * 60_000,
};

const MENSAGENS = {
  semLogin:
    "O Copilot não está conectado. No terminal, rode `copilot`, digite `/login` e reinicie o Buscaí.",
  demorou: "A resposta demorou demais. Tente uma pergunta mais curta.",
  semCota: "Sua cota do Copilot acabou. Confira em github.com/settings/copilot.",
  generica: "Não consegui responder agora. Veja os detalhes no terminal.",
};

export function mensagemDeErro(erro) {
  if (erro?.data?.errorType === "quota") return MENSAGENS.semCota;
  if (/timeout/i.test(erro?.message)) return MENSAGENS.demorou;
  return MENSAGENS.generica;
}

// "assistente" é o módulo copilot.js ou simulado.js.
export function criarApp({ assistente, simulado = false, limites = LIMITES }) {
  const app = express();
  const conversas = criarConversas(limites.tempoSemUso);
  let respondendo = false; // só uma resposta por vez no servidor inteiro

  async function conectado() {
    try {
      return await assistente.verificarLogin();
    } catch (erro) {
      console.error("Falha ao verificar o login:", erro);
      return false;
    }
  }

  async function encerrarConversa(id) {
    const conversa = conversas.remover(id);
    if (!conversa) return;
    try {
      if (conversa.ocupada) await conversa.sessao.abort();
      await assistente.encerrarSessao(conversa.sessao);
    } catch (erro) {
      console.error("Falha ao encerrar a conversa:", erro);
    }
  }

  const faxina = setInterval(() => conversas.expiradas().forEach(encerrarConversa), 60_000);
  faxina.unref(); // não impede o programa de terminar

  app.disable("x-powered-by");

  // Impede que outro site aberto no navegador use o servidor e gaste a cota.
  app.use((req, res, next) => {
    const porta = req.socket.localPort;
    const { host, origin } = req.headers;
    const hostValido = host === `localhost:${porta}` || host === `127.0.0.1:${porta}`;
    if (!hostValido || (origin !== undefined && origin !== `http://${host}`)) {
      return res.status(403).json({ mensagem: "Origem não permitida." });
    }
    res.set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'");
    res.set("X-Content-Type-Options", "nosniff");
    next();
  });

  app.use(express.static(fileURLToPath(new URL("./public", import.meta.url))));
  app.use(express.json({ limit: "10kb" }));

  app.get("/api/estado", async (req, res) => {
    res.json({
      simulado,
      conectado: await conectado(),
      maxCaracteres: limites.maxCaracteres,
      maxPerguntas: limites.maxPerguntas,
    });
  });

  app.post("/api/perguntar", async (req, res) => {
    const recusar = (codigo, mensagem) => res.status(codigo).json({ mensagem });

    if (!req.is("application/json")) return recusar(400, "Envie a pergunta em JSON.");
    const { conversaId, pergunta } = req.body ?? {};
    const texto = typeof pergunta === "string" ? pergunta.trim() : "";
    if (!texto) return recusar(400, "Digite uma pergunta.");
    if (texto.length > limites.maxCaracteres) {
      return recusar(400, `A pergunta passa de ${limites.maxCaracteres} caracteres.`);
    }
    if (respondendo) return recusar(409, "Aguarde a resposta atual terminar.");

    let conversa;
    if (conversaId) {
      conversa = conversas.obter(conversaId);
      if (!conversa) return recusar(404, "Conversa não encontrada ou expirada. Comece uma nova.");
      if (conversa.perguntas >= limites.maxPerguntas) {
        return recusar(429, "Esta conversa chegou ao limite de perguntas. Comece uma nova.");
      }
    }

    respondendo = true; // marcado antes de qualquer espera
    let fechou = false;
    res.on("close", () => {
      if (res.writableFinished) return;
      fechou = true; // a pessoa fechou a página: cancela o pedido
      conversa?.sessao.abort().catch(() => {});
    });
    const enviar = (objeto) => {
      if (!fechou) res.write(JSON.stringify(objeto) + "\n");
    };

    try {
      if (!(await conectado())) return recusar(503, MENSAGENS.semLogin);
      conversa ??= conversas.criar(await assistente.criarSessao());
      if (fechou) return;

      conversa.ocupada = true;
      conversa.perguntas += 1;
      res.set("Content-Type", "application/x-ndjson; charset=utf-8");
      res.set("Cache-Control", "no-store");
      enviar({
        tipo: "inicio",
        conversaId: conversa.id,
        restantes: limites.maxPerguntas - conversa.perguntas,
      });
      await assistente.perguntar(
        conversa.sessao,
        texto,
        (trecho) => enviar({ tipo: "trecho", texto: trecho }),
        limites.tempoMaximoResposta,
      );
      enviar({ tipo: "fim" });
      res.end();
    } catch (erro) {
      if (fechou) return;
      console.error("Falha ao responder:", erro);
      if (!res.headersSent) return recusar(500, mensagemDeErro(erro));
      enviar({ tipo: "erro", mensagem: mensagemDeErro(erro) });
      res.end();
    } finally {
      respondendo = false;
      if (conversa) {
        conversa.ocupada = false;
        conversa.ultimoUso = Date.now();
      }
    }
  });

  app.delete("/api/conversas/:id", async (req, res) => {
    await encerrarConversa(req.params.id);
    res.status(204).end();
  });

  // Erros de leitura do corpo (JSON malformado ou grande demais).
  app.use((erro, req, res, next) => {
    console.error("Pedido inválido:", erro.message);
    res.status(400).json({ mensagem: "Não consegui ler o pedido." });
  });

  app.locals.encerrar = async () => {
    clearInterval(faxina);
    await Promise.all(conversas.ids().map(encerrarConversa));
    await assistente.encerrarCliente();
  };

  return app;
}

async function principal() {
  const simulado = process.argv.includes("--simulado");
  // O SDK só é importado no modo real, e o modo real nunca cai para o simulado.
  const assistente = await import(simulado ? "./src/simulado.js" : "./src/copilot.js");
  const porta = Number(process.env.PORT) || 3000;
  const app = criarApp({ assistente, simulado });

  const servidor = app.listen(porta, "127.0.0.1", (erro) => {
    if (erro) {
      console.error(`Não consegui abrir a porta ${porta}:`, erro.message);
      process.exit(1);
    }
    console.log(`Buscaí em http://localhost:${porta}${simulado ? " (modo simulado)" : ""}`);
  });

  const sair = async () => {
    servidor.close();
    setTimeout(() => process.exit(1), 5000).unref(); // garantia se o encerramento travar
    try {
      await app.locals.encerrar();
    } catch (erro) {
      console.error("Falha ao encerrar:", erro);
    }
    process.exit(0);
  };
  process.once("SIGINT", sair);
  process.once("SIGTERM", sair);
}

// Só inicia o servidor quando o arquivo é executado direto (os testes apenas importam).
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await principal();
}
