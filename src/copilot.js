// Única parte do projeto que conhece o SDK do Copilot.
// O acesso usa o login já feito no Copilot CLI: não há token no projeto.
import { CopilotClient } from "@github/copilot-sdk";

const client = new CopilotClient();
let inicio; // guarda a partida para não iniciar o CLI duas vezes

function iniciar() {
  inicio ??= client.start().catch((erro) => {
    inicio = undefined;
    throw erro;
  });
  return inicio;
}

export async function verificarLogin() {
  await iniciar();
  const status = await client.getAuthStatus();
  return status.isAuthenticated;
}

export async function criarSessao() {
  await iniciar();
  return client.createSession({
    model: "auto",
    streaming: true,
    availableTools: [], // o chatbot só conversa, sem acessar arquivos
    skipCustomInstructions: true, // não envia arquivos de instruções ao Copilot
    infiniteSessions: { enabled: false },
    memory: { enabled: false },
    systemMessage: {
      mode: "replace",
      content:
        "Você é o Buscaí, um assistente que responde em português do Brasil, " +
        "de forma objetiva. Se não souber algo, diga que não sabe. " +
        "Escreva em texto simples, sem Markdown: não use asteriscos, crases nem #.",
    },
  });
}

// Envia uma pergunta e chama aoReceber(texto) a cada pedaço da resposta.
export async function perguntar(sessao, pergunta, aoReceber, tempoMaximo = 60_000) {
  let recebeuTrecho = false;
  const parar = sessao.on("assistant.message_delta", (evento) => {
    recebeuTrecho = true;
    aoReceber(evento.data.deltaContent);
  });
  try {
    const final = await sessao.sendAndWait({ prompt: pergunta }, tempoMaximo);
    if (!recebeuTrecho && final) aoReceber(final.data.content);
  } catch (erro) {
    await sessao.abort().catch(() => {}); // o tempo limite sozinho não cancela o consumo
    throw erro;
  } finally {
    parar();
  }
}

export async function encerrarSessao(sessao) {
  await sessao.disconnect();
  await client.deleteSession(sessao.sessionId);
}

export async function encerrarCliente() {
  await client.stop();
}
