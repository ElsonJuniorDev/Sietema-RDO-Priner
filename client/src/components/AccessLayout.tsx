import type { ReactNode } from "react";

export function AccessLayout({ children }: { children: ReactNode }) {
  return (
    <main className="access-layout">
      <aside className="access-copy">
        <span className="eyebrow">Sistema de RDO Digital</span>
        <h1>RDO mais ágil,<br />processo mais seguro.</h1>
        <p>Emissão e acompanhamento de Registros Diários de Obra para Acesso por Cordas.</p>
      </aside>
      <section className="access-card">{children}</section>
    </main>
  );
}
