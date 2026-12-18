# Sistema de RDO - Priner

MVP do Sistema de Registro Diário de Obra Digital para a disciplina de Acesso por Cordas.

## Fluxo

Admin cadastra + convida → Emitente ativa conta → preenche RDO → rascunho ou emite (número definitivo + PDF) → Responsável N3 aprova ou devolve → se liberado, vai ao Planejamento → Planejamento lança Avanço/DHT → arquiva.

## Autenticação por convite

- Login com sessão protegida por cookie `HttpOnly`.
- Convite individual, de uso único e com expiração de 48 horas.
- Convites para Emitente vinculados somente a funcionários N2.
- Convites para Responsável vinculados somente a funcionários N3.
- Recuperação e redefinição de senha.
- Perfis de Administrador, Emitente, Responsável (N3) e Planejamento.
- Registro de eventos de segurança e ações de convite.

## Perfis

- **Administrador:** cadastros base e convites.
- **Emitente (N2):** cria, rascunha, emite e corrige RDOs devolvidos.
- **Responsável (N3):** revisa, libera para o Planejamento ou devolve com observações.
- **Planejamento:** lança Avanço/DHT e arquiva RDOs liberados.

## Estrutura

- `schema/001_init.sql`: schema PostgreSQL (fonte: `MODELO_DE_DADOS.md`).
- `schema/002_seed_admin.sql`: seed do primeiro Administrador.
- `schema/004_corrige_exclusao_linha_emitida.sql`: migração a aplicar em bancos já criados (corrige o DELETE de serviços e itens; já incluída no `001_init.sql` para bancos novos).
- `client/`: interface React com Vite. Regras de UX em `src/domain/rdoRegras.ts`.
- `server/`: API Express. As 4 regras recusam a requisicao com 4xx em `src/rdoValidacoes.js` + `src/rdoRoutes.js`.

A especificação funcional está em `ANALISE_DE_REQUISITOS.md`.  
O modelo de dados congelado está em `MODELO_DE_DADOS.md`.

## Preenchimento do RDO

- Administrador: `/admin` (AD01 resumo, AD02 usuários e convites, AD03 funcionários e cargos, AD04 áreas, fiscais, pacotes e vistos, log de segurança). API em `/api/admin/*`, restrita ao perfil Administrador pela sessão.
- Convites: o Administrador gera, reenvia e revoga convites (48 h, uso único, só o hash fica no banco). O link aparece uma única vez na tela para ser copiado; **não há envio de e-mail**. O convidado abre `/convite/<token>` (rota pública) para confirmar o nome e criar a senha (mínimo de 12 caracteres), e depois entra pelo login.
- Emitente: no detalhe do RDO em rascunho ou devolvido (`/rdos/:id`), formulário de cabeçalho, serviços/PTs, equipe e vínculos, itens executados e vistos. A API devolve `pendenciasEmissao` com o que ainda falta para emitir.
- Horários trafegam como `AAAA-MM-DDTHH:MM` no fuso `America/Sao_Paulo`.
- Testes de integração usam o schema oficial em PGlite (`server/src/testeBanco.js`), sem dados de demonstração.
