// GSNES Local Achievements & Xbox 360-style Gamerscore System

export const ACHIEVEMENTS = [
  { id: 'first_rom', icon: '📼', title: 'Primeiro Cartucho', desc: 'Adicionou seu primeiro jogo SNES à biblioteca.', points: 20 },
  { id: 'collector_5', icon: '📚', title: 'Colecionador 16-Bit', desc: 'Reuniu 5 ou mais jogos na biblioteca.', points: 50 },
  { id: 'collector_15', icon: '🏪', title: 'Locadora Completa', desc: 'Reuniu 15 ou mais jogos na biblioteca.', points: 100 },
  { id: 'first_play', icon: '🎮', title: 'Aperte Start', desc: 'Iniciou sua primeira partida no GSNES.', points: 20 },
  { id: 'first_state', icon: '💾', title: 'Guardião do Tempo', desc: 'Salvou seu primeiro Save State com miniatura.', points: 30 },
  { id: 'used_rewind', icon: '⏪', title: 'Viajante do Tempo', desc: 'Usou o Rewind para voltar no tempo.', points: 30 },
  { id: 'theme_swap', icon: '🎨', title: 'Camaleão', desc: 'Trocou a interface do console GSNES.', points: 30 },
  { id: 'custom_look', icon: '✨', title: 'Personalização Total', desc: 'Usou foto de perfil, capa ou wallpaper próprio.', points: 40 },
  { id: 'first_patch', icon: '🧩', title: 'Mestre dos Patches', desc: 'Aplicou um patch .ips ou .bps em uma ROM.', points: 50 },
  { id: 'used_cheat', icon: '🧪', title: 'Código Secreto', desc: 'Ativou um código Game Genie ou Action Replay.', points: 30 },
  { id: 'play_1h', icon: '🏆', title: 'Maratonista Retrô', desc: 'Acumulou 1 hora total jogada no perfil.', points: 100 }
];

export function calcGamerscore(unlockedMap) {
  if (!unlockedMap) return 0;
  let total = 0;
  for (const a of ACHIEVEMENTS) {
    if (unlockedMap[a.id]) total += a.points;
  }
  return total;
}
