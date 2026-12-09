<p align="center">
  <img src="./icon-192.png" alt="GSNES Official Logo" width="128" />
</p>

# GSNES — Console Portátil 16-bit

[![Versão](https://img.shields.io/badge/versão-2.0.0-22c55e?style=flat-square)](#histórico-de-versões)
[![Plataformas](https://img.shields.io/badge/plataformas-Android%20APK%2FAAB%20%7C%20PWA%20%7C%20iOS%20%7C%20Desktop-3b82f6?style=flat-square)](#como-usar)
[![Privacidade](https://img.shields.io/badge/privacidade-100%25%20offline%20%7C%20sem%20anúncios-10b981?style=flat-square)](https://nicolasgsilva.github.io/gsnes/privacy.html)

O **GSNES** é um console portátil completo de **16-bit (SNES)** construído em **WebAssembly (C/C++ compilado com Emscripten)**, rodando **100% localmente e offline**, gratuito, sem anúncios e disponível como **PWA** (iOS, Android e Desktop) e **APK/AAB nativo para Android** via Capacitor.

---

## Principais Recursos

- **Emulação Dual-Core em WebAssembly (100% Offline):**
  - **Snes9x 2010 (Leve):** foco em 60 FPS estáveis e economia de bateria.
  - **Snes9x 1.63 (HD):** maior precisão de emulação para jogos exigentes.
- **5 Interfaces Personalizáveis:**
  - *Aurora Classic*, *Neon Handheld*, *Horizon Glass*, *Deck Dark* e *Series Blade*, cada uma com identidade visual própria, sons dedicados e suporte a Wallpaper personalizado.
- **Controles Pro (Multi-Touch, Teclado e Bluetooth 2P):**
  - Motor multi-touch simultâneo (suporta 3–4 dedos ao mesmo tempo e rolagem do polegar).
  - Formatos de botão selecionáveis (**Clássico**, **Moderno** e **Símbolos**).
  - Remapeamento completo de teclado e controles Bluetooth, auto-ocultar/restaurar touch ao conectar/desconectar controle, gatilhos `L2`/`R2` para Rewind e Fast-Forward, **2 Jogadores locais**, **Auto-Run**, **Vibração Tátil (Haptic)** e editor livre de layout.
- **Recursos Clássicos de Emulador:**
  - **Save States (6 slots com miniatura)** + **Quick Resume automático**.
  - **Rewind** e **Fast-Forward (2x / 3x)**, **Cheats nativos** (Game Genie / PAR), **Patcher integrado** (`.ips` / `.bps`), **Contador de FPS**, filtros (**Pixel**, **CRT**, **Suave**) e **Configurações Gerais vs. Por Jogo**.
- **Perfis, Conquistas & Nuvem Opcional:**
  - Múltiplos perfis locais com foto recortada da galeria, **Conquistas & Gamerscore** locais e integração opcional com **OneDrive** e **Google Drive** pessoais.
- **Android Nativo (APK & Google Play AAB):**
  - Reconhecido como **Jogo** (`isGame` / `appCategory="game"`), **Tela Cheia Imersiva** com suporte a câmera/notch (*Display Cutout*), proteção no gesto **Voltar**, **Armazenamento Persistente Nativo** + espelhamento na pasta SAF do usuário e **Backup/Restauração `.json`**.

---

## Como Usar

- **Web / PWA (iOS, Android, PC):** [nicolasgsilva.github.io/gsnes](https://nicolasgsilva.github.io/gsnes/)
- **Android APK / AAB (Download Direto):** [GitHub Releases (`latest`)](https://github.com/NicolasGSilva/gsnes/releases/latest)
- **Política de Privacidade:** [nicolasgsilva.github.io/gsnes/privacy.html](https://nicolasgsilva.github.io/gsnes/privacy.html)

---

## Publicação na Google Play Store (`.aab`)

O workflow [build-android.yml](.github/workflows/build-android.yml) gera automaticamente o pacote **`GSNES.aab`** pronto para envio no Google Play Console. Para assinar com sua chave de produção privada da Play Store:
1. Gere uma keystore privada localmente:
   ```bash
   keytool -genkeypair -v -keystore gsnes-release.keystore -alias gsnes -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Converta para Base64 (`base64 -w 0 gsnes-release.keystore`) e cadastre estes **4 Secrets** em *Settings → Secrets and variables → Actions* no GitHub:
   - `KEYSTORE_BASE64`
   - `KEYSTORE_PASSWORD`
   - `KEY_ALIAS`
   - `KEY_PASSWORD`
3. Faça um push ou execute o workflow manualmente — o `GSNES.aab` sairá assinado em modo `release` pronto para o Google Play Console.

> **Aviso Legal & Licenças:** O GSNES é **100% gratuito e sem anúncios** (em conformidade com a licença não-comercial do **Snes9x**). **Nenhuma ROM, BIOS ou arquivo protegido por direitos autorais é distribuído com o aplicativo.**

---

## Controle de Versionamento (`MAJOR.MINOR.PATCH`)

### Histórico de Versões

- **`2.0.0`** — *Edição Completa: Turbo, Volume, Screenshot, Slow-Mo, LCD/1:1, Cloud Save Sync, RetroAchievements & Netplay P2P*
  - **Botões Turbo / Autofire (`Y`, `B`, `A`, `X`)** globais e por jogo.
  - **Controle de Volume (`0%–100%`)**, **Captura de Tela PNG (2x)** com 1 toque e **Slow-Motion (`0.5x`)** junto ao Fast-Forward (`1x/2x/3x`).
  - **Novos modos de vídeo:** filtro **LCD Grid** e proporção **Pixel Perfeito (`1:1` Integer Scale)**.
  - **Sincronização de Saves na Nuvem (`gsnes-cloud-saves.json`)** via OneDrive e Google Drive (envie/baixe perfis e `.srm` entre celular e PC).
  - **RetroAchievements (`retroach.js`):** hash MD5 nativo + login na conta `retroachievements.org` e lista oficial de troféus do jogo.
  - **Multiplayer Online P2P (`netplay.js`):** conexão direta WebRTC (sem servidor) com código de sala entre Host (P1) e Jogador 2.
  - **Navegação 100% por Controle Bluetooth** dentro de todos os modais e Menu Guia (pronto para TV / sala).
- **`1.0.2`** — *Ícone Oficial "GSNES Emulador" & Mini Tutorial Interativo em 4 Passos (com opção Não mostrar novamente)*
- **`1.0.0`** — *Lançamento Estável & Pronto para Google Play Store*
  - **Conformidade Google Play:** Política de Privacidade pública (`privacy.html`), tela **Sobre & Licenças** open-source, nomes de temas/botões livres de marcas registradas de terceiros e **Onboarding** de boas-vindas na primeira abertura.
  - **Build de Produção `.aab` + `.apk`:** workflow atualizado para gerar ambos os pacotes (com suporte a Release Keystore via GitHub Secrets).
  - **Polimento Bluetooth & Desktop:** reativação automática do touch ao desconectar controle Bluetooth, gatilhos `L2`/`R2` para Rewind/Fast-Forward, zona morta refinada nos analógicos e **trava de zoom acidental no PC** (`Ctrl+Scroll` / pinça no touchpad).
- **`0.8.2`** — *Correção de Vídeo no Android WebView & Sons do Launcher*
  - Renderização direta via `ctx.putImageData()`, canvas com preenchimento absoluto (`object-fit: contain`) e desbloqueio assíncrono do `AudioContext` em `sfx.js`.
- **`0.8.1`** — *Atualizações sem Desinstalar, Proteção ao Voltar & Configurações Gerais*
  - Assinatura permanente (`gsnes-debug.keystore`), espelhamento de dados na pasta SAF (`GSNES_Data`), guarda no gesto Voltar do Android e barra de jogo limpa.
- **`0.8.0`** — *Tela Cheia Imersiva, Modo Jogo, Multi-Touch Pro & Configurações por Categoria*
- **`0.7.0`** — *Área de Download / Minha Nuvem (OneDrive & Google Drive)*
- **`0.6.0`** — *Conquistas (Gamerscore) & Cheats Nativos (Game Genie / PAR)*
- **`0.5.0`** — *Personalidade das Interfaces, Configurações Gerais vs. Por Jogo & Foto de Perfil*
- **`0.4.0`** — *Controles Pro & Multiplayer Local 2P*
- **`0.3.0`** — *Segundo Núcleo Snes9x 1.63 HD & Pasta Real Android (SAF)*
- **`0.2.0`** — *Launcher Multi-Temas, Capas Paralelas & Patcher `.ips`/`.bps`*
- **`0.1.0`** — *Núcleo Base Snes9x 2010 em WebAssembly & PWA*
