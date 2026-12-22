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
  [TI, 'Acesso Remoto FCerta', 'Acesso remoto ao sistema FCerta.'],
  [TI, 'PrimePhone', 'Telefonia da empresa.'],
  [TI, 'Configuração do Windows Server', 'Scripts e ferramentas do servidor.'],
  [INV, 'Gestão de equipamentos', 'Cadastro de equipamentos com etiquetas e histórico.'],
  [INV, 'Periféricos por localização', 'Inventário de periféricos por setor.'],
  [INV, 'Gestor de celulares', 'Controle dos celulares da empresa.'],
  [CAM, 'Conversor DAV para MP4', 'Converte gravações .dav das câmeras para .mp4.'],
  [ADM, 'Gerador de recibos', 'Geração automática de recibos.'],
  [ADM, 'Prime Cadastro', 'Sistema de cadastro da empresa.'],
  [ADM, 'Prime Visita', 'Sistema de visitas.'],
];
