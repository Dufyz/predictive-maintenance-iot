import { DECISAO_META, DEFAULT_SETTINGS, TOPICO, topicoComando, topicoSensor } from '../src/config';

test('toda decisão tem rótulo e cor hexadecimal', () => {
  for (const k of ['NORMAL', 'ATENCAO', 'CRITICO', 'SEM_COMUNICACAO', 'DADOS_INSUFICIENTES', 'NAO_AVALIAVEL', 'MANUTENCAO']) {
    expect(DECISAO_META[k].label).toBeTruthy();
    expect(DECISAO_META[k].cor).toMatch(/^#[0-9a-f]{6}$/i);
  }
});

test('tópico e configurações padrão batem com o consumer/broker', () => {
  expect(TOPICO).toBe('consumer/+/decisao');
  expect(DEFAULT_SETTINGS.porta).toBe('9001');
});

test('tópicos do canal de volta batem com a ACL do usuário mobile', () => {
  expect(topicoComando('motor-1')).toBe('app/motor-1/comando');
  expect(topicoSensor('celular-ab')).toBe('pdm/mobile/celular-ab/medicao/vibracao');
  expect(DEFAULT_SETTINGS.usuario).toBe('mobile');
});
