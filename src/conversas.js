// Conversas guardadas só em memória: ao reiniciar o servidor, tudo é apagado.
import { randomUUID } from "node:crypto";

export function criarConversas(tempoSemUso) {
  const mapa = new Map();

  const expirou = (conversa) =>
    !conversa.ocupada && Date.now() - conversa.ultimoUso >= tempoSemUso;

  return {
    criar(sessao) {
      const conversa = {
        id: randomUUID(),
        sessao,
        perguntas: 0,
        ocupada: false,
        ultimoUso: Date.now(),
      };
      mapa.set(conversa.id, conversa);
      return conversa;
    },

    // Devolve undefined se a conversa não existe ou já passou do prazo.
    obter(id) {
      const conversa = mapa.get(id);
      return conversa && !expirou(conversa) ? conversa : undefined;
    },

    // Retira a conversa e a devolve, para quem chamou encerrar a sessão.
    remover(id) {
      const conversa = mapa.get(id);
      mapa.delete(id);
      return conversa;
    },

    expiradas() {
      return [...mapa.values()].filter(expirou).map((conversa) => conversa.id);
    },

    ids() {
      return [...mapa.keys()];
    },
  };
}
