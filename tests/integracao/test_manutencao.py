import json
import time

import pytest

from integracao_apoio import CRED, MQTT_HOST, MQTT_PORTA, Observador, Produtor, novo_cliente, vib

pytestmark = pytest.mark.integracao

ATIVO_DO_NO = "motor-linha3-02"
ESPERA_ENTREGA_S = 2


class App:

    def __init__(self, usuario="mobile"):
        self.c = novo_cliente(usuario, CRED[usuario], prefixo="it-app")
        self.c.connect(MQTT_HOST, MQTT_PORTA, keepalive=30)
        self.c.loop_start()
        time.sleep(0.5)

    def comando(self, entidade, acao):
        payload = json.dumps({"acao": acao, "origem": "it-app"})
        self.c.publish(f"app/{entidade}/comando", payload, qos=1).wait_for_publish(5)

    def publicar(self, topico, ev):
        self.c.publish(topico, json.dumps(ev), qos=1).wait_for_publish(5)

    def fechar(self):
        self.c.loop_stop()
        self.c.disconnect()


@pytest.fixture
def app(ambiente):
    a = App()
    yield a
    a.fechar()


def estados(observador):
    return [p for t, p in observador.recebidas(lambda t, p: t.endswith("/manutencao"))]


def test_manutencao_do_app_ate_o_no(consumer, produtor, observador, app):
    no = Observador(usuario="esp32-07", topico=f"consumer/{ATIVO_DO_NO}/manutencao")
    try:
        produtor.operacao(ATIVO_DO_NO, "LIGADA")
        produtor.rajada(ATIVO_DO_NO, n=3)
        observador.esperar_decisao(ATIVO_DO_NO, "NORMAL", timeout=15)

        inicio = time.monotonic()
        app.comando(ATIVO_DO_NO, "INICIAR_MANUTENCAO")
        observador.esperar_decisao(ATIVO_DO_NO, "MANUTENCAO", timeout=10, desde=inicio)
        time.sleep(0.5)
        assert estados(no)[-1]["emManutencao"] is True

        reconectado = Observador(usuario="esp32-07", topico=f"consumer/{ATIVO_DO_NO}/manutencao")
        time.sleep(0.5)
        assert estados(reconectado)[-1]["emManutencao"] is True
        reconectado.fechar()

        produtor.rajada(ATIVO_DO_NO, rms=3.0, curtose=8.0, n=5)
        time.sleep(4)
        assert observador.ultima(ATIVO_DO_NO)["decisao"] == "MANUTENCAO"

        inicio = time.monotonic()
        app.comando(ATIVO_DO_NO, "ENCERRAR_MANUTENCAO")
        d = observador.esperar_decisao(ATIVO_DO_NO, "DADOS_INSUFICIENTES", timeout=10, desde=inicio)
        assert d
        time.sleep(0.5)
        assert estados(no)[-1]["emManutencao"] is False
    finally:
        no.fechar()


def test_manutencao_sobrevive_ao_reinicio_do_consumer(consumer, produtor, observador, app, entidade):
    produtor.operacao(entidade, "LIGADA")
    produtor.rajada(entidade, n=3)
    observador.esperar_decisao(entidade, "NORMAL", timeout=15)
    app.comando(entidade, "INICIAR_MANUTENCAO")
    observador.esperar_decisao(entidade, "MANUTENCAO", timeout=10)

    consumer.reiniciar()
    inicio = time.monotonic()
    produtor.rajada(entidade, n=3)
    observador.esperar_decisao(entidade, "MANUTENCAO", timeout=15, desde=inicio)
    app.comando(entidade, "ENCERRAR_MANUTENCAO")


def test_no_nao_envia_comandos(consumer, produtor, observador, entidade):
    produtor.operacao(entidade, "LIGADA")
    produtor.rajada(entidade, n=3)
    observador.esperar_decisao(entidade, "NORMAL", timeout=15)
    intruso = App(usuario="esp32-07")
    try:
        inicio = time.monotonic()
        intruso.comando(entidade, "INICIAR_MANUTENCAO")
        time.sleep(ESPERA_ENTREGA_S + 2)
        assert all(d["decisao"] != "MANUTENCAO" for d in observador.decisoes(entidade, desde=inicio))
    finally:
        intruso.fechar()


def test_celular_como_sensor_de_vibracao(consumer, observador, app, entidade):
    p = Produtor.__new__(Produtor)
    p.device_id, p.boot, p.seq = "celular-it", "b", 0
    topico = "pdm/mobile/celular-it/medicao/vibracao"
    for _ in range(4):
        app.publicar(topico, p.evento("medicao.vibracao", vib(0.01, 3.0), entidade))
    observador.esperar_decisao(entidade, "NORMAL", timeout=15)

    inicio = time.monotonic()
    for _ in range(15):
        app.publicar(topico, p.evento("medicao.vibracao", vib(0.3, 9.0), entidade))
    d = observador.esperar_decisao(entidade, "CRITICO", timeout=20, desde=inicio)
    assert "deltaT" not in d


def test_celular_nao_se_passa_pelo_no(consumer, observador, app, entidade):
    p = Produtor.__new__(Produtor)
    p.device_id, p.boot, p.seq = "esp32-07", "b", 0
    for _ in range(4):
        app.publicar("pdm/esp32-07/medicao/vibracao", p.evento("medicao.vibracao", vib(), entidade))
    time.sleep(ESPERA_ENTREGA_S + 2)
    assert observador.decisoes(entidade) == []
