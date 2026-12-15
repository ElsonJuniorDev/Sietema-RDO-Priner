import { DetalheRdo } from "../components/DetalheRdo";
import type { Rdo, RdoTipo, UsuarioAtual } from "../domain/rdo";
import { podeRevisar } from "../domain/rdoRegras";
interface Props {rdo:Rdo;usuario:UsuarioAtual;onEmitir?:()=>void;onAprovar?:()=>void;onDevolver?:()=>void;onArquivar?:()=>void;onTipoChange?:(tipo:RdoTipo)=>void;}
export function DetalheRdoPage({rdo,usuario,...actions}:Props){if(usuario.perfil==="RESPONSAVEL"&&rdo.status==="AGUARDANDO_RESPONSAVEL"&&!podeRevisar(rdo,usuario))return <p data-testid="rdo-indisponivel">RDO nao disponivel para revisao.</p>;return <DetalheRdo rdo={rdo} usuario={usuario} {...actions}/>;}
