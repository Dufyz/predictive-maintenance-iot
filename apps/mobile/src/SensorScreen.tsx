import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { DECISAO_META } from './config';
import { Grafico } from './Grafico';
import { mono, Palette, radius, useTheme } from './theme';
import { SensorVibracao } from './useSensorVibracao';

type Props = {
  sensor: SensorVibracao;
  online: boolean;
  decisao?: string;
  deltaT?: number;
  maquina?: string | null;
};

export function SensorScreen({ sensor, online, decisao, deltaT, maquina }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { disponivel, ativo, setAtivo, identidade, ultimo, historicoRms, enviados, naoEnviados } = sensor;
  const meta = decisao ? DECISAO_META[decisao] : undefined;
  const ind = ultimo?.ind;
  const fmt = (v: number | undefined, suf = '') => (typeof v === 'number' ? `${v}${suf}` : '—');

  if (disponivel === false) {
    return (
      <View style={styles.painel}>
        <Text style={styles.titulo}>Acelerômetro indisponível</Text>
        <Text style={styles.hint}>Este aparelho (ou o simulador) não oferece acelerômetro. Use um celular real com o Expo Go.</Text>
      </View>
    );
  }

  return (
    <View style={{ gap: 12 }}>
      <View style={styles.painel}>
        <View style={styles.linha}>
          <Text style={styles.nome}>{identidade?.entityId ?? '…'}</Text>
          {meta && (
            <View style={styles.estado}>
              <View style={[styles.quadrado, { backgroundColor: meta.cor }]} />
              <Text style={[styles.estadoTxt, { color: meta.cor }]}>{meta.curto}</Text>
            </View>
          )}
        </View>
        <Text style={styles.hint}>
          Acelerômetro do celular como nó de vibração: a cada 2 s calcula RMS, pico, curtose e frequência e publica no broker.
          A temperatura vem do DS18B20 do ESP32{maquina ? ` (${maquina})` : ''}.
        </Text>
        <Pressable
          accessibilityRole="button"
          disabled={!identidade}
          onPress={() => setAtivo(!ativo)}
          style={({ pressed }) => [styles.btn, ativo && styles.btnParar, pressed && { opacity: 0.8 }]}
        >
          <Text style={[styles.btnTxt, ativo && { color: colors.text }]}>{ativo ? 'Parar transmissão' : 'Iniciar transmissão'}</Text>
        </Pressable>
        {ativo && !online && <Text style={styles.alerta}>Sem conexão com o broker: as medições não estão sendo enviadas.</Text>}
      </View>

      <View style={styles.painel}>
        <View style={styles.grade}>
          <Metrica styles={styles} label="RMS" valor={fmt(ind?.rms_resultante, ' g')} />
          <Metrica styles={styles} label="Pico" valor={fmt(ind?.pico, ' g')} />
          <Metrica styles={styles} label="Curtose" valor={fmt(ind?.curtose)} />
          <Metrica styles={styles} label="Freq." valor={fmt(ind?.freq_dominante, ' Hz')} />
          <Metrica styles={styles} label="ΔT (hub)" valor={fmt(deltaT, ' °C')} />
          <Metrica styles={styles} label="Enviadas" valor={naoEnviados ? `${enviados} / ${enviados + naoEnviados}` : String(enviados)} />
        </View>
        <Grafico titulo="RMS medido no celular" unidade=" g" casas={3} valores={historicoRms} cor={colors.rms} />
        {ultimo && (
          <Text style={styles.rodape}>
            {`${ultimo.amostras} amostras por janela`}
            {ultimo.motivo ? ` · janela inválida: ${ultimo.motivo}` : ''}
          </Text>
        )}
      </View>
    </View>
  );
}

function Metrica({ label, valor, styles }: { label: string; valor: string; styles: ReturnType<typeof makeStyles> }) {
  return (
    <View style={styles.metrica}>
      <Text style={styles.mLabel}>{label}</Text>
      <Text style={styles.mValor}>{valor}</Text>
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    painel: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: 16, gap: 12, borderWidth: 1, borderColor: colors.border },
    titulo: { color: colors.text, fontSize: 16, fontWeight: '600' },
    hint: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
    linha: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
    nome: { flex: 1, color: colors.text, fontSize: 16, fontWeight: '600', fontFamily: mono },
    estado: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    estadoTxt: { fontSize: 13, fontWeight: '600' },
    quadrado: { width: 8, height: 8, borderRadius: 1 },
    btn: { backgroundColor: colors.primary, paddingVertical: 13, borderRadius: radius.md, alignItems: 'center', borderWidth: 1, borderColor: colors.primary },
    btnParar: { backgroundColor: 'transparent', borderColor: colors.border },
    btnTxt: { color: colors.onPrimary, fontWeight: '600', fontSize: 15 },
    alerta: { color: DECISAO_META.SEM_COMUNICACAO.cor, fontSize: 13 },
    grade: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
    metrica: { width: '33.33%' },
    mLabel: { color: colors.textMuted, fontSize: 11 },
    mValor: { color: colors.text, fontSize: 17, fontWeight: '500', marginTop: 2, fontFamily: mono },
    rodape: { color: colors.textFaint, fontSize: 11 },
  });
