import { Router } from "express";
import {
  ESPEC_CABECALHO,
  ESPEC_EQUIPE,
  ESPEC_ITEM,
  ESPEC_SERVICO,
  MAX_LINHAS,
  TIPOS_RDO,
  TIPOS_VISTO,
  booleano,
  ehUuid,
  exigirValido,
  lerCampos,
  uuid,
} from "./campos.js";
import { HttpError } from "./httpErrors.js";
import { createLinhasStore } from "./rdoLinhas.js";
import {
  assertAlteracaoTipo,
  assertEditavel,
  assertNaoArquivado,
  assertProntoParaEmissao,
  assertRevisao,
} from "./rdoValidacoes.js";

const TIPOS = new Set(TIPOS_RDO);

function rota(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (e) {
      next(e);
    }
  };
}

async function exigir(store, id) {
  const rdo = await store.get(id);
  if (!rdo) throw new HttpError(404, "RDO_NAO_ENCONTRADO", "RDO nao encontrado.");
  return rdo;
}

// Visibilidade por perfil. Espelha filtroVisibilidade (SQL) em rdoLeitura.js.
function podeAcessar(rdo, user) {
  if (user.perfil === "ADMINISTRADOR") return true;
  if (user.perfil === "EMITENTE") return rdo.emitidoPorUsuarioId === user.id;
  if (user.perfil === "RESPONSAVEL") return rdo.responsavelLiderId === user.funcionarioId && rdo.status !== "RASCUNHO";
  if (user.perfil === "PLANEJAMENTO") return ["LIBERADO", "ARQUIVADO"].includes(rdo.status);
  return false;
}

function exigirAcesso(rdo, user) {
  if (!podeAcessar(rdo, user)) throw new HttpError(404, "RDO_NAO_ENCONTRADO", "RDO nao encontrado.");
}

// Criar, editar e emitir sao acoes do Emitente dono. O Administrador nao dispara transicoes de RDO
// (MODELO_DE_DADOS.md, secao 3). O dono e conferido de novo dentro da transacao de escrita.
function exigirEmitente(user) {
  if (user.perfil !== "EMITENTE") throw new HttpError(403, "PERMISSAO_NEGADA", "Somente o Emitente pode alterar o RDO.");
}

const ESPEC_NOVA_EQUIPE = { funcionarioId: uuid("Funcionário", true), ...ESPEC_EQUIPE };

function lerVinculos(corpo) {
  const lista = corpo?.servicos;
  if (!Array.isArray(lista) || lista.length > MAX_LINHAS) {
    throw new HttpError(422, "DADOS_INVALIDOS", "Informe a lista de serviços vinculados.");
  }
  return lista.map((item) => {
    const { valores, erros } = lerCampos(item, { servicoId: uuid("Serviço", true), emitentePt: booleano("Emitente da PT") });
    exigirValido(erros);
    return { servicoId: valores.servicoId, emitentePt: valores.emitentePt ?? false };
  });
}

export function createRdoRouter(store, pool) {
  const router = Router();
  const linhas = pool ? createLinhasStore(pool) : null;

  router.get(
    "/responsaveis",
    rota(async (_req, res) => {
      const q = await pool.query(
        "SELECT f.id,f.nome FROM funcionarios f JOIN usuarios u ON u.funcionario_id=f.id AND u.perfil='RESPONSAVEL' AND u.ativo=TRUE WHERE f.ativo=TRUE AND f.nivel_acesso='N3' ORDER BY f.nome"
      );
      res.json({ responsaveis: q.rows });
    })
  );

  // Listas de apoio para preencher o formulario. Somente cadastros ativos.
  router.get(
    "/opcoes",
    rota(async (req, res) => {
      exigirEmitente(req.usuario);
      const simples = (tabela) => pool.query(`SELECT id, nome FROM ${tabela} WHERE ativo = TRUE ORDER BY nome`);
      const [areas, fiscais, pacotes, funcionarios, responsaveis, vistos] = await Promise.all([
        simples("areas"),
        simples("fiscais"),
        simples("pacotes"),
        pool.query(
          `SELECT f.id, f.matricula, f.nome, c.nome AS cargo, f.nivel_acesso AS "nivelAcesso"
           FROM funcionarios f JOIN cargos c ON c.id = f.cargo_id
           WHERE f.ativo = TRUE AND f.nivel_acesso IN ('N1', 'N2') ORDER BY f.nome`
        ),
        pool.query(
          `SELECT f.id, f.nome FROM funcionarios f
           JOIN usuarios u ON u.funcionario_id = f.id AND u.perfil = 'RESPONSAVEL' AND u.ativo = TRUE
           WHERE f.ativo = TRUE AND f.nivel_acesso = 'N3' ORDER BY f.nome`
        ),
        pool.query(
          `SELECT id, nome_responsavel AS "nomeResponsavel", tipo_visto AS "tipoVisto"
           FROM vistos_cadastrados WHERE ativo = TRUE ORDER BY tipo_visto, nome_responsavel`
        ),
      ]);
      res.json({
        areas: areas.rows,
        fiscais: fiscais.rows,
        pacotes: pacotes.rows,
        funcionarios: funcionarios.rows,
        responsaveis: responsaveis.rows,
        vistos: vistos.rows,
      });
    })
  );

  router.get("/", rota(async (req, res) => res.json({ rdos: await store.list(req.usuario) })));

  router.post(
    "/",
    rota(async (req, res) => {
      exigirEmitente(req.usuario);
      const { tipo, responsavelLiderId } = req.body ?? {};
      if (!TIPOS.has(tipo) || !ehUuid(responsavelLiderId)) {
        throw new HttpError(422, "DADOS_INVALIDOS", "Informe tipo e responsável.");
      }
      res.status(201).json(await store.createDraft({ tipo, responsavelLiderId, userId: req.usuario.id }));
    })
  );

  router.get(
    "/:id",
    rota(async (req, res) => {
      const r = await exigir(store, req.params.id);
      exigirAcesso(r, req.usuario);
      res.json(r);
    })
  );

  router.post(
    "/:id/emitir",
    rota(async (req, res) => {
      const r = await exigir(store, req.params.id);
      exigirAcesso(r, req.usuario);
      exigirEmitente(req.usuario);
      assertNaoArquivado(r);
      assertProntoParaEmissao(r);
      return res.json(await store.emitir(r.id, new Date(), req.usuario.id));
    })
  );

  router.patch(
    "/:id",
    rota(async (req, res) => {
      const r = await exigir(store, req.params.id);
      exigirAcesso(r, req.usuario);
      exigirEmitente(req.usuario);
      assertNaoArquivado(r);
      const { valores, erros } = lerCampos(req.body, ESPEC_CABECALHO, { parcial: true });
      if ("tipo" in valores) assertAlteracaoTipo(r, valores.tipo);
      assertEditavel(r);
      exigirValido(erros);
      res.json(await store.atualizarCabecalho(r.id, valores, req.usuario.id));
    })
  );

  router.post(
    "/:id/revisar",
    rota(async (req, res) => {
      const r = await exigir(store, req.params.id);
      exigirAcesso(r, req.usuario);
      assertNaoArquivado(r);
      assertRevisao(r, req.usuario);
      const decisao = req.body?.decisao;
      if (!["APROVADO", "DEVOLVIDO"].includes(decisao)) throw new HttpError(422, "DECISAO_INVALIDA", "Decisão inválida.");
      const observacao = decisao === "DEVOLVIDO" ? (req.body?.observacao ?? "").trim() : null;
      if (decisao === "DEVOLVIDO" && !observacao) throw new HttpError(422, "OBSERVACAO_OBRIGATORIA", "Observação obrigatória.");
      Object.assign(
        r,
        decisao === "DEVOLVIDO"
          ? { status: "DEVOLVIDO", ultimaDevolucao: observacao, liberadoEm: null, liberadoPorUsuarioId: null }
          : { status: "LIBERADO", liberadoEm: new Date().toISOString(), liberadoPorUsuarioId: req.usuario.id }
      );
      r.atualizadoEm = new Date().toISOString();
      res.json(
        await store.save(r, {
          actorUserId: req.usuario.id,
          historyEvent: decisao === "APROVADO" ? "APROVADO_RESPONSAVEL" : "DEVOLVIDO_RESPONSAVEL",
          review: { decisao, observacao },
        })
      );
    })
  );

  router.patch(
    "/:id/planejamento",
    rota(async (req, res) => {
      if (req.usuario.perfil !== "PLANEJAMENTO" && req.usuario.perfil !== "ADMINISTRADOR") {
        throw new HttpError(403, "PERMISSAO_NEGADA", "Sem permissão.");
      }
      const r = await exigir(store, req.params.id);
      exigirAcesso(r, req.usuario);
      assertNaoArquivado(r);
      r.planejamento = { ...(r.planejamento ?? {}), ...(req.body ?? {}) };
      r.atualizadoEm = new Date().toISOString();
      const events = [];
      if ("lancadoAvanco" in (req.body ?? {})) events.push(req.body.lancadoAvanco ? "LANCADO_AVANCO" : "DESMARCADO_AVANCO");
      if ("lancadoDht" in (req.body ?? {})) events.push(req.body.lancadoDht ? "LANCADO_DHT" : "DESMARCADO_DHT");
      res.json(await store.save(r, { actorUserId: req.usuario.id, historyEvents: events.length ? events : ["ATUALIZADO"] }));
    })
  );

  router.post(
    "/:id/arquivar",
    rota(async (req, res) => {
      if (req.usuario.perfil !== "PLANEJAMENTO" && req.usuario.perfil !== "ADMINISTRADOR") {
        throw new HttpError(403, "PERMISSAO_NEGADA", "Sem permissão.");
      }
      const r = await exigir(store, req.params.id);
      exigirAcesso(r, req.usuario);
      assertNaoArquivado(r);
      if (r.status !== "LIBERADO") throw new HttpError(422, "ARQUIVAR_INVALIDO", "Somente RDO LIBERADO pode ser arquivado.");
      r.status = "ARQUIVADO";
      res.json(await store.save(r, { actorUserId: req.usuario.id, historyEvent: "ARQUIVADO" }));
    })
  );

  if (linhas) montarRotasDeLinhas(router, linhas);
  return router;
}

// Linhas do RDO: servicos, equipe, itens executados e vistos. Todas exigem o Emitente dono
// (conferido dentro da transacao) e retornam o RDO completo e atualizado.
function montarRotasDeLinhas(router, linhas) {
  const emitente = (req) => {
    exigirEmitente(req.usuario);
    return req.usuario.id;
  };
  const ler = (req, especificacao, opcoes) => {
    const { valores, erros } = lerCampos(req.body, especificacao, opcoes);
    exigirValido(erros);
    return valores;
  };

  router.post("/:id/servicos", rota(async (req, res) => {
    const userId = emitente(req);
    res.status(201).json(await linhas.adicionarServico(req.params.id, userId, ler(req, ESPEC_SERVICO)));
  }));
  router.patch("/:id/servicos/:servicoId", rota(async (req, res) => {
    const userId = emitente(req);
    res.json(await linhas.atualizarServico(req.params.id, userId, req.params.servicoId, ler(req, ESPEC_SERVICO, { parcial: true })));
  }));
  router.delete("/:id/servicos/:servicoId", rota(async (req, res) => {
    res.json(await linhas.excluirServico(req.params.id, emitente(req), req.params.servicoId));
  }));

  router.post("/:id/equipe", rota(async (req, res) => {
    const userId = emitente(req);
    const { funcionarioId, ...horarios } = ler(req, ESPEC_NOVA_EQUIPE);
    res.status(201).json(await linhas.adicionarEquipe(req.params.id, userId, funcionarioId, horarios));
  }));
  router.patch("/:id/equipe/:equipeId", rota(async (req, res) => {
    const userId = emitente(req);
    res.json(await linhas.atualizarEquipe(req.params.id, userId, req.params.equipeId, ler(req, ESPEC_EQUIPE, { parcial: true })));
  }));
  router.delete("/:id/equipe/:equipeId", rota(async (req, res) => {
    res.json(await linhas.excluirEquipe(req.params.id, emitente(req), req.params.equipeId));
  }));
  router.put("/:id/equipe/:equipeId/servicos", rota(async (req, res) => {
    const userId = emitente(req);
    res.json(await linhas.definirVinculos(req.params.id, userId, req.params.equipeId, lerVinculos(req.body)));
  }));

  router.post("/:id/itens", rota(async (req, res) => {
    const userId = emitente(req);
    res.status(201).json(await linhas.adicionarItem(req.params.id, userId, ler(req, ESPEC_ITEM)));
  }));
  router.patch("/:id/itens/:itemId", rota(async (req, res) => {
    const userId = emitente(req);
    res.json(await linhas.atualizarItem(req.params.id, userId, req.params.itemId, ler(req, ESPEC_ITEM, { parcial: true })));
  }));
  router.delete("/:id/itens/:itemId", rota(async (req, res) => {
    res.json(await linhas.excluirItem(req.params.id, emitente(req), req.params.itemId));
  }));

  router.put("/:id/vistos", rota(async (req, res) => {
    const userId = emitente(req);
    const { vistoCadastradoId } = ler(req, { vistoCadastradoId: uuid("Visto", true) });
    res.json(await linhas.definirVisto(req.params.id, userId, vistoCadastradoId));
  }));
  router.delete("/:id/vistos/:tipo", rota(async (req, res) => {
    const userId = emitente(req);
    if (!TIPOS_VISTO.includes(req.params.tipo)) throw new HttpError(422, "DADOS_INVALIDOS", "Tipo de visto inválido.");
    res.json(await linhas.removerVisto(req.params.id, userId, req.params.tipo));
  }));
}
