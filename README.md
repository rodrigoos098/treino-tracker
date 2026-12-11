# Treino Tracker

PWA pessoal para acompanhar treinos (PPL/UL ou planos custom). Registra reps, carga, RPE e notas; salva no dispositivo (IndexedDB + localStorage) e mostra evolução. Funciona offline após a primeira visita.

## Funcionalidades

- **Hoje** — sessão com cronômetro, descanso com som e vibração, check por série, steppers +/−, pills de RIR, referência da série anterior, nota do exercício para a semana seguinte, calculadora de rampa e anilhas, PR e sugestão de progressão (hipertrofia e top set do Powerlift)
- **Programa** — Powerbuilding 4+1 somente leitura, com consulta do caderno
- **Evolução** — gráficos com filtro 30d / 90d / tudo e marcadores de PR
- **Histórico** — sessões, resumo semanal e checklist dos dias (Legs, Push, Pull, Power, Arms +)
- **Config** — tema, descanso padrão, vibração, som, wake lock, backup JSON e lembrete semanal

O rascunho da sessão ativa fica em `tt_active_draft_v1` (separado das chaves de histórico) e volta depois de um reload. A rotação avança ao salvar o dia programado.

## Uso local

```bash
python -m http.server 8080
# ou
npx serve .
```

Acesse `http://localhost:8080`. O service worker só funciona em HTTPS ou `localhost`.

## Deploy no GitHub Pages

1. Push para `main`
2. **Settings → Pages → Deploy from branch → main / (root)**
3. URL: `https://SEU_USUARIO.github.io/treino-tracker/`

## Instalar (PWA)

- **Android:** menu → Adicionar à tela inicial / Instalar app
- **iPhone:** Compartilhar → Adicionar à Tela de Início

## Dados e backup

Chaves estáveis (`tt_plan_v1`, `tt_logs_v1`, `tt_cfg_v1`, `tt_sessions_v1`). Deploys do PWA **não** apagam o histórico.

Use **Config → Exportar backup** periodicamente. Há lembrete se o último export tiver mais de 7 dias.

## Plano padrão

Powerbuilding 4+1: Legs, Push, Pull e Powerlift Day (sexta), mais o Dia 5 opcional Arms & Yoke. Na hipertrofia, 1 rampa (8/6/4/2) e 2 séries válidas. No Powerlift, top set `1×3–5` (ou a faixa da semana) mais back-off. A aba Consulta abre o caderno, e a calculadora de rampa/anilhas fica no card do exercício.

## Estrutura

```
treino-tracker/
├── index.html
├── css/app.css
├── js/
│   ├── app.js
│   ├── store.js
│   ├── plan.js
│   ├── session.js
│   ├── charts.js
│   ├── defaults.js
│   ├── utils.js
│   └── ui/
├── sw.js
├── manifest.webmanifest
├── icons/
└── README.md
```

Deploy estático (sem build). Módulos ES nativos.
