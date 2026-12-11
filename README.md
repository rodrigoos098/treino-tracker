# Treino Tracker

PWA pessoal para acompanhar o programa Powerbuilding 4+1. Registra repetições, carga, RIR e notas; salva no dispositivo (IndexedDB + localStorage) e mostra evolução. Funciona offline após a primeira visita. Vídeos externos exigem internet.

## Funcionalidades

- **Hoje** — prévia do dia, treino em foco, lista reordenável, referência da série anterior, técnica, substituições, notas e calculadora de rampa e anilhas.
- **Programa** — plano completo, caderno, técnicas e links de vídeos.
- **Evolução** — volume semanal, consistência, PRs recentes, força estimada, séries pelo grupo muscular principal e frequência em 16 semanas. Em **Por exercício**, gráficos com filtros 30d / 90d / tudo.
- **Histórico** — calendário mensal, sessões e sequência de semanas com os quatro treinos principais concluídos. A semana começa na segunda-feira; Arms conta no volume, mas não é obrigatório para a meta.
- **Engrenagem no topo** — tema, descanso padrão, vibração, som, tela ligada, backup JSON e lembrete semanal.

## Durante o treino

1. Em **Hoje**, toque em **Iniciar treino**. Use **Lista** para pular ou reordenar exercícios sem alterar o programa.
2. Registre a série e toque em **Concluir série**. O descanso começa na barra inferior. Para corrigir uma série concluída, expanda-a e toque em **Desmarcar e editar**.
3. Em **Progressão**, ajuste o incremento por movimento e compare as três últimas sessões registradas. O aumento exige todas as séries válidas confirmadas, com carga, repetições e RIR compatíveis com a prescrição. No Power, o top set deve chegar ao topo da faixa e os back-offs devem cumprir o mínimo com carga menor. Alertas de estagnação e possível deload são indicativos e não alteram o plano.
4. **Finalizar e salvar** permite revisar um treino parcial. Só as séries confirmadas entram nas métricas. A rotação avança ao salvar o dia programado. O resumo compara duração e volume com a sessão anterior do mesmo treino.

O rascunho da sessão ativa fica em `tt_active_draft_v1` por até 18 horas desde a última gravação, fora do backup. Ao reabrir, o app recupera as séries, as notas, as substituições, a ordem, o exercício selecionado e o descanso restante. O armazenamento mantém compatibilidade com o campo `rpe` dos backups antigos (RIR = 10 − RPE).

## Uso local

```bash
python -m http.server 8080
# ou
npx serve .
```

Acesse `http://localhost:8080`. O service worker só funciona em HTTPS ou `localhost`.
Para rodar os testes de regressão, use `node --test scripts/test_*.mjs` com Node.js 22 ou superior.

## Deploy no GitHub Pages

1. Push para `main`
2. **Settings → Pages → Deploy from branch → main / (root)**
3. URL: `https://SEU_USUARIO.github.io/treino-tracker/`

## Instalar (PWA)

- **Android:** menu → Adicionar à tela inicial / Instalar app
- **iPhone:** Compartilhar → Adicionar à Tela de Início

## Dados e backup

Chaves estáveis (`tt_plan_v1`, `tt_logs_v1`, `tt_cfg_v1`, `tt_sessions_v1`). Deploys do PWA **não** apagam o histórico.

Use **Engrenagem → Exportar backup** periodicamente. Há lembrete se o último export tiver mais de 7 dias.

## Plano padrão

Powerbuilding 4+1: Legs, Push, Pull e Powerlift Day (sexta), mais o Dia 5 opcional Arms & Yoke. Na hipertrofia, em geral 1 rampa (8/6/4/2) e 2 séries válidas. No Powerlift, top set `1×3–5` (ou a faixa da semana) mais back-off.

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
