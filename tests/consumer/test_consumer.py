import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from conftest import carregar

c = carregar("consumer_main", "consumer/main.py")

T0 = datetime(2026, 1, 1, 12, 0, 0, tzinfo=timezone.utc)


@pytest.fixture(autouse=True)
def limpa_ativos():
    c.ativos.clear()
    yield
    c.ativos.clear()


def iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def evento(tipo, dados, n=1, quality="VALIDO", ts=T0, entity="motor-1", motivo=None):
    return {"eventId": f"e-{tipo}-{n}", "eventType": tipo, "entityId": entity,
            "deviceId": "esp32-07", "eventTime": iso(ts), "quality": quality, "motivo": motivo, "data": dados}


def msg(ev, topico="pdm/esp32-07/medicao/vibracao"):
    return SimpleNamespace(topic=topico, payload=json.dumps(ev).encode())


def vib(rms=1.0, curtose=3.0):
    return {"rms_resultante": rms, "curtose": curtose}


def temp(delta=5.0):
    return {"delta_t": delta}


def ativo_com(vibs, temps, agora=T0, baseline=None, operacional="LIGADA"):
    """Ativo com amostras 1 s antes de `agora` e comunicação recente."""
    a = c.Ativo("motor-1")
    a.estado_operacional = operacional
    a.ultimo_evento = agora
    a.baseline = baseline
    a.vib = [(agora - timedelta(seconds=i + 1), d) for i, d in enumerate(vibs)]
    a.temp = [(agora - timedelta(seconds=i + 1), d) for i, d in enumerate(temps)]
    a.tem_temperatura = bool(temps)
    return a


# ---------------------------------------------------------------- ao_conectar
class TestConexao:
    def test_assina_ao_conectar(self):
        cli = MagicMock()
        c.ao_conectar(cli, None, None, 0)
        assinados = [chamada.args[0] for chamada in cli.subscribe.call_args_list]
        assert assinados == ["pdm/#", "app/+/comando", "consumer/+/manutencao"]

    def test_nao_assina_se_recusado(self):
        cli = MagicMock()
        c.ao_conectar(cli, None, None, 5)
        cli.subscribe.assert_not_called()


# ----------------------------------------------------------------- ao_receber
class TestRecepcao:
    def test_status_nao_cria_ativo(self):
        c.ao_receber(None, None, SimpleNamespace(topic="pdm/esp32-07/status", payload=b"ONLINE"))
        assert c.ativos == {}

    def test_json_invalido_ignorado(self):
        c.ao_receber(None, None, SimpleNamespace(topic="pdm/x/medicao", payload=b"{nao json"))
        assert c.ativos == {}

    def test_registra_vibracao_e_temperatura(self):
        c.ao_receber(None, None, msg(evento("medicao.vibracao", vib())))
        c.ao_receber(None, None, msg(evento("medicao.temperatura", temp())))
        a = c.ativos["motor-1"]
        assert len(a.vib) == 1 and len(a.temp) == 1
        assert a.vib[0][0] == T0
        assert a.ultimo_evento is not None

    def test_duplicado_descartado(self):
        ev = evento("medicao.vibracao", vib())
        c.ao_receber(None, None, msg(ev))
        c.ao_receber(None, None, msg(ev))
        assert len(c.ativos["motor-1"].vib) == 1

    def test_qualidade_invalida_nao_entra_na_janela(self):
        c.ao_receber(None, None, msg(evento("medicao.vibracao", None, quality="INVALIDO", motivo="x")))
        a = c.ativos["motor-1"]
        assert a.vib == []
        assert a.ultimo_evento is not None  # ainda conta como comunicação

    def test_mudanca_de_operacao(self):
        c.ao_receber(None, None, msg(evento("maquina.mudanca_operacao", {"estado": "DESLIGADA"})))
        assert c.ativos["motor-1"].estado_operacional == "DESLIGADA"

    def test_ativos_separados_por_entidade(self):
        c.ao_receber(None, None, msg(evento("medicao.vibracao", vib(), entity="a")))
        c.ao_receber(None, None, msg(evento("medicao.vibracao", vib(), entity="b")))
        assert set(c.ativos) == {"a", "b"}


# --------------------------------------------------------------------- avaliar
class TestAvaliar:
    def test_sem_eventos_e_sem_comunicacao(self):
        assert c.avaliar(c.Ativo("x"), T0) == ("SEM_COMUNICACAO", {})

    def test_silencio_prolongado(self):
        a = ativo_com([vib()] * 3, [temp()] * 3)
        agora = T0 + timedelta(seconds=c.SILENCIO_S + 1)
        assert c.avaliar(a, agora)[0] == "SEM_COMUNICACAO"

    def test_dados_insuficientes(self):
        a = ativo_com([vib()] * 2, [temp()] * 3)
        assert c.avaliar(a, T0)[0] == "DADOS_INSUFICIENTES"
        a = ativo_com([vib()] * 3, [temp()] * 2)
        assert c.avaliar(a, T0)[0] == "DADOS_INSUFICIENTES"

    def test_amostras_fora_da_janela_sao_descartadas(self):
        a = ativo_com([vib()] * 3, [temp()] * 3)
        a.vib = [(T0 - timedelta(seconds=c.JANELA_S + 5), d) for _, d in a.vib]
        assert c.avaliar(a, T0)[0] == "DADOS_INSUFICIENTES"
        assert a.vib == []

    def test_desligada_nao_avaliavel(self):
        a = ativo_com([vib()] * 3, [temp()] * 3, operacional="DESLIGADA")
        assert c.avaliar(a, T0) == ("NAO_AVALIAVEL", {})

    def test_primeira_janela_vira_baseline(self):
        a = ativo_com([vib(1.0), vib(2.0), vib(3.0)], [temp(4.0)] * 3)
        assert c.avaliar(a, T0) == ("NORMAL", {})
        assert a.baseline == {"rms": 2.0, "delta_t": 4.0}

    def test_normal(self):
        a = ativo_com([vib(1.0)] * 5, [temp(5.0)] * 3, baseline={"rms": 1.0, "delta_t": 5.0})
        decisao, m = c.avaliar(a, T0)
        assert decisao == "NORMAL"
        assert m == {"rmsNorm": 1.0, "curtoseMax": 3.0, "deltaT": 5.0}

    def test_atencao_por_rms_excedente(self):
        # 4 de 5 amostras (80%) acima de 1.5x a baseline
        vibs = [vib(1.6)] * 4 + [vib(1.0)]
        a = ativo_com(vibs, [temp(5.0)] * 3, baseline={"rms": 1.0, "delta_t": 5.0})
        assert c.avaliar(a, T0)[0] == "ATENCAO"

    def test_atencao_por_delta_t(self):
        a = ativo_com([vib(1.0)] * 5, [temp(15.0)] * 3, baseline={"rms": 1.0, "delta_t": 5.0})
        assert c.avaliar(a, T0)[0] == "ATENCAO"

    def test_critico_por_rms_e_curtose(self):
        a = ativo_com([vib(2.5, 7.0)] * 5, [temp(5.0)] * 3, baseline={"rms": 1.0, "delta_t": 5.0})
        assert c.avaliar(a, T0)[0] == "CRITICO"

    def test_critico_por_rms_e_delta_t(self):
        a = ativo_com([vib(2.5, 3.0)] * 5, [temp(25.0)] * 3, baseline={"rms": 1.0, "delta_t": 5.0})
        assert c.avaliar(a, T0)[0] == "CRITICO"

    def test_rms_alto_sozinho_nao_e_critico(self):
        a = ativo_com([vib(2.5, 3.0)] * 5, [temp(5.0)] * 3, baseline={"rms": 1.0, "delta_t": 5.0})
        assert c.avaliar(a, T0)[0] == "ATENCAO"

    def test_delta_t_usa_ultimas_amostras(self):
        a = ativo_com([vib(1.0)] * 3, [temp(5.0)] * 3, baseline={"rms": 1.0, "delta_t": 5.0})
        # mais antigas (fim da lista) não entram: lista é ordenada por inserção
        a.temp = [(T0 - timedelta(seconds=10 - i), temp(d)) for i, d in enumerate([50, 50, 5, 5, 5])]
        assert c.avaliar(a, T0)[1]["deltaT"] == 5.0


# ----------------------------------------------------------------------- ciclo
class TestCiclo:
    def test_publica_decisao_retida_por_ativo(self):
        a = c.Ativo("motor-1")
        c.ativos["motor-1"] = a
        cli = MagicMock()
        c.ciclo(cli)
        topico, corpo = cli.publish.call_args[0]
        assert topico == "consumer/motor-1/decisao"
        dados = json.loads(corpo)
        assert dados["entityId"] == "motor-1" and dados["decisao"] == "SEM_COMUNICACAO"
        assert cli.publish.call_args[1] == {"qos": 1, "retain": True}
        assert a.ultima_decisao == "SEM_COMUNICACAO"

    def test_publica_sempre_mesmo_sem_mudanca(self):
        c.ativos["motor-1"] = c.Ativo("motor-1")
        cli = MagicMock()
        c.ciclo(cli)
        c.ciclo(cli)
        assert cli.publish.call_count == 2

    def test_sem_ativos_nao_publica(self):
        cli = MagicMock()
        c.ciclo(cli)
        cli.publish.assert_not_called()


# ------------------------------------------------------------ integração local
def test_fluxo_completo_ate_critico():
    """Eventos brutos -> ao_receber -> avaliar: baseline, depois degradação."""
    agora = datetime.now(timezone.utc).replace(microsecond=0)
    n = [0]

    def envia(tipo, dados):
        n[0] += 1
        c.ao_receber(None, None, msg(evento(tipo, dados, n=n[0], ts=agora)))

    for _ in range(3):
        envia("medicao.vibracao", vib(1.0, 3.0))
        envia("medicao.temperatura", temp(5.0))
    a = c.ativos["motor-1"]
    assert c.avaliar(a, agora)[0] == "NORMAL" and a.baseline

    a.vib.clear()
    for _ in range(3):
        envia("medicao.vibracao", vib(3.0, 8.0))
    assert c.avaliar(a, agora)[0] == "CRITICO"


def test_main_conecta_e_encerra(monkeypatch):
    cli = MagicMock()
    monkeypatch.setattr(c.mqtt, "Client", MagicMock(return_value=cli))
    monkeypatch.setattr(c.time, "sleep", MagicMock(side_effect=KeyboardInterrupt))
    c.main()
    cli.username_pw_set.assert_called_once_with(c.MQTT_USUARIO, c.MQTT_SENHA)
    cli.connect.assert_called_once()
    cli.loop_start.assert_called_once()
    cli.loop_stop.assert_called_once()
    cli.disconnect.assert_called_once()


def test_conectar_espera_o_broker_ficar_disponivel(monkeypatch):
    cli = MagicMock()
    cli.connect.side_effect = [OSError(101, "Network is unreachable"), ConnectionRefusedError(), None]
    dormir = MagicMock()
    monkeypatch.setattr(c.time, "sleep", dormir)
    c.conectar(cli)
    assert cli.connect.call_count == 3
    assert dormir.call_count == 2


def comando(acao, entity="motor-1", origem="mobile_teste"):
    return SimpleNamespace(topic=f"app/{entity}/comando",
                           payload=json.dumps({"acao": acao, "origem": origem}).encode())


def publicacoes(cli, sufixo):
    return [(ch.args[0], json.loads(ch.args[1]), ch.kwargs) for ch in cli.publish.call_args_list
            if ch.args[0].endswith(sufixo)]


class TestManutencao:
    def preparar(self):
        a = ativo_com([vib(1.0)] * 3, [temp(5.0)] * 3, baseline={"rms": 1.0, "delta_t": 5.0})
        c.ativos["motor-1"] = a
        return a

    def test_iniciar_suspende_diagnostico_e_publica_estado_retido(self):
        a = self.preparar()
        a.vib = [(T0 - timedelta(seconds=1), vib(9.0, 20.0))] * 3
        cli = MagicMock()
        c.ao_receber(cli, None, comando("INICIAR_MANUTENCAO"))

        assert a.manutencao["origem"] == "mobile_teste"
        assert c.avaliar(a, T0) == ("MANUTENCAO", {})
        [(topico, payload, kw)] = publicacoes(cli, "/manutencao")
        assert topico == "consumer/motor-1/manutencao"
        assert payload["emManutencao"] is True and payload["entityId"] == "motor-1"
        assert kw == {"qos": 1, "retain": True}
        assert publicacoes(cli, "/decisao")[-1][1]["decisao"] == "MANUTENCAO"

    def test_manutencao_vence_silencio(self):
        a = self.preparar()
        a.manutencao = {"desde": "x", "origem": "y"}
        a.ultimo_evento = T0 - timedelta(seconds=c.SILENCIO_S + 60)
        assert c.avaliar(a, T0)[0] == "MANUTENCAO"

    def test_encerrar_reaprende_baseline(self):
        a = self.preparar()
        cli = MagicMock()
        c.ao_receber(cli, None, comando("INICIAR_MANUTENCAO"))
        c.ao_receber(cli, None, comando("ENCERRAR_MANUTENCAO"))

        assert a.manutencao is None
        assert a.baseline is None and a.vib == [] and a.temp == []
        assert publicacoes(cli, "/manutencao")[-1][1] == {"entityId": "motor-1", "emManutencao": False}

    def test_iniciar_duas_vezes_mantem_inicio(self):
        a = self.preparar()
        cli = MagicMock()
        c.ao_receber(cli, None, comando("INICIAR_MANUTENCAO", origem="a"))
        c.ao_receber(cli, None, comando("INICIAR_MANUTENCAO", origem="b"))
        assert a.manutencao["origem"] == "a"

    def test_encerrar_sem_manutencao_nao_perde_baseline(self):
        a = self.preparar()
        c.ao_receber(MagicMock(), None, comando("ENCERRAR_MANUTENCAO"))
        assert a.baseline == {"rms": 1.0, "delta_t": 5.0}

    @pytest.mark.parametrize("m", [
        comando("INICIAR_MANUTENCAO", entity="desconhecido"),
        comando("DESLIGAR_MOTOR"),
        SimpleNamespace(topic="app/motor-1/comando", payload=b'["lista"]'),
        SimpleNamespace(topic="app/motor-1/comando", payload=b"{quebrado"),
    ], ids=["ativo_desconhecido", "acao_invalida", "payload_nao_objeto", "json_invalido"])
    def test_comando_invalido_ignorado(self, m):
        a = self.preparar()
        cli = MagicMock()
        c.ao_receber(cli, None, m)
        assert a.manutencao is None
        cli.publish.assert_not_called()
        assert "desconhecido" not in c.ativos

    def test_restaura_estado_retido_apos_reinicio(self):
        payload = {"entityId": "motor-1", "emManutencao": True, "desde": "2026-01-01T12:00:00Z", "origem": "m"}
        c.ao_receber(None, None, SimpleNamespace(topic="consumer/motor-1/manutencao",
                                                 payload=json.dumps(payload).encode()))
        a = c.ativos["motor-1"]
        assert a.manutencao == {"desde": "2026-01-01T12:00:00Z", "origem": "m"}
        assert c.avaliar(a, T0)[0] == "MANUTENCAO"

    def test_eco_proprio_nao_altera_baseline(self):
        a = self.preparar()
        c.ao_receber(None, None, SimpleNamespace(topic="consumer/motor-1/manutencao",
                                                 payload=b'{"emManutencao": false}'))
        assert a.baseline is not None and a.manutencao is None

    def test_decisao_publicada_nao_e_tratada_como_estado(self):
        a = self.preparar()
        c.ao_receber(None, None, SimpleNamespace(topic="consumer/motor-1/decisao",
                                                 payload=b'{"emManutencao": true}'))
        assert a.manutencao is None


class TestSoVibracao:
    def ativo(self, vibs, baseline=None):
        a = ativo_com(vibs, [], baseline=baseline, operacional="DESCONHECIDO")
        assert a.tem_temperatura is False
        return a

    def test_avalia_sem_temperatura(self):
        a = self.ativo([vib(0.05)] * 3)
        assert c.avaliar(a, T0) == ("NORMAL", {})
        assert a.baseline == {"rms": 0.05, "delta_t": None}

    def test_baseline_tem_piso(self):
        a = self.ativo([vib(0.001)] * 3)
        c.avaliar(a, T0)
        assert a.baseline["rms"] == c.RMS_BASE_MIN

    def test_metricas_sem_delta_t(self):
        a = self.ativo([vib(0.02)] * 3, baseline={"rms": 0.02, "delta_t": None})
        decisao, m = c.avaliar(a, T0)
        assert decisao == "NORMAL" and "deltaT" not in m

    def test_atencao_por_vibracao_sustentada(self):
        a = self.ativo([vib(0.2, 2.0)] * 5, baseline={"rms": 0.02, "delta_t": None})
        assert c.avaliar(a, T0)[0] == "ATENCAO"

    def test_critico_exige_curtose(self):
        a = self.ativo([vib(0.2, 8.0)] * 5, baseline={"rms": 0.02, "delta_t": None})
        assert c.avaliar(a, T0)[0] == "CRITICO"

    def test_temperatura_recebida_marca_o_ativo(self):
        c.ao_receber(None, None, msg(evento("medicao.vibracao", vib())))
        assert c.ativos["motor-1"].tem_temperatura is False
        c.ao_receber(None, None, msg(evento("medicao.temperatura", temp())))
        assert c.ativos["motor-1"].tem_temperatura is True


class TestTemperaturaEmprestada:
    def preparar(self, delta_motor=17.0, fonte="motor-1"):
        motor = ativo_com([vib(1.0)] * 3, [temp(delta_motor)] * 3)
        c.ativos["motor-1"] = motor
        cel = c.Ativo("celular-1")
        cel.ultimo_evento = T0
        cel.vib = [(T0 - timedelta(seconds=i + 1), vib(0.02)) for i in range(3)]
        cel.temperatura_de = fonte
        c.ativos["celular-1"] = cel
        return motor, cel

    def test_evento_de_vibracao_informa_a_maquina(self):
        ev = evento("medicao.vibracao", vib(), entity="celular-1")
        c.ao_receber(None, None, msg({**ev, "temperaturaDe": "motor-1"}))
        assert c.ativos["celular-1"].temperatura_de == "motor-1"
        c.ao_receber(None, None, msg({**ev, "eventId": "outro"}))
        assert c.ativos["celular-1"].temperatura_de is None

    def test_nao_aponta_para_si_mesmo(self):
        ev = evento("medicao.vibracao", vib(), entity="celular-1")
        c.ao_receber(None, None, msg({**ev, "temperaturaDe": "celular-1"}))
        assert c.ativos["celular-1"].temperatura_de is None

    def test_celular_mostra_delta_t_do_motor(self):
        _, cel = self.preparar(delta_motor=17.0)
        c.avaliar(cel, T0)
        decisao, m = c.avaliar(cel, T0)
        assert decisao == "NORMAL" and m["deltaT"] == 17.0
        assert cel.baseline["delta_t"] == 17.0

    def test_aquecimento_do_motor_gera_atencao_no_celular(self):
        motor, cel = self.preparar(delta_motor=17.0)
        c.avaliar(cel, T0)
        motor.temp = [(T0 - timedelta(seconds=i + 1), temp(30.0)) for i in range(3)]
        assert c.avaliar(cel, T0)[0] == "ATENCAO"

    def test_baseline_sem_temperatura_aprende_delta_t_depois(self):
        _, cel = self.preparar(fonte=None)
        c.avaliar(cel, T0)
        assert cel.baseline["delta_t"] is None
        cel.temperatura_de = "motor-1"
        decisao, m = c.avaliar(cel, T0)
        assert decisao == "NORMAL" and m["deltaT"] == 17.0 and cel.baseline["delta_t"] == 17.0

    def test_maquina_desconhecida_ignora_temperatura(self):
        _, cel = self.preparar(fonte="nao-existe")
        c.avaliar(cel, T0)
        assert "deltaT" not in c.avaliar(cel, T0)[1]

    def test_espera_temperaturas_da_maquina(self):
        motor, cel = self.preparar()
        motor.temp = motor.temp[:1]
        assert c.avaliar(cel, T0)[0] == "DADOS_INSUFICIENTES"

    def test_temperaturas_antigas_da_maquina_ficam_fora_da_janela(self):
        motor, cel = self.preparar()
        motor.temp = [(T0 - timedelta(seconds=c.JANELA_S + 5), temp())] * 3
        assert c.avaliar(cel, T0)[0] == "DADOS_INSUFICIENTES"


class TestRelogioDoNo:

    def receber_atrasado(self, atraso_s, entity="motor-1", n0=0):
        base = T0 - timedelta(seconds=atraso_s)
        for i in range(3):
            ts = base - timedelta(seconds=2 * (2 - i))
            c.ao_receber(None, None, msg(evento("medicao.vibracao", vib(1.0), n=n0 + i, ts=ts, entity=entity)))
            c.ao_receber(None, None, msg(evento("medicao.temperatura", temp(17.0), n=n0 + i, ts=ts, entity=entity),
                                         "pdm/esp32-07/medicao/temperatura"))
        a = c.ativos[entity]
        a.ultimo_evento = T0
        a.estado_operacional = "LIGADA"
        return a

    def test_eventos_com_relogio_95s_atrasado_continuam_na_janela(self):
        a = self.receber_atrasado(95)
        assert a.relogio == T0 - timedelta(seconds=95)
        assert c.avaliar(a, T0)[0] == "NORMAL"
        decisao, m = c.avaliar(a, T0)
        assert decisao == "NORMAL" and m["deltaT"] == 17.0

    def test_sem_eventos_novos_ainda_vira_sem_comunicacao(self):
        a = self.receber_atrasado(95)
        assert c.avaliar(a, T0 + timedelta(seconds=c.SILENCIO_S + 1))[0] == "SEM_COMUNICACAO"

    def test_celular_em_tempo_real_empresta_temperatura_do_motor_atrasado(self):
        self.receber_atrasado(95)
        cel = c.Ativo("celular-1")
        cel.ultimo_evento = T0
        cel.relogio = T0
        cel.vib = [(T0 - timedelta(seconds=i + 1), vib(0.02)) for i in range(3)]
        cel.temperatura_de = "motor-1"
        c.ativos["celular-1"] = cel
        c.avaliar(cel, T0)
        decisao, m = c.avaliar(cel, T0)
        assert decisao == "NORMAL" and m["deltaT"] == 17.0

    def test_amostras_antigas_do_proprio_no_saem_da_janela(self):
        a = self.receber_atrasado(95)
        novo = T0 - timedelta(seconds=95 - c.JANELA_S - 10)
        c.ao_receber(None, None, msg(evento("medicao.vibracao", vib(1.0), n=99, ts=novo)))
        c.avaliar(a, T0)
        assert len(a.vib) == 1


def test_painel_mostra_a_ultima_medicao_e_a_decisao_segue_sustentada():
    base = {"rms": 1.0, "delta_t": 5.0}
    a = ativo_com([vib(1.0)] * 5, [temp(5.0)] * 3, baseline=base)
    a.vib.append((T0, vib(3.0)))
    decisao, m = c.avaliar(a, T0)
    assert m["rmsNorm"] == 3.0
    assert decisao == "NORMAL"


class TestMensagensMalformadas:
    @pytest.mark.parametrize("payload", [
        b"{}", b"[]", b"1", b"null",
        json.dumps(evento("medicao.vibracao", None)).encode(),
        json.dumps(evento("medicao.vibracao", {"rms_resultante": "alto", "curtose": 3})).encode(),
        json.dumps(evento("medicao.temperatura", {})).encode(),
        json.dumps(evento("maquina.mudanca_operacao", {})).encode(),
        json.dumps(evento("medicao.vibracao", vib(), entity="a/#")).encode(),
        json.dumps({**evento("medicao.vibracao", vib()), "eventTime": "ontem"}).encode(),
    ])
    def test_rejeitada_sem_derrubar_o_hub(self, payload):
        c.ao_receber(None, None, SimpleNamespace(topic="pdm/esp32-07/medicao/vibracao", payload=payload))
        assert c.ativos == {}

    def test_falha_inesperada_nao_propaga(self):
        c.ao_receber(None, None, SimpleNamespace(topic="pdm/esp32-07/status", payload=b"\xff"))


class TestEstadoRetido:
    def test_recupera_desligada_sem_contar_como_sinal_de_vida(self):
        m = msg(evento("maquina.mudanca_operacao", {"estado": "DESLIGADA"}))
        m.retain = True
        c.ao_receber(None, None, m)
        ativo = c.ativos["motor-1"]
        assert ativo.estado_operacional == "DESLIGADA"
        assert ativo.ultimo_evento is None


@pytest.mark.parametrize("cenario, esperado", [("atencao", "ATENCAO"), ("critico", "CRITICO")])
def test_cenarios_do_simulador(cenario, esperado, monkeypatch):
    mock = carregar("mock_publisher", "consumer/ferramentas/mock_publisher.py")
    broker = MagicMock()
    broker.publish.side_effect = lambda topico, payload, **kw: c.ao_receber(
        None, None, SimpleNamespace(topic=topico, payload=payload.encode()))

    def dormir(segundos):
        if segundos >= c.PASSO_S:     # a espera entre as rajadas: o hub aprende a baseline
            c.ciclo(MagicMock())

    monkeypatch.setattr(mock.time, "sleep", dormir)
    mock.CENARIOS[cenario](broker)
    assert c.avaliar(c.ativos[mock.ENTITY_ID], datetime.now(timezone.utc))[0] == esperado
