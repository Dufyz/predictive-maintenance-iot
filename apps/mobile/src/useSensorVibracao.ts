import AsyncStorage from '@react-native-async-storage/async-storage';
import { Accelerometer } from 'expo-sensors';
import { useEffect, useRef, useState } from 'react';
import { SENSOR, topicoSensor } from './config';
import { Amostra, calcularIndicadores, criarEvento, Identidade, Indicadores, validarVibracao } from './sensor';

const KEY_ID = 'pdm:sensorId';

export type Publicar = (topico: string, dados: object) => boolean;

const MAX_HISTORICO_RMS = 45;

export function useSensorVibracao(publicar: Publicar, temperaturaDe?: string | null) {
  const [disponivel, setDisponivel] = useState<boolean | null>(null);
  const [ativo, setAtivo] = useState(false);
  const [identidade, setIdentidade] = useState<Identidade | null>(null);
  const [ultimo, setUltimo] = useState<{ ind: Indicadores; motivo: string | null; amostras: number } | null>(null);
  const [enviados, setEnviados] = useState(0);
  const [naoEnviados, setNaoEnviados] = useState(0);
  const [historicoRms, setHistoricoRms] = useState<number[]>([]);
  const temperaturaDeRef = useRef(temperaturaDe);
  temperaturaDeRef.current = temperaturaDe;
  const publicarRef = useRef(publicar);
  publicarRef.current = publicar;
  const seq = useRef(0);

  useEffect(() => {
    Accelerometer.isAvailableAsync()
      .then(setDisponivel)
      .catch(() => setDisponivel(false));
    AsyncStorage.getItem(KEY_ID)
      .catch(() => null)
      .then((salvo) => {
        const sufixo = salvo ?? Math.random().toString(16).slice(2, 8);
        if (!salvo) AsyncStorage.setItem(KEY_ID, sufixo).catch(() => {});
        const nome = `celular-${sufixo}`;
        setIdentidade({ deviceId: nome, entityId: nome, bootId: Math.floor(Date.now() / 1000) });
      });
  }, []);

  useEffect(() => {
    if (!ativo || !identidade) return;
    let amostras: Amostra[] = [];
    Accelerometer.setUpdateInterval(SENSOR.intervaloMs);
    const sub = Accelerometer.addListener(({ x, y, z }) => amostras.push({ t: Date.now() / 1000, x, y, z }));

    const timer = setInterval(() => {
      const janela = amostras;
      amostras = [];
      if (janela.length < SENSOR.minAmostras) return;
      const ind = calcularIndicadores(janela);
      const motivo = validarVibracao(ind);
      setUltimo({ ind, motivo, amostras: janela.length });
      setHistoricoRms((h) => [...h, ind.rms_resultante].slice(-MAX_HISTORICO_RMS));
      seq.current += 1;
      const ev = criarEvento(identidade, seq.current, ind, motivo, temperaturaDeRef.current);
      if (publicarRef.current(topicoSensor(identidade.deviceId), ev)) setEnviados((n) => n + 1);
      else setNaoEnviados((n) => n + 1);
    }, SENSOR.janelaMs);

    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [ativo, identidade]);

  return { disponivel, ativo, setAtivo, identidade, ultimo, historicoRms, enviados, naoEnviados };
}

export type SensorVibracao = ReturnType<typeof useSensorVibracao>;
