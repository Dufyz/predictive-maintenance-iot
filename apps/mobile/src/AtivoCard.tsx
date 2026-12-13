import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { AcaoManutencao, Ativo, DECISAO_META, ESPERA_COMANDO_MS, LIMITE_DESATUALIZADO_MS } from './config';
import { Grafico } from './Grafico';
import { useEffect, useMemo, useState } from 'react';
import { mono, Palette, radius, useTheme } from './theme';

const fmt = (v?: number, suf = '') => (typeof v === 'number' ? `${v}${suf}` : '—');

type Props = {
  ativo: Ativo;
  agora: number;
  onManutencao?: (entityId: string, acao: AcaoManutencao) => boolean;
};

export function AtivoCard({ ativo, agora, onManutencao }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const meta = DECISAO_META[ativo.atual.decisao] ?? DECISAO_META.DADOS_INSUFICIENTES;
  const velho = agora - ativo.recebidoEm > LIMITE_DESATUALIZADO_MS;
  const desligada = ativo.atual.decisao === 'NAO_AVALIAVEL';
  const critico = ativo.atual.decisao === 'CRITICO';
  const emManutencao = ativo.atual.decisao === 'MANUTENCAO';
  const [pendente, setPendente] = useState<AcaoManutencao | null>(null);
  const [aviso, setAviso] = useState('');

  useEffect(() => {
    if (!pendente) return;
    if ((pendente === 'INICIAR_MANUTENCAO') === emManutencao) {
      setPendente(null);
      return;
    }
    const t = setTimeout(() => {
      setPendente(null);
      setAviso('O hub não confirmou o comando. Tente de novo.');
    }, ESPERA_COMANDO_MS);
    return () => clearTimeout(t);
  }, [pendente, emManutencao]);

  const comandar = () => {
    if (!onManutencao || pendente) return;
    const acao: AcaoManutencao = emManutencao ? 'ENCERRAR_MANUTENCAO' : 'INICIAR_MANUTENCAO';
    if (onManutencao(ativo.entityId, acao)) {
      setAviso('');
      setPendente(acao);
    } else {
      setAviso('Sem conexão com o broker.');
    }
  };

  const pontos = ativo.pontos;

  return (
    <View style={[styles.card, { borderLeftColor: meta.cor }, (velho || desligada) && { opacity: 0.6 }, critico && { borderColor: meta.cor }]}>
      <View style={styles.head}>
        <Text style={styles.titulo} numberOfLines={1}>
          {ativo.entityId}
        </Text>
        <View style={styles.estado}>
          <View style={[styles.quadrado, { backgroundColor: meta.cor }]} />
          <Text style={[styles.estadoTxt, { color: meta.cor }]}>{meta.curto}</Text>
        </View>
      </View>

      <View style={styles.metricas}>
        <Metrica styles={styles} label="RMS norm." valor={fmt(ativo.atual.rmsNorm, '×')} />
        <View style={styles.divisor} />
        <Metrica styles={styles} label="ΔT" valor={fmt(ativo.atual.deltaT, '°')} />
        <View style={styles.divisor} />
        <Metrica styles={styles} label="Curtose máx." valor={fmt(ativo.atual.curtoseMax)} />
      </View>

      <View style={styles.graficos}>
        <Grafico
          titulo="RMS normalizado"
          unidade="×"
          valores={pontos.map((p) => p.rms)}
          cor={colors.rms}
          referencia={{ valor: 1, rotulo: 'baseline' }}
          inicio={pontos[0]?.hora}
          fim={pontos[pontos.length - 1]?.hora}
        />
        <Grafico
          titulo="ΔT carcaça − ambiente"
          unidade=" °C"
          casas={1}
          valores={pontos.map((p) => p.temp)}
          cor={colors.temp}
          inicio={pontos[0]?.hora}
          fim={pontos[pontos.length - 1]?.hora}
        />
      </View>

      <Text style={styles.secao}>Mudanças de estado</Text>
      {ativo.historico.slice(0, 4).map((h, i) => {
        const m = DECISAO_META[h.decisao] ?? meta;
        return (
          <View key={i} style={styles.hItem}>
            <Text style={styles.hHora}>{h.hora}</Text>
            <View style={[styles.quadrado, { backgroundColor: m.cor }]} />
            <Text style={styles.hTxt}>{m.curto}</Text>
          </View>
        );
      })}

      {onManutencao && (
        <View style={styles.manut}>
          <Pressable
            accessibilityRole="button"
            disabled={!!pendente}
            onPress={comandar}
            style={({ pressed }) => [
              styles.manutBtn,
              emManutencao && { backgroundColor: colors.primary, borderColor: colors.primary },
              (pressed || pendente) && { opacity: 0.7 },
            ]}
          >
            {pendente && <ActivityIndicator size="small" color={emManutencao ? colors.onPrimary : colors.text} />}
            <Text style={[styles.manutTxt, emManutencao && { color: colors.onPrimary }]}>
              {pendente ? 'Aguardando o hub…' : emManutencao ? 'Encerrar manutenção' : 'Iniciar manutenção'}
            </Text>
          </Pressable>
          <Text style={[styles.manutHint, aviso !== '' && { color: DECISAO_META.CRITICO.cor }]}>
            {aviso ||
              (emManutencao
                ? 'Diagnóstico suspenso, LED da máquina piscando. Ao encerrar, o hub reaprende a baseline.'
                : 'Suspende o diagnóstico e sinaliza a manutenção no LED da máquina.')}
          </Text>
        </View>
      )}

      <Text style={[styles.ts, velho && { color: DECISAO_META.SEM_COMUNICACAO.cor }]}>
        {velho ? 'Dados desatualizados · ' : 'Ao vivo · '}
        {new Date(ativo.atual.timestamp).toLocaleTimeString()}
      </Text>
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

const makeStyles = (colors: Palette) => StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderLeftWidth: 3,
    borderColor: colors.border,
    padding: 16,
    marginBottom: 12,
  },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  titulo: { flex: 1, color: colors.text, fontSize: 16, fontWeight: '600', fontFamily: mono },
  estado: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  estadoTxt: { fontSize: 13, fontWeight: '600' },
  quadrado: { width: 8, height: 8, borderRadius: 1 },
  metricas: {
    flexDirection: 'row',
    marginTop: 14,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.border,
  },
  divisor: { width: 1, backgroundColor: colors.border },
  metrica: { flex: 1, paddingHorizontal: 10 },
  mLabel: { color: colors.textMuted, fontSize: 11 },
  mValor: { color: colors.text, fontSize: 20, fontWeight: '500', marginTop: 2, fontFamily: mono },
  graficos: { gap: 16, marginTop: 14 },
  secao: { color: colors.textMuted, fontSize: 12, fontWeight: '500', marginTop: 16, marginBottom: 4 },
  hItem: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 3 },
  hHora: { color: colors.textFaint, fontSize: 12, fontFamily: mono, width: 78 },
  hTxt: { color: colors.text, fontSize: 13 },
  manut: { marginTop: 14, gap: 6 },
  manutBtn: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 11,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.text,
  },
  manutTxt: { color: colors.text, fontSize: 14, fontWeight: '600' },
  manutHint: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  ts: { color: colors.textFaint, fontSize: 11, marginTop: 12 },
});
