import { agoraIso, Amostra, calcularIndicadores, criarEvento, validarVibracao } from '../src/sensor';

function sinalDeReferencia(): Amostra[] {
  const am: Amostra[] = [];
  for (let i = 0; i < 200; i++) {
    const t = i * 0.01;
    const s = 0.8 * Math.sin(2 * Math.PI * 29.6 * t);
    const imp = i % 50 === 7 ? 3.0 : 0.0;
    am.push({ t, x: 0.01 * (i % 5) + s, y: -0.3 * s + imp, z: 1.0 + 0.1 * s });
  }
  return am;
}

test('indicadores batem com o algoritmo do ESP32 (publisher/sensores.py)', () => {
  expect(calcularIndicadores(sinalDeReferencia())).toEqual({
    rms_x: 0.565, rms_y: 0.461, rms_z: 0.056, rms_resultante: 0.731, pico: 3.23, curtose: 1.51, freq_dominante: 29.4,
  });
});

test('celular parado: gravidade removida e RMS perto de zero', () => {
  const am = Array.from({ length: 100 }, (_, i) => ({ t: i * 0.01, x: 0, y: 0, z: 1 + (i % 2 ? 0.002 : -0.002) }));
  const ind = calcularIndicadores(am);
  expect(ind.rms_resultante).toBeCloseTo(0.002, 3);
  expect(ind.freq_dominante).toBe(0);
});

test('validação igual à do nó', () => {
  const ok = calcularIndicadores(sinalDeReferencia());
  expect(validarVibracao(ok)).toBeNull();
  expect(validarVibracao({ ...ok, pico: 0.1 })).toBe('pico_menor_que_rms');
  expect(validarVibracao({ ...ok, rms_resultante: 60, pico: 70 })).toBe('rms_fora_de_faixa');
  expect(validarVibracao({ ...ok, curtose: 0 })).toBe('curtose_fora_de_faixa');
});

test('evento segue o contrato v1 e o formato de data do consumer', () => {
  const ind = calcularIndicadores(sinalDeReferencia());
  const ev = criarEvento({ deviceId: 'celular-ab', entityId: 'celular-ab', bootId: 77 }, 3, ind, null);
  expect(ev).toMatchObject({
    schemaVersion: 1, eventId: 'celular-ab-77-3', eventType: 'medicao.vibracao', deviceId: 'celular-ab',
    entityId: 'celular-ab', sequence: 3, quality: 'VALIDO', motivo: null, data: ind,
  });
  expect(ev.eventTime).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  expect(criarEvento({ deviceId: 'd', entityId: 'e', bootId: 1 }, 1, ind, 'x').quality).toBe('INVALIDO');
  expect(agoraIso(new Date('2026-01-01T12:00:00.123Z'))).toBe('2026-01-01T12:00:00Z');
});

test('evento informa a máquina em que o celular está apoiado só quando há uma', () => {
  const ind = calcularIndicadores(sinalDeReferencia());
  const id = { deviceId: 'c', entityId: 'c', bootId: 1 };
  expect(criarEvento(id, 1, ind, null, 'motor-linha3-02').temperaturaDe).toBe('motor-linha3-02');
  expect(criarEvento(id, 1, ind, null, null)).not.toHaveProperty('temperaturaDe');
  expect(criarEvento(id, 1, ind, null)).not.toHaveProperty('temperaturaDe');
});
