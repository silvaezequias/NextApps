// Organização e catálogo iniciais. Os apps nascem sem versão publicada e só
// aparecem no launcher depois que o administrador publica uma versão (ou link).
export const SEED_ORG = { name: 'Magistral Prime Fórmulas', slug: 'magistral-prime-formulas' };

const TI = 'Suporte e TI';
const INV = 'Inventário e equipamentos';
const CAM = 'Câmeras e segurança';
const ADM = 'Administrativo e operação';

// Apps da categoria de TI começam restritos ao grupo TI.
export const SEED_GROUP = 'TI';
export const SEED_RESTRICTED_CATEGORY = TI;

export const SEED_APPS = [
  [TI, 'Prime Help', 'Aplicativo de suporte da empresa.'],
  [TI, 'ConnectPrime', 'Rastreamento e bloqueio de sites na rede da empresa.'],
  [TI, 'Acessos', 'Painel central dos dispositivos e das contas conectadas em cada um.'],
  [TI, 'Gerenciador de impressoras', 'Instalação e gestão das impressoras da rede.'],
  [TI, 'Gerenciador de senhas', 'Cofre de senhas com painel de administração.'],
  [TI, 'Acesso Remoto FCerta', 'Acesso remoto ao sistema FCerta.'],
  [TI, 'Copiar AnyDesk', 'Copia IDs do AnyDesk recebidos em mensagens e fotos.'],
  [TI, 'Integração VoIP / MicroSIP', 'Ferramentas de telefonia VoIP com o MicroSIP.'],
  [TI, 'Configuração do Windows Server', 'Scripts e ferramentas do servidor.'],
  [INV, 'Gestão de equipamentos', 'Cadastro de equipamentos com etiquetas e histórico.'],
  [INV, 'Periféricos por localização', 'Inventário de periféricos por setor.'],
  [INV, 'Gestor de celulares', 'Controle dos celulares da empresa.'],
  [CAM, 'Câmeras Intelbras', 'Aplicação leve para ver as câmeras.'],
  [CAM, 'Conversor DAV para MP4', 'Converte gravações .dav das câmeras para .mp4.'],
  [ADM, 'Gerador de recibos', 'Geração automática de recibos.'],
  [ADM, 'Servidor de comprovantes', 'Painel de gerenciamento dos comprovantes.'],
  [ADM, 'Prime Cadastro', 'Sistema de cadastro da empresa.'],
  [ADM, 'Prime Visita', 'Sistema de visitas.'],
  [ADM, 'PDF para Excel', 'Converte relatórios em PDF para planilhas com filtros.'],
  [ADM, 'Organizador de planilhas', 'Organiza planilhas por categoria.'],
  [ADM, 'Categorização do WhatsApp', 'Organiza as conversas do WhatsApp Web por categoria.'],
  [ADM, 'Ferramentas legadas', 'Ferramentas antigas em análise para migração.'],
];
