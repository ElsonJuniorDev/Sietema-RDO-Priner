import { ROTULOS_TIPO, type RdoCompleto } from "../domain/rdo";

const valor = (v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? "—" : String(v));
const hora = (v: string | null) => (v ? v.replace("T", " ") : "—");

/** Leitura completa do RDO para quem nao pode editar (N3, Planejamento, Administrador, RDO emitido). */
export function ResumoRdo({ rdo }: { rdo: RdoCompleto }) {
  return (
    <section className="panel wide resumo" data-testid="resumo-rdo">
      <h2>Dados do RDO</h2>
      {rdo.status === "DEVOLVIDO" && rdo.ultimaDevolucao && <p className="message" role="status">Devolvido pelo responsável: {rdo.ultimaDevolucao}</p>}
      <dl className="resumo-grid">
        <div><dt>Tipo</dt><dd>{ROTULOS_TIPO[rdo.tipo]}</dd></div>
        <div><dt>Data</dt><dd>{valor(rdo.dataServico)}</dd></div>
        <div><dt>Turno</dt><dd>{valor(rdo.turno)}</dd></div>
        <div><dt>Início</dt><dd>{hora(rdo.inicioServicoEm)}</dd></div>
        <div><dt>Término</dt><dd>{hora(rdo.fimServicoEm)}</dd></div>
        <div><dt>Clima (manhã / tarde / noite)</dt><dd>{valor(rdo.climaManha)} / {valor(rdo.climaTarde)} / {valor(rdo.climaNoite)}</dd></div>
        <div><dt>Área</dt><dd>{valor(rdo.areaNome)}</dd></div>
        <div><dt>Fiscal</dt><dd>{valor(rdo.fiscalNome)}</dd></div>
        <div><dt>Pacote</dt><dd>{valor(rdo.pacoteNome)}</dd></div>
        <div><dt>Responsável N3</dt><dd>{valor(rdo.responsavelLiderNome)}</dd></div>
      </dl>
      <h3>Serviços</h3>
      <div className="tabela-rolagem"><table><thead><tr><th>Item</th><th>REC</th><th>TAG</th><th>PT</th><th>Solicitação</th><th>Liberação</th><th>Encerramento</th><th>Efetivo</th></tr></thead>
        <tbody>{rdo.servicos.map((s) => <tr key={s.id}><td>{s.numeroItem}</td><td>{valor(s.rec)}</td><td>{valor(s.tag)}</td><td>{valor(s.numeroPt)}</td><td>{hora(s.ptSolicitadaEm)}</td><td>{hora(s.ptLiberadaEm)}</td><td>{hora(s.ptEncerradaEm)}</td><td>{s.efetivo}</td></tr>)}</tbody></table></div>
      <h3>Efetivo</h3>
      <div className="tabela-rolagem"><table><thead><tr><th>Matrícula</th><th>Nome</th><th>Função</th><th>Nível</th><th>Entrada</th><th>Saída</th><th>Serviços</th></tr></thead>
        <tbody>{rdo.equipe.map((e) => <tr key={e.id}><td>{e.matricula}</td><td>{e.nome}</td><td>{e.cargo}</td><td>{e.nivelAcesso}</td><td>{hora(e.entradaEm)}</td><td>{hora(e.saidaEm)}</td>
          <td>{e.servicos.map((v) => rdo.servicos.find((s) => s.id === v.servicoId)?.numeroItem + (v.emitentePt ? " (PT)" : "")).join(", ") || "—"}</td></tr>)}</tbody></table></div>
      <h3>Itens executados</h3>
      {rdo.itens.length === 0 ? <p className="muted">Nenhum item executado.</p> : (
        <div className="tabela-rolagem"><table><thead><tr><th>Item</th><th>Equipamento</th><th>CML</th><th>Situação</th><th>Escopo</th><th>Abrangência</th></tr></thead>
          <tbody>{rdo.itens.map((i) => <tr key={i.id}><td>{i.numeroItem}</td><td>{i.identificacaoEquipamento}</td><td>{valor(i.cml)}</td><td>{valor(i.situacao)}</td><td>{valor(i.escopoInicial)}</td><td>{valor(i.abrangencia)}</td></tr>)}</tbody></table></div>
      )}
      <h3>Vistos</h3>
      <p>{rdo.vistos.length ? rdo.vistos.map((v) => `${v.tipoVisto}: ${v.nomeResponsavel}`).join(" · ") : "—"}</p>
      <h3>Observações</h3>
      <p><strong>Priner:</strong> {valor(rdo.observacaoPriner)}</p>
      <p><strong>Fiscalização:</strong> {valor(rdo.observacaoFiscalizacao)}</p>
    </section>
  );
}
