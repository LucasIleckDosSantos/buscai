// Mesma interface de copilot.js, com respostas falsas. Não usa o SDK nem gasta créditos.
import { randomUUID } from "node:crypto";

// Pausa entre os pedaços, em milissegundos (os testes usam 0).
export const config = { pausa: 80 };

const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

export async function verificarLogin() {
  return true;
}

export async function criarSessao() {
  return {
    sessionId: randomUUID(),
    cancelada: false,
    async abort() {
      this.cancelada = true;
    },
  };
}

export async function perguntar(sessao, pergunta, aoReceber, tempoMaximo = 60_000) {
  const texto =
    "[Simulado] Esta é uma resposta de teste, entregue aos poucos.\n\n" +
    `Você perguntou: ${pergunta}\n` +
    "Nenhum crédito do Copilot foi usado.";
  const inicio = Date.now();
  sessao.cancelada = false;

  for (const pedaco of texto.match(/\S+\s*/g)) {
    await esperar(config.pausa);
    if (sessao.cancelada) throw new Error("Resposta cancelada.");
    if (Date.now() - inicio > tempoMaximo) throw new Error("Timeout na resposta simulada.");
    aoReceber(pedaco);
  }
}

export async function encerrarSessao() {}

export async function encerrarCliente() {}
