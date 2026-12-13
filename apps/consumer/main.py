import json
import logging
import math
import os
import time
from datetime import datetime, timedelta, timezone
from statistics import mean, median

import paho.mqtt.client as mqtt

import db

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("consumer")

MQTT_HOST = os.getenv("MQTT_HOST", "localhost")
MQTT_PORTA = int(os.getenv("MQTT_PORTA", "1883"))
MQTT_USUARIO = os.getenv("MQTT_USUARIO", "consumer")
MQTT_SENHA = os.getenv("MQTT_SENHA", "consumer123")
PREFIXO_ENTRADA = "pdm"
PREFIXO_SAIDA = "consumer"
PREFIXO_COMANDO = "app"

JANELA_S = 30
PASSO_S = 2
MIN_VIB, MIN_TEMP = 3, 3
AMOSTRAS_DELTA_T = 3
SILENCIO_S = 15   # sem nenhum evento por esse tempo -> SEM_COMUNICACAO
RMS_BASE_MIN = 0.02

# regra de decisão
RMS_NORM_CRITICO, CURTOSE_CRITICO, DELTA_T_CRITICO = 2.0, 6.0, 20.0
EXCEDENTE_FRACAO, RMS_EXCEDENTE_MULT, DELTA_T_ATENCAO = 0.8, 1.5, 10.0

ativos = {}   # entityId -> Ativo


class Ativo:
    def __init__(self, entity_id):
        self.entity_id = entity_id
        self.estado_operacional = "DESCONHECIDO"
        self.baseline = None            # {"rms": .., "delta_t": ..}, aprendida na 1a janela
        self.vib, self.temp = [], []    # listas de (ts, data)
        self.ultimo_evento = None
        self.relogio = None
        self.ultima_decisao = None
        self.vistos = set()             # eventId já processados (dedup por idempotência)
        self.tem_temperatura = False
        self.temperatura_de = None
        self.manutencao = None


def topico_manutencao(entity_id):
    return f"{PREFIXO_SAIDA}/{entity_id}/manutencao"


def ao_conectar(cliente, userdata, flags, rc, properties=None):
    if rc != 0:
        log.error("conexão recusada pelo broker: %s", rc)
        return
    cliente.subscribe(f"{PREFIXO_ENTRADA}/#", qos=1)
    cliente.subscribe(f"{PREFIXO_COMANDO}/+/comando", qos=1)
    cliente.subscribe(f"{PREFIXO_SAIDA}/+/manutencao", qos=1)
    log.info("conectado ao broker; assinado em %s/#", PREFIXO_ENTRADA)


CAMPOS_EVENTO = ("eventId", "eventType", "entityId", "deviceId", "quality")
# campos numéricos de "data": (obrigatórios, opcionais)
CAMPOS_MEDICAO = {
    "medicao.vibracao": (("rms_resultante", "curtose"), ("rms_x", "rms_y", "rms_z", "pico", "freq_dominante")),
    "medicao.temperatura": (("delta_t",), ("temp_carcaca", "temp_ambiente")),
}


def _numero(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def problema_no_evento(ev):
    """Motivo pelo qual o evento não segue o contrato v1, ou None se segue."""
    if not isinstance(ev, dict):
        return "não é um objeto"
    for campo in CAMPOS_EVENTO:
        if not isinstance(ev.get(campo), str) or not ev[campo]:
            return f"campo {campo} ausente ou inválido"
    if any(c in ev["entityId"] for c in "/+#"):
        return "entityId com caractere reservado do MQTT"
    if ev.get("sequence") is not None and not isinstance(ev["sequence"], int):
        return "sequence não é inteiro"

    tipo, dados = ev["eventType"], ev.get("data")
    if tipo == "maquina.mudanca_operacao":
        if not isinstance(dados, dict) or dados.get("estado") not in ("LIGADA", "DESLIGADA"):
            return "estado operacional inválido"
    elif tipo in CAMPOS_MEDICAO and ev["quality"] == "VALIDO":
        obrigatorios, opcionais = CAMPOS_MEDICAO[tipo]
        if not isinstance(dados, dict) or not all(_numero(dados.get(c)) for c in obrigatorios):
            return "data sem os campos numéricos obrigatórios"
        if not all(dados.get(c) is None or _numero(dados[c]) for c in opcionais):
            return "data com campo não numérico"
        try:
            datetime.strptime(ev.get("eventTime"), "%Y-%m-%dT%H:%M:%SZ")
        except (TypeError, ValueError):
            return "eventTime inválido"
    return None


def ao_receber(cliente, userdata, msg):
    # uma exceção aqui encerraria a thread do MQTT, e o hub pararia de receber
    try:
        processar(cliente, msg)
    except Exception:
        log.exception("falha ao processar mensagem de %s", msg.topic)


def processar(cliente, msg):
    if msg.topic.endswith("/status"):
        log.info("[STATUS] %s", msg.payload.decode())
        return

    try:
        ev = json.loads(msg.payload)
    except ValueError:
        log.warning("payload não é JSON válido em %s", msg.topic)
        return

    if msg.topic.startswith(PREFIXO_COMANDO + "/"):
        tratar_comando(cliente, msg.topic, ev)
        return
    if msg.topic.startswith(PREFIXO_SAIDA + "/"):
        restaurar_manutencao(msg.topic, ev)
        return

    problema = problema_no_evento(ev)
    if problema:
        log.warning("[REJEITADO] %s: %s", msg.topic, problema)
        return

    ativo = ativos.setdefault(ev["entityId"], Ativo(ev["entityId"]))

    if ev["eventId"] in ativo.vistos:
        return   # duplicado (reenvio QoS 1 do nó): descartado por idempotência
    ativo.vistos.add(ev["eventId"])
    # estado operacional retido no broker: é histórico, não prova que o nó está vivo
    if not getattr(msg, "retain", False):
        ativo.ultimo_evento = datetime.now(timezone.utc)

    tipo = ev["eventType"]
    if tipo == "medicao.vibracao":
        fonte = ev.get("temperaturaDe")
        ativo.temperatura_de = fonte if isinstance(fonte, str) and fonte != ativo.entity_id else None

    if tipo == "maquina.mudanca_operacao":
        ativo.estado_operacional = ev["data"]["estado"]
        log.info("[OPERACAO] %s -> %s", ativo.entity_id, ativo.estado_operacional)
        return

    if ev["quality"] != "VALIDO":
        log.info("[INVALIDO] %s %s: %s", ativo.entity_id, tipo, ev.get("motivo"))
        return

    ts = datetime.strptime(ev["eventTime"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    ativo.relogio = ts if ativo.relogio is None else max(ativo.relogio, ts)
    if tipo == "medicao.vibracao":
        ativo.vib.append((ts, ev["data"]))
        db.gravar_medicao(ev, ts)
    elif tipo == "medicao.temperatura":
        ativo.temp.append((ts, ev["data"]))
        ativo.tem_temperatura = True
        db.gravar_medicao(ev, ts)


def _entidade_do_topico(topico):
    partes = topico.split("/")
    return partes[1] if len(partes) == 3 else None


def tratar_comando(cliente, topico, cmd):
    entity_id = _entidade_do_topico(topico)
    acao = cmd.get("acao") if isinstance(cmd, dict) else None
    if entity_id not in ativos:
        log.warning("[COMANDO] ativo desconhecido %r: ignorado", entity_id)
        return
    if acao not in ("INICIAR_MANUTENCAO", "ENCERRAR_MANUTENCAO"):
        log.warning("[COMANDO] ação inválida %r para %s: ignorada", acao, entity_id)
        return

    ativo = ativos[entity_id]
    origem = str(cmd.get("origem", "desconhecida"))
    if acao == "INICIAR_MANUTENCAO":
        if ativo.manutencao is None:
            ativo.manutencao = {"desde": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                                "origem": origem}
    elif ativo.manutencao is not None:
        ativo.manutencao = None
        ativo.baseline = None
        ativo.vib, ativo.temp = [], []
    log.info("[COMANDO] %s %s (origem=%s)", acao, entity_id, origem)
    publicar_manutencao(cliente, ativo)
    ciclo(cliente)


def publicar_manutencao(cliente, ativo):
    payload = {"entityId": ativo.entity_id, "emManutencao": ativo.manutencao is not None,
               **(ativo.manutencao or {})}
    cliente.publish(topico_manutencao(ativo.entity_id), json.dumps(payload), qos=1, retain=True)


def restaurar_manutencao(topico, payload):
    entity_id = _entidade_do_topico(topico)
    if not entity_id or not topico.endswith("/manutencao") or not isinstance(payload, dict):
        return
    ativo = ativos.setdefault(entity_id, Ativo(entity_id))
    if payload.get("emManutencao"):
        if ativo.manutencao is None:
            ativo.manutencao = {"desde": payload.get("desde"), "origem": payload.get("origem")}
            log.info("[MANUTENCAO] %s restaurada do broker", entity_id)
    else:
        ativo.manutencao = None


def limite_janela(ativo, agora):
    referencia = ativo.relogio or agora
    return referencia - timedelta(seconds=JANELA_S)


def temperaturas(ativo, limite, agora=None):
    if ativo.tem_temperatura:
        return ativo.temp
    fonte = ativos.get(ativo.temperatura_de) if ativo.temperatura_de else None
    if fonte is not None and fonte.tem_temperatura:
        limite_fonte = limite_janela(fonte, agora) if agora is not None else limite
        return [x for x in fonte.temp if x[0] >= limite_fonte]
    return None


def avaliar(ativo, agora):
    """Regra de degradação sustentada."""
    limite = limite_janela(ativo, agora)
    ativo.vib = [x for x in ativo.vib if x[0] >= limite]
    ativo.temp = [x for x in ativo.temp if x[0] >= limite]

    if ativo.manutencao is not None:
        return "MANUTENCAO", {}

    if ativo.ultimo_evento is None or (agora - ativo.ultimo_evento).total_seconds() > SILENCIO_S:
        return "SEM_COMUNICACAO", {}

    temps = temperaturas(ativo, limite, agora)
    if len(ativo.vib) < MIN_VIB or (temps is not None and len(temps) < MIN_TEMP):
        return "DADOS_INSUFICIENTES", {}

    if ativo.estado_operacional == "DESLIGADA":
        return "NAO_AVALIAVEL", {}

    rms = [d["rms_resultante"] for _, d in ativo.vib]
    curtoses = [d["curtose"] for _, d in ativo.vib]
    delta_t = mean(d["delta_t"] for _, d in temps[-AMOSTRAS_DELTA_T:]) if temps is not None else None

    if ativo.baseline is None:
        ativo.baseline = {"rms": max(median(rms), RMS_BASE_MIN), "delta_t": delta_t}
        return "NORMAL", {}

    base = ativo.baseline
    if base["delta_t"] is None and delta_t is not None:
        base["delta_t"] = delta_t
    rms_norm = median(rms) / base["rms"]
    curtose_max = max(curtoses)
    excedentes = sum(1 for r in rms if r > RMS_EXCEDENTE_MULT * base["rms"])
    _, ultima = max(ativo.vib, key=lambda x: x[0])
    metricas = {"rmsNorm": round(ultima["rms_resultante"] / base["rms"], 3), "curtoseMax": curtose_max}
    termico_critico = termico_atencao = False
    if delta_t is not None:
        metricas["deltaT"] = round(delta_t, 2)
        termico_critico = delta_t >= base["delta_t"] + DELTA_T_CRITICO
        termico_atencao = delta_t >= base["delta_t"] + DELTA_T_ATENCAO

    if rms_norm >= RMS_NORM_CRITICO and (curtose_max >= CURTOSE_CRITICO or termico_critico):
        return "CRITICO", metricas
    if excedentes >= EXCEDENTE_FRACAO * len(rms) or termico_atencao:
        return "ATENCAO", metricas
    return "NORMAL", metricas


def ciclo(cliente):
    agora = datetime.now(timezone.utc)
    for ativo in list(ativos.values()):
        decisao, metricas = avaliar(ativo, agora)
        payload = {"entityId": ativo.entity_id, "decisao": decisao,
                   "timestamp": agora.strftime("%Y-%m-%dT%H:%M:%SZ"), **metricas}
        cliente.publish(f"{PREFIXO_SAIDA}/{ativo.entity_id}/decisao", json.dumps(payload),
                        qos=1, retain=True)
        if decisao != ativo.ultima_decisao:
            log.info("[DECISAO] %s -> %s", ativo.entity_id, decisao)
            ativo.ultima_decisao = decisao
            db.gravar_decisao(ativo.entity_id, decisao, agora, metricas)


def conectar(cliente, espera_s=3):
    while True:
        try:
            cliente.connect(MQTT_HOST, MQTT_PORTA, keepalive=60)
            return
        except OSError as e:
            log.warning("broker %s:%d indisponível (%s); nova tentativa em %d s",
                        MQTT_HOST, MQTT_PORTA, e, espera_s)
            time.sleep(espera_s)


def main():
    db.iniciar()
    cliente = mqtt.Client(client_id="pdm-consumer",
                           callback_api_version=mqtt.CallbackAPIVersion.VERSION2)
    cliente.username_pw_set(MQTT_USUARIO, MQTT_SENHA)
    cliente.on_connect = ao_conectar
    cliente.on_message = ao_receber
    conectar(cliente)
    cliente.loop_start()
    log.info("consumer rodando, broker %s:%d", MQTT_HOST, MQTT_PORTA)
    try:
        while True:
            time.sleep(PASSO_S)
            ciclo(cliente)
    except KeyboardInterrupt:
        pass
    finally:
        cliente.loop_stop()
        cliente.disconnect()


if __name__ == "__main__":
    main()
