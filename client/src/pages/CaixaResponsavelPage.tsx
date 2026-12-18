import { CaixaResponsavel } from "../components/CaixaResponsavel";
import type { RdoResumo, UsuarioAtual } from "../domain/rdo";

interface CaixaResponsavelPageProps {
  usuario: UsuarioAtual;
  rdos: RdoResumo[];
  onAbrir?: (rdoId: string) => void;
}

export function CaixaResponsavelPage({ usuario, rdos, onAbrir }: CaixaResponsavelPageProps) {
  return <CaixaResponsavel usuario={usuario} rdos={rdos} onAbrir={onAbrir} />;
}
