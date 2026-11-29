# GSNES — Console Super Nintendo Portátil

[![Versão](https://img.shields.io/badge/versão-0.8.1-22c55e?style=flat-square)](#histórico-de-versões)
[![Plataformas](https://img.shields.io/badge/plataformas-Android%20APK%20%7C%20PWA%20%7C%20iOS%20%7C%20Desktop-3b82f6?style=flat-square)](#como-usar)

O **GSNES** é um console portátil completo de **Super Nintendo (SNES)** construído em **WebAssembly (C/C++ compilado com Emscripten)**, rodando 100% localmente no dispositivo (sem depender de servidores externos para emulação), disponível como **PWA** (iOS, Android e Desktop) e **APK nativo para Android** via Capacitor.

---

## Principais Recursos

- **Emulação Dual-Core em WebAssembly (100% Offline):**
  - **Snes9x 2010 (Leve):** foco em 60 FPS estáveis e economia de bateria.
  - **Snes9x 1.63 (HD):** maior precisão de emulação para jogos exigentes.
- **5 Interfaces Inspiradas em Consoles:**
  - *Aurora 360*, *Switch*, *PS5*, *Steam Deck* e *Xbox Series*, cada uma com visual próprio, sons dedicados e suporte a Wallpaper personalizado.
- **Controles Pro (Multi-Touch, Teclado e Bluetooth 2P):**
  - Motor multi-touch simultâneo (suporta 3–4 dedos ao mesmo tempo e rolagem do polegar em `Y+B`/`A`/`X`).
  - Formato de botões selecionável (**Nintendo**, **Xbox** ou **PlayStation**).
  - Remapeamento completo de teclado e controles Bluetooth, suporte a **2 Jogadores locais**, **Auto-Run**, **Botão Combo (Y+B)**, **Vibração Tátil (Haptic)** e editor livre de posição/escala/opacidade.
- **Recursos de Emulador Clássicos:**
  - **Save States (6 slots com miniatura)** + **Quick Resume automático**.
  - **Rewind (retroceder em tempo real)** e **Fast-Forward (2x / 3x)**.
  - **Cheats nativos** (Game Genie & Pro Action Replay).
  - **Patcher integrado** para ROM hacks (`.ips` e `.bps`).
  - **Contador de FPS** opcional, filtros de tela (**Pixel**, **CRT**, **Suave**) e proporções (**4:3**, **16:9**, **Cheia**).
  - **Configurações Gerais vs. Por Jogo**, além de **Sair Sem Salvar** com confirmação.
- **Perfis, Conquistas & Nuvem:**
  - Múltiplos perfis locais com recorte circular de foto da galeria.
  - Sistema local de **Conquistas & Gamerscore**.
  - **Minha Nuvem (OneDrive & Google Drive):** conecte sua própria pasta na nuvem para visualizar jogos com capa antes de baixar ou jogar direto na RAM.
- **APK Nativo Android (Capacitor):**
  - Reconhecido como **Jogo** pelo Android (`isGame` / `appCategory="game"`).
  - **Tela Cheia Imersiva** com adaptação automática para câmera frontal / notch (*Display Cutout*).
  - **Armazenamento Persistente Nativo** + integração com pasta real de ROMs via *Storage Access Framework (SAF)* + Backup/Restauração completa em `.json`.

---

## Como Usar

- **Web / PWA (iOS, Android, PC):** [nicolasgsilva.github.io/gsnes](https://nicolasgsilva.github.io/gsnes/)
- **APK Android (Download Direto):** [GitHub Releases (`latest`)](https://github.com/NicolasGSilva/gsnes/releases/latest)

> **Aviso Legal:** O GSNES é um projeto de código aberto voltado exclusivamente à preservação e uso pessoal. **Nenhuma ROM, BIOS ou arquivo proprietário é distribuído com o aplicativo.** O usuário deve fornecer suas próprias cópias legais de jogos.

---

## Controle de Versionamento (`MAJOR.MINOR.PATCH`)

O projeto segue o padrão **Semantic Versioning (`0.0.0`)**:
- **MAJOR (`X.0.0`):** lançamentos principais / mudanças estruturais.
- **MINOR (`0.X.0`):** novas funcionalidades e fases concluídas.
- **PATCH (`0.0.X`):** correções de bugs e ajustes pontuais.

### Histórico de Versões

- **`0.8.1`** — *Atualizações sem Desinstalar, Proteção ao Voltar & Correção de Configurações Gerais*
  - **Assinatura permanente do APK (`gsnes-debug.keystore`):** futuras atualizações instalam diretamente por cima da versão anterior sem precisar desinstalar e sem perder dados.
  - **Backup automático na pasta SAF do usuário (`GSNES_Data`):** perfis e saves `.srm` sobrevivem até mesmo a uma desinstalação completa quando a pasta de jogos está vinculada.
  - **Proteção contra fechamento acidental ao arrastar para voltar (Android):** durante o jogo abre o Menu Guia pausando o jogo com segurança; na biblioteca pede confirmação antes de fechar o app.
  - **Correção das Configurações Gerais:** configurações globais (Filtro, Proporção, Touch, FPS, Vibração, Auto-Run) agora permanecem intactas ao iniciar qualquer jogo.
  - **Tela limpa durante o jogo:** removido o símbolo circular `G` flutuando sobre a tela, substituído por um botão discreto `☰ Menu` alinhado no topo.
- **`0.8.0`** — *Polimento Mobile, Tela Cheia Nativa, Multi-Touch Pro & Armazenamento Persistente*
  - Modo **Tela Cheia Imersiva** nativo no Android, categoria **Jogo** (`appCategory="game"`) e adaptação automática para câmera/notch (*Display Cutout*).
  - **Armazenamento Persistente Nativo** no Android (`GsnesFolderPlugin`) + Backup/Restauração `.json` (evita perda de dados por limpeza de cache).
  - Novo motor **Multi-Touch Pro** com suporte a múltiplos botões simultâneos e rolagem de polegar.
  - **Configurações e Menu Guia reorganizados por categorias** (*Vídeo*, *Controles* separados em *Touch / Teclado / Controle BT*, *Interface* e *Dados*).
  - Remoção do botão flutuante de Touch durante o jogo (movido para Configurações e Menu Guia).
  - Correção do download de capas (CDN primário `raw.githubusercontent.com` + fallback direto + correção *Aladdin*), remoção da barra verde superior fantasma, centralização inicial do carrossel, estrela de Favoritos ampliada, editor simplificado apenas para Capa e **Contador de FPS** + **Vibração Tátil**.
  - Remoção de qualquer link pessoal da nuvem (cada usuário configura o seu).
- **`0.7.0`** — *Área de Download / Minha Nuvem*
  - Integração client-side com **OneDrive** (Microsoft Graph) e **Google Drive** (API v3), pré-visualização de capas, download offline e modo **Jogar Agora** direto na RAM.
- **`0.6.0`** — *Conquistas, Cheats & Polimento de Biblioteca*
  - Sistema local de **Conquistas & Gamerscore** (11 conquistas), suporte nativo a **Game Genie / PAR** nos dois núcleos WASM e melhorias na tela inicial.
- **`0.5.0`** — *Personalidade das Interfaces, Configurações Gerais vs. Por Jogo & Foto de Perfil*
  - Recorte circular de foto de perfil, Wallpapers, sons customizáveis, trava de orientação, saída sem salvar com confirmação e separação de configurações globais vs. por jogo.
- **`0.4.0`** — *Controles Pro & Multiplayer Local 2P*
  - Formatos de botão Nintendo/Xbox/PlayStation, remapeamento de teclado e controle Bluetooth, editor de layout touch e 2 jogadores locais.
- **`0.3.0`** — *Segundo Núcleo HD & Pasta Real Android (SAF)*
  - Compilação do segundo núcleo **Snes9x 1.63 HD** em WebAssembly, plugin nativo `GsnesFolderPlugin` (Android SAF) e build automático de APK no GitHub Actions.
- **`0.2.0`** — *Launcher Multi-Temas, Capas Paralelas & Patcher*
  - 5 temas de console, busca paralela de capas, descompressão `.zip`, patcher `.ips`/`.bps`, Rewind e Fast-Forward.
- **`0.1.0`** — *Núcleo Base Snes9x WebAssembly & PWA*
  - Primeira versão funcional do núcleo `snes9x2010` compilado em WASM, IndexedDB, perfis locais e Save States.
