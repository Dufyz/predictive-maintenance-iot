export type Amostra = { t: number; x: number; y: number; z: number };

export type Indicadores = {
  rms_x: number;
  rms_y: number;
  rms_z: number;
  rms_resultante: number;
  pico: number;
  curtose: number;
  freq_dominante: number;
};

const HISTERESE_CRUZAMENTO_G = 0.05;
const RMS_MAX_G = 50;
const CURTOSE_MIN = 1;
const CURTOSE_MAX = 50;

const arred = (v: number, casas: number) => {
  const f = 10 ** casas;
  return Math.round(v * f) / f;
};

function curtose(sinal: number[]) {
  const n = sinal.length;
  const m2 = sinal.reduce((s, x) => s + x * x, 0) / n;
  if (m2 < 1e-12) return 0;
  const m4 = sinal.reduce((s, x) => s + x ** 4, 0) / n;
  return m4 / (m2 * m2);
}

function frequenciaCruzamentos(sinal: number[], duracaoS: number) {
  let estado = 0;
  let cruzamentos = 0;
  for (const x of sinal) {
    let novo: number;
    if (x > HISTERESE_CRUZAMENTO_G) novo = 1;
    else if (x < -HISTERESE_CRUZAMENTO_G) novo = -1;
    else continue;
    if (estado && novo !== estado) cruzamentos++;
    estado = novo;
  }
  return duracaoS > 0 ? cruzamentos / (2 * duracaoS) : 0;
}

export function calcularIndicadores(amostras: Amostra[]): Indicadores {
  const n = amostras.length;
  const eixos = (['x', 'y', 'z'] as const).map((k) => {
    const media = amostras.reduce((s, a) => s + a[k], 0) / n;
    return amostras.map((a) => a[k] - media);
  });
  const rms = eixos.map((e) => Math.sqrt(e.reduce((s, x) => s + x * x, 0) / n));
  const [dx, dy, dz] = eixos;
  const rmsResultante = Math.sqrt(rms[0] ** 2 + rms[1] ** 2 + rms[2] ** 2);
  let pico = 0;
  for (let i = 0; i < n; i++) pico = Math.max(pico, Math.sqrt(dx[i] ** 2 + dy[i] ** 2 + dz[i] ** 2));
  const dominante = eixos[rms.indexOf(Math.max(...rms))];
  const duracao = amostras[n - 1].t - amostras[0].t;

  return {
    rms_x: arred(rms[0], 3),
    rms_y: arred(rms[1], 3),
    rms_z: arred(rms[2], 3),
    rms_resultante: arred(rmsResultante, 3),
    pico: arred(pico, 3),
    curtose: arred(curtose(dominante), 2),
    freq_dominante: arred(frequenciaCruzamentos(dominante, duracao), 1),
  };
}

export function validarVibracao(ind: Indicadores): string | null {
  if (ind.pico < ind.rms_resultante) return 'pico_menor_que_rms';
  if (ind.rms_resultante > RMS_MAX_G) return 'rms_fora_de_faixa';
  if (ind.curtose < CURTOSE_MIN || ind.curtose > CURTOSE_MAX) return 'curtose_fora_de_faixa';
  return null;
}

export const agoraIso = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

export type Identidade = { deviceId: string; entityId: string; bootId: number };

export function criarEvento(
  id: Identidade,
  seq: number,
  dados: Indicadores,
  motivo: string | null,
  temperaturaDe?: string | null,
) {
  return {
    schemaVersion: 1,
    eventId: `${id.deviceId}-${id.bootId}-${seq}`,
    eventType: 'medicao.vibracao',
    deviceId: id.deviceId,
    entityId: id.entityId,
    sequence: seq,
    eventTime: agoraIso(),
    quality: motivo ? 'INVALIDO' : 'VALIDO',
    motivo,
    data: dados,
    ...(temperaturaDe ? { temperaturaDe } : {}),
  };
}
