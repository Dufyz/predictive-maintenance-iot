const CONFIG = {
    MQTT_BROKER_URL: 'ws://localhost:9001',

    MQTT_USER: 'admin',
    MQTT_PASS: 'admin123',

    MQTT_TOPIC: 'consumer/+/decisao',
    TOPICO_COMANDO: (entityId) => `app/${entityId}/comando`,
    ESPERA_COMANDO_MS: 8000,

    MAX_PONTOS: 90,
    MAX_HISTORICO: 8,
    LIMITE_DESATUALIZADO_MS: 8000,

    DECISAO_META: {
        'NORMAL': { cssClass: 'state-normal', label: 'Normal', cor: '#2f9e6b' },
        'ATENCAO': { cssClass: 'state-atencao', label: 'Atenção', cor: '#d08a12' },
        'CRITICO': { cssClass: 'state-critico', label: 'Crítico', cor: '#d64545' },
        'SEM_COMUNICACAO': { cssClass: 'state-desconectado', label: 'Sem sinal', cor: '#c0612b' },
        'DADOS_INSUFICIENTES': { cssClass: 'state-aguardando', label: 'Baseline', cor: '#5b7bb5' },
        'NAO_AVALIAVEL': { cssClass: 'state-desligado', label: 'Desligada', cor: '#8a8f98' },
        'MANUTENCAO': { cssClass: 'state-manutencao', label: 'Manutenção', cor: '#7c6bb8' }
    }
};

CONFIG.CLASSES = Object.values(CONFIG.DECISAO_META).map(m => m.cssClass);
