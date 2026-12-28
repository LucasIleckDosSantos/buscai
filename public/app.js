// Página do Buscaí. Todo texto é colocado com textContent, nunca como HTML.
const $ = (id) => document.getElementById(id);
const formulario = $("formulario");
const campo = $("pergunta");
const botaoEnviar = $("enviar");
const botaoNova = $("nova");
const conversa = $("conversa");
const aviso = $("aviso");
const contador = $("contador");

let conversaId = null;
let restantes = 0;
let maxPerguntas = 0;
let conectado = false;
let pedido = null; // AbortController da resposta em andamento

function mostrarAviso(texto) {
  aviso.textContent = texto;
  aviso.hidden = !texto;
}

function atualizar() {
  botaoEnviar.disabled = !conectado || pedido !== null || restantes <= 0 || !campo.value.trim();
  if (!maxPerguntas) return;
  contador.textContent =
    restantes > 0
      ? `Perguntas restantes: ${restantes} de ${maxPerguntas}`
      : "Limite de perguntas atingido. Comece uma nova conversa.";
}

function criarBloco(classe, texto) {
  const bloco = document.createElement("div");
  bloco.className = classe;
  bloco.textContent = texto;
  conversa.append(bloco);
  return bloco;
}

const rolarAteOFim = () => window.scrollTo(0, document.body.scrollHeight);

// Lê a resposta NDJSON e chama aoReceber para cada linha.
async function lerLinhas(resposta, aoReceber) {
  const leitor = resposta.body.pipeThrough(new TextDecoderStream()).getReader();
  let resto = "";
  while (true) {
    const { value, done } = await leitor.read();
    if (done) return;
    const linhas = (resto + value).split("\n");
    resto = linhas.pop(); // a última pode estar incompleta
    linhas.filter(Boolean).forEach((linha) => aoReceber(JSON.parse(linha)));
  }
}

async function enviarPergunta(pergunta) {
  const controle = new AbortController();
  pedido = controle;
  mostrarAviso("");
  document.body.classList.add("conversando");
  botaoNova.hidden = false;
  criarBloco("mensagem pergunta", pergunta);
  const bloco = criarBloco("mensagem resposta pensando", "Pensando...");
  campo.value = "";
  atualizar();
  rolarAteOFim();

  let recebeu = false;
  let terminou = false;
  const falhar = (mensagem) => {
    if (!recebeu) bloco.remove();
    criarBloco("erro", mensagem);
  };

  try {
    const resposta = await fetch("/api/perguntar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversaId: conversaId ?? undefined, pergunta }),
      signal: controle.signal,
    });

    if (!resposta.ok) {
      const { mensagem } = await resposta.json();
      if (resposta.status === 429) restantes = 0;
      if (resposta.status === 404) conversaId = null;
      campo.value = pergunta; // devolve o texto para tentar de novo
      falhar(mensagem);
      return;
    }

    await lerLinhas(resposta, (evento) => {
      if (evento.tipo === "inicio") {
        conversaId = evento.conversaId;
        restantes = evento.restantes;
        atualizar();
      } else if (evento.tipo === "trecho") {
        if (!recebeu) {
          recebeu = true;
          bloco.textContent = "";
          bloco.classList.remove("pensando");
        }
        bloco.textContent += evento.texto;
        rolarAteOFim();
      } else if (evento.tipo === "erro") {
        terminou = true;
        falhar(evento.mensagem);
      } else if (evento.tipo === "fim") {
        terminou = true;
        if (!recebeu) falhar("A resposta veio vazia. Tente reformular a pergunta.");
      }
    });
    if (!terminou) falhar("A resposta foi interrompida. Veja o terminal do Buscaí.");
  } catch {
    if (!controle.signal.aborted) falhar("Perdi a conexão com o Buscaí. Ele ainda está rodando?");
  } finally {
    // Depois de "Nova conversa", o pedido antigo não mexe mais na tela.
    if (pedido === controle) {
      pedido = null;
      atualizar();
      rolarAteOFim();
      campo.focus();
    }
  }
}

function novaConversa() {
  pedido?.abort();
  pedido = null;
  if (conversaId) {
    fetch(`/api/conversas/${encodeURIComponent(conversaId)}`, { method: "DELETE" }).catch(() => {});
  }
  conversaId = null;
  restantes = maxPerguntas;
  conversa.replaceChildren();
  campo.value = "";
  if (conectado) mostrarAviso("");
  document.body.classList.remove("conversando");
  botaoNova.hidden = true;
  atualizar();
  campo.focus();
}

formulario.addEventListener("submit", (evento) => {
  evento.preventDefault();
  if (!botaoEnviar.disabled) enviarPergunta(campo.value.trim());
});

// Enter envia; Shift+Enter quebra a linha.
campo.addEventListener("keydown", (evento) => {
  if (evento.key === "Enter" && !evento.shiftKey && !evento.isComposing) {
    evento.preventDefault();
    formulario.requestSubmit();
  }
});

campo.addEventListener("input", atualizar);
botaoNova.addEventListener("click", novaConversa);

// As sugestões só preenchem o campo, sem enviar.
document.querySelectorAll(".sugestoes button").forEach((botao) => {
  botao.addEventListener("click", () => {
    campo.value = botao.textContent;
    atualizar();
    campo.focus();
  });
});

// Consulta o estado do servidor (não gasta créditos).
try {
  const estado = await (await fetch("/api/estado")).json();
  conectado = estado.conectado;
  maxPerguntas = restantes = estado.maxPerguntas;
  campo.maxLength = estado.maxCaracteres;
  $("selo").hidden = !estado.simulado;
  if (!conectado) {
    mostrarAviso(
      "O Copilot não está conectado. No terminal, rode `copilot`, digite `/login` e reinicie o Buscaí.",
    );
  }
} catch {
  mostrarAviso("Não consegui falar com o servidor do Buscaí.");
}
atualizar();
