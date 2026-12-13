const mqttStatusEl = document.getElementById('mqtt-status');
const gridEl = document.getElementById('assets-grid');
const vazioEl = document.getElementById('vazio');

const ativos = {};
const clientId = 'dashboard_' + Math.random().toString(16).substring(2, 8);

const client = mqtt.connect(CONFIG.MQTT_BROKER_URL, {
    username: CONFIG.MQTT_USER,
    password: CONFIG.MQTT_PASS,
    clientId
});

function status(texto, online) {
    mqttStatusEl.textContent = texto;
    mqttStatusEl.className = 'conexao ' + (online ? 'status-online' : 'status-offline');
}

client.on('connect', () => {
    status('Broker Online', true);
    client.subscribe(CONFIG.MQTT_TOPIC);
});

client.on('close', () => status('Broker Offline', false));

client.on('error', (err) => {
    console.error('Erro MQTT:', err);
    status('Erro de Conexão', false);
});

client.on('message', (topic, message) => {
    try {
        renderizar(JSON.parse(message.toString()));
    } catch (e) {
        console.error('Falha ao processar JSON:', e);
    }
});

function valorOuNulo(v) {
    return typeof v === 'number' ? v : null;
}

function formatar(v, sufixo = '') {
    return typeof v === 'number' ? `${v}${sufixo}` : '--';
}

function corVar(nome, padrao) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(nome).trim();
    return v || padrao;
}

const linhaBaseline = {
    id: 'linhaBaseline',
    afterDatasetsDraw(chart) {
        const y = chart.scales.y;
        if (!y || 1 < y.min || 1 > y.max) return;
        const { ctx, chartArea } = chart;
        const py = y.getPixelForValue(1);
        ctx.save();
        ctx.strokeStyle = corVar('--texto-2', '#5f646b');
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(chartArea.left, py);
        ctx.lineTo(chartArea.right, py);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = ctx.strokeStyle;
        ctx.font = '11px system-ui, sans-serif';
        ctx.fillText('baseline', chartArea.left + 4, py - 4);
        ctx.restore();
    }
};

function criarGrafico(canvas, cor, casas, comBaseline) {
    const grade = corVar('--grade', '#ececea');
    const texto = corVar('--texto-3', '#9a9ea4');
    return new Chart(canvas, {
        type: 'line',
        data: {
            labels: [],
            datasets: [{ data: [], borderColor: cor, borderWidth: 1.75, tension: 0,
                         pointRadius: 0, pointHoverRadius: 4, spanGaps: false }]
        },
        options: {
            animation: false,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: { display: false },
                tooltip: { displayColors: false,
                           callbacks: { label: (c) => c.parsed.y === null ? '--' : c.parsed.y.toFixed(casas) } }
            },
            scales: {
                x: { grid: { display: false }, border: { color: grade },
                     ticks: { color: texto, maxTicksLimit: 8, maxRotation: 0, font: { size: 11 } } },
                y: { position: 'right', grid: { color: grade }, border: { display: false },
                     ticks: { color: texto, maxTicksLimit: 6, font: { size: 11 },
                              callback: (v) => Number(v).toFixed(casas) },
                     afterDataLimits: comBaseline ? (s) => {
                         s.min = Math.min(s.min, 0.9);
                         s.max = Math.max(s.max, 1.1);
                     } : undefined }
            }
        },
        plugins: comBaseline ? [linhaBaseline] : []
    });
}

function criarAtivo(entityId) {
    const card = document.createElement('article');
    card.className = 'asset-card';
    card.innerHTML = `
        <div class="asset-header">
            <h2 class="asset-title"></h2>
            <span class="decisao"><span class="quadrado"></span><span class="decisao-badge"></span></span>
        </div>
        <div class="metrics">
            <div class="metric-box">
                <div class="metric-label">RMS norm.</div>
                <div class="metric-value rms-val">--</div>
            </div>
            <div class="metric-box">
                <div class="metric-label">ΔT (°C)</div>
                <div class="metric-value temp-val">--</div>
            </div>
            <div class="metric-box">
                <div class="metric-label">Curtose máx.</div>
                <div class="metric-value curtose-val">--</div>
            </div>
        </div>
        <div class="chart-titulo"><span>RMS normalizado</span><span class="atual atual-rms">--</span></div>
        <div class="chart-box sem-dados"><canvas class="canvas-rms"></canvas></div>
        <div class="chart-titulo"><span>ΔT carcaça − ambiente</span><span class="atual atual-temp">--</span></div>
        <div class="chart-box sem-dados"><canvas class="canvas-temp"></canvas></div>
        <h3 class="historico-titulo">Mudanças de estado</h3>
        <ul class="historico"></ul>
        <div class="manutencao">
            <button type="button" class="btn-manutencao">Iniciar manutenção</button>
            <p class="manutencao-hint"></p>
        </div>
        <div class="timestamp"></div>
    `;
    card.querySelector('.asset-title').textContent = entityId;
    gridEl.appendChild(card);
    vazioEl.hidden = true;

    const ativo = {
        card,
        graficoRms: criarGrafico(card.querySelector('.canvas-rms'), corVar('--rms', '#2b6cb0'), 2, true),
        graficoTemp: criarGrafico(card.querySelector('.canvas-temp'), corVar('--temp', '#c2621d'), 1, false),
        ultimaDecisao: null,
        ultimaMsg: Date.now(),
        pendente: null,
        timerPendente: null
    };
    card.querySelector('.btn-manutencao').addEventListener('click', () => comandarManutencao(entityId));
    ativos[entityId] = ativo;
    atualizarBotao(ativo);
    return ativo;
}

function adicionarPonto(grafico, hora, valor) {
    grafico.data.labels.push(hora);
    grafico.data.datasets[0].data.push(valor);
    if (grafico.data.labels.length > CONFIG.MAX_PONTOS) {
        grafico.data.labels.shift();
        grafico.data.datasets[0].data.shift();
    }
    grafico.update();
    const validos = grafico.data.datasets[0].data.filter(v => v !== null).length;
    grafico.canvas.parentElement.classList.toggle('sem-dados', validos < 2);
}

function atualizarBotao(ativo, aviso = '') {
    const emManutencao = ativo.ultimaDecisao === 'MANUTENCAO';
    const btn = ativo.card.querySelector('.btn-manutencao');
    const hint = ativo.card.querySelector('.manutencao-hint');
    btn.disabled = !!ativo.pendente;
    btn.classList.toggle('ativo', emManutencao);
    btn.textContent = ativo.pendente ? 'Aguardando o hub…'
        : emManutencao ? 'Encerrar manutenção' : 'Iniciar manutenção';
    hint.classList.toggle('erro', !!aviso);
    hint.textContent = aviso || (emManutencao
        ? 'Diagnóstico suspenso, LED da máquina piscando. Ao encerrar, o hub reaprende a baseline.'
        : 'Suspende o diagnóstico e sinaliza a manutenção no LED da máquina.');
}

function comandarManutencao(entityId) {
    const ativo = ativos[entityId];
    if (!ativo || ativo.pendente) return;
    if (!client.connected) {
        atualizarBotao(ativo, 'Sem conexão com o broker.');
        return;
    }
    const acao = ativo.ultimaDecisao === 'MANUTENCAO' ? 'ENCERRAR_MANUTENCAO' : 'INICIAR_MANUTENCAO';
    client.publish(CONFIG.TOPICO_COMANDO(entityId),
        JSON.stringify({ acao, origem: clientId, timestamp: new Date().toISOString() }), { qos: 1 });
    ativo.pendente = acao;
    ativo.timerPendente = setTimeout(() => {
        ativo.pendente = null;
        atualizarBotao(ativo, 'O hub não confirmou o comando. Tente de novo.');
    }, CONFIG.ESPERA_COMANDO_MS);
    atualizarBotao(ativo);
}

function atualizarResumo() {
    const c = { total: 0, NORMAL: 0, ATENCAO: 0, CRITICO: 0 };
    Object.values(ativos).forEach(a => {
        c.total++;
        if (a.ultimaDecisao in c) c[a.ultimaDecisao]++;
    });
    const definir = (id, n) => {
        const el = document.getElementById(id);
        el.textContent = n;
        el.classList.toggle('zero', n === 0);
    };
    definir('n-total', c.total);
    definir('n-normal', c.NORMAL);
    definir('n-atencao', c.ATENCAO);
    definir('n-critico', c.CRITICO);
}

function renderizar(dados) {
    const ativo = ativos[dados.entityId] || criarAtivo(dados.entityId);
    const { card } = ativo;
    const meta = CONFIG.DECISAO_META[dados.decisao] || CONFIG.DECISAO_META['DADOS_INSUFICIENTES'];
    const hora = new Date(dados.timestamp).toLocaleTimeString();
    const rms = valorOuNulo(dados.rmsNorm);
    const temp = valorOuNulo(dados.deltaT);

    ativo.ultimaMsg = Date.now();
    card.classList.remove('desatualizado');

    card.querySelector('.decisao-badge').textContent = meta.label;
    card.querySelector('.rms-val').textContent = formatar(dados.rmsNorm, '×');
    card.querySelector('.temp-val').textContent = formatar(dados.deltaT);
    card.querySelector('.curtose-val').textContent = formatar(dados.curtoseMax);
    card.querySelector('.atual-rms').textContent = rms === null ? '--' : `${rms.toFixed(2)}×`;
    card.querySelector('.atual-temp').textContent = temp === null ? '--' : `${temp.toFixed(1)} °C`;
    card.querySelector('.timestamp').textContent = `Última atualização: ${hora}`;

    CONFIG.CLASSES.forEach(cls => card.classList.remove(cls));
    card.classList.add(meta.cssClass);

    adicionarPonto(ativo.graficoRms, hora, rms);
    adicionarPonto(ativo.graficoTemp, hora, temp);

    if (dados.decisao !== ativo.ultimaDecisao) {
        const item = document.createElement('li');
        item.innerHTML = '<span class="h-hora"></span><span class="quadrado"></span><span class="h-txt"></span>';
        item.querySelector('.h-hora').textContent = hora;
        item.querySelector('.quadrado').style.backgroundColor = meta.cor;
        item.querySelector('.h-txt').textContent = meta.label;
        const lista = card.querySelector('.historico');
        lista.prepend(item);
        while (lista.children.length > CONFIG.MAX_HISTORICO) lista.lastChild.remove();
        ativo.ultimaDecisao = dados.decisao;
        atualizarBotao(ativo);
        atualizarResumo();
    }

    // o comando só é confirmado quando o hub entra (ou sai) de manutenção
    if (ativo.pendente && (ativo.pendente === 'INICIAR_MANUTENCAO') === (dados.decisao === 'MANUTENCAO')) {
        clearTimeout(ativo.timerPendente);
        ativo.pendente = null;
        atualizarBotao(ativo);
    }
}

setInterval(() => {
    Object.values(ativos).forEach(a => {
        a.card.classList.toggle('desatualizado', Date.now() - a.ultimaMsg > CONFIG.LIMITE_DESATUALIZADO_MS);
    });
}, 1000);
