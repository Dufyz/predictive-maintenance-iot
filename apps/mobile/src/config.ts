export const DECISAO_META: Record<string, { label: string; cor: string; curto: string }> = {
  NORMAL: { label: 'Normal', cor: '#2f9e6b', curto: 'Normal' },
  ATENCAO: { label: 'Atenção', cor: '#d08a12', curto: 'Atenção' },
  CRITICO: { label: 'Crítico', cor: '#d64545', curto: 'Crítico' },
  SEM_COMUNICACAO: { label: 'Sem sinal', cor: '#c0612b', curto: 'Sem sinal' },
  DADOS_INSUFICIENTES: { label: 'Baseline', cor: '#5b7bb5', curto: 'Baseline' },
  NAO_AVALIAVEL: { label: 'Desligada', cor: '#8a8f98', curto: 'Desligada' },
  MANUTENCAO: { label: 'Em manutenção', cor: '#7c6bb8', curto: 'Manutenção' },
};

export const MAX_PONTOS = 90;
export const MAX_HISTORICO = 8;
export const LIMITE_DESATUALIZADO_MS = 8000;
export const TOPICO = 'consumer/+/decisao';

export type AcaoManutencao = 'INICIAR_MANUTENCAO' | 'ENCERRAR_MANUTENCAO';
export const topicoComando = (entityId: string) => `app/${entityId}/comando`;
export const ESPERA_COMANDO_MS = 8000;

export const SENSOR = {
  intervaloMs: 10,
  janelaMs: 2000,
  minAmostras: 40,
};
export const topicoSensor = (deviceId: string) => `pdm/mobile/${deviceId}/medicao/vibracao`;

export type Settings = { host: string; porta: string; usuario: string; senha: string };

export const DEFAULT_SETTINGS: Settings = {
  host: '192.168.1.241',
  porta: '9001',
  usuario: 'mobile',
  senha: 'mobile123',
};

export type Decisao = {
  entityId: string;
  decisao: string;
  timestamp: string;
  rmsNorm?: number;
  curtoseMax?: number;
  deltaT?: number;
};

export type Ponto = { hora: string; rms: number | null; temp: number | null };
export type Ativo = {
  entityId: string;
  atual: Decisao;
  recebidoEm: number;
  pontos: Ponto[];
  historico: { hora: string; decisao: string }[];
};
