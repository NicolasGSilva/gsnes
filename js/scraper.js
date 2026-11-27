// GSNES Metadata Catalog & Libretro Thumbnails Auto-Scraper (with offline caching)

const LIBRETRO_BASE = 'https://raw.githubusercontent.com/libretro-thumbnails/Nintendo_-_Super_Nintendo_Entertainment_System/master';

// Curated SNES classics catalog (matched by internal header or filename)
const CATALOG = [
  { match: ['SUPER MARIOWORLD', 'SUPER MARIO WORLD'], libretro: 'Super Mario World (USA)', title: 'Super Mario World', year: 1990, dev: 'Nintendo EAD', genre: 'Plataforma', summary: 'Mario e Luigi exploram a Ilha dos Dinossauros ao lado de Yoshi para resgatar a Princesa Toadstool de Bowser e os Koopalings.' },
  { match: ['YOSHI\'S ISLAND', 'YOSHIS ISLAND', 'SUPER MARIO WORLD 2'], libretro: "Super Mario World 2 - Yoshi's Island (USA)", title: "Super Mario World 2: Yoshi's Island", year: 1995, dev: 'Nintendo EAD', genre: 'Plataforma', summary: 'Os Yoshis se revezam para proteger o Bebê Mario e resgatar o Bebê Luigi das garras de Kamek em fases desenhadas à mão.' },
  { match: ['SUPER MARIO KART', 'MARIO KART'], libretro: 'Super Mario Kart (USA)', title: 'Super Mario Kart', year: 1992, dev: 'Nintendo EAD', genre: 'Corrida', summary: 'O clássico que inventou o kart arcade em Mode 7, com pistas icônicas, cascos, estrelas e modo Batalha.' },
  { match: ['SUPER MARIO ALL-STARS', 'MARIO ALLSTARS', 'ALL-STARS'], libretro: 'Super Mario All-Stars (USA)', title: 'Super Mario All-Stars', year: 1993, dev: 'Nintendo EAD', genre: 'Plataforma', summary: 'Coletânea remasterizada em 16-bit de Super Mario Bros. 1, 2, 3 e The Lost Levels.' },
  { match: ['SUPER MARIO RPG'], libretro: 'Super Mario RPG - Legend of the Seven Stars (USA)', title: 'Super Mario RPG', year: 1996, dev: 'Square / Nintendo', genre: 'RPG', summary: 'Aventura RPG isométrica inesquecível de Mario, Mallow, Geno, Bowser e Peach contra a Gangue Smithy.' },
  { match: ['DONKEY KONG COUNTRY 2', 'DKC2', 'DIDDY\'S KONG QUEST'], libretro: "Donkey Kong Country 2 - Diddy's Kong Quest (USA)", title: "Donkey Kong Country 2", year: 1995, dev: 'Rare', genre: 'Plataforma', summary: 'Diddy e Dixie Kong invadem a Ilha dos Crocodilos para resgatar Donkey Kong de Kaptain K. Rool.' },
  { match: ['DONKEY KONG COUNTRY 3', 'DKC3'], libretro: "Donkey Kong Country 3 - Dixie Kong's Double Trouble! (USA)", title: 'Donkey Kong Country 3', year: 1996, dev: 'Rare', genre: 'Plataforma', summary: 'Dixie e Kiddy Kong exploram o Kremisfério Norte em busca de Donkey e Diddy.' },
  { match: ['DONKEY KONG COUNTRY', 'DKC'], libretro: 'Donkey Kong Country (USA)', title: 'Donkey Kong Country', year: 1994, dev: 'Rare', genre: 'Plataforma', summary: 'Donkey Kong e Diddy Kong atravessam selvas, minas e montanhas para recuperar seu estoque de bananas roubado.' },
  { match: ['THE LEGEND OF ZELDA', 'ZELDA', 'LINK TO THE PAST'], libretro: 'Legend of Zelda, The - A Link to the Past (USA)', title: 'The Legend of Zelda: A Link to the Past', year: 1991, dev: 'Nintendo EAD', genre: 'Ação / Aventura', summary: 'Link viaja entre o Mundo da Luz e o Mundo das Trevas para derrotar Agahnim e Ganon em Hyrule.' },
  { match: ['SUPER METROID', 'METROID'], libretro: 'Super Metroid (Japan, USA)', title: 'Super Metroid', year: 1994, dev: 'Nintendo R&D1', genre: 'Ação / Exploração', summary: 'Samus Aran retorna ao planeta Zebes em uma obra-prima atmosférica de exploração e segredos.' },
  { match: ['CHRONO TRIGGER'], libretro: 'Chrono Trigger (USA)', title: 'Chrono Trigger', year: 1995, dev: 'Square', genre: 'RPG', summary: 'Crono e seus amigos viajam por diferentes eras do tempo para impedir a destruição do planeta por Lavos.' },
  { match: ['FINAL FANTASY 3', 'FINAL FANTASY III', 'FINAL FANTASY VI'], libretro: 'Final Fantasy III (USA)', title: 'Final Fantasy VI (III)', year: 1994, dev: 'Square', genre: 'RPG', summary: 'Um elenco épico enfrenta o Império Gestahl e o vilão Kefka em um dos maiores RPGs já criados.' },
  { match: ['EARTH BOUND', 'EARTHBOUND'], libretro: 'EarthBound (USA)', title: 'EarthBound', year: 1994, dev: 'Ape / HAL Lab', genre: 'RPG', summary: 'Ness e seus amigos percorrem um mundo moderno excêntrico para deter a ameaça alienígena Giygas.' },
  { match: ['MEGAMAN X3', 'MEGA MAN X3'], libretro: 'Mega Man X3 (USA)', title: 'Mega Man X3', year: 1995, dev: 'Capcom', genre: 'Ação / Plataforma', summary: 'X e Zero combatem o Dr. Doppler e novos Mavericks em batalhas intensas.' },
  { match: ['MEGAMAN X2', 'MEGA MAN X2'], libretro: 'Mega Man X2 (USA)', title: 'Mega Man X2', year: 1994, dev: 'Capcom', genre: 'Ação / Plataforma', summary: 'X enfrenta os X-Hunters e busca as peças para reconstruir Zero.' },
  { match: ['MEGAMAN X', 'MEGA MAN X'], libretro: 'Mega Man X (USA)', title: 'Mega Man X', year: 1993, dev: 'Capcom', genre: 'Ação / Plataforma', summary: 'Ação frenética futurista com armaduras secretas, dash e chefes inesquecíveis.' },
  { match: ['SUPER STREET FIGHTER', 'SSF2'], libretro: 'Super Street Fighter II (USA)', title: 'Super Street Fighter II', year: 1994, dev: 'Capcom', genre: 'Luta', summary: 'Os 16 lutadores clássicos do torneio mundial em batalhas 2D precisas.' },
  { match: ['STREET FIGHTER 2 TURBO', 'STREET FIGHTER II TURBO', 'SF2'], libretro: 'Street Fighter II Turbo (USA)', title: 'Street Fighter II Turbo', year: 1993, dev: 'Capcom', genre: 'Luta', summary: 'Velocidade turbo, novos golpes especiais e todos os clássicos lutadores de rua.' },
  { match: ['ULTIMATE MORTAL KOMBAT', 'UMK3'], libretro: 'Ultimate Mortal Kombat 3 (USA)', title: 'Ultimate Mortal Kombat 3', year: 1996, dev: 'Midway', genre: 'Luta', summary: 'Combates brutais, combos rápidos e elenco completo de ninjas e guerreiros.' },
  { match: ['MORTAL KOMBAT II', 'MORTAL KOMBAT 2', 'MK2'], libretro: 'Mortal Kombat II (USA)', title: 'Mortal Kombat II', year: 1994, dev: 'Midway', genre: 'Luta', summary: 'O torneio em Outworld com Fatalities, Friendships e gráficos digitalizados lendários.' },
  { match: ['TOP GEAR 3000'], libretro: 'Top Gear 3000 (USA)', title: 'Top Gear 3000', year: 1995, dev: 'Gremlin / Kemco', genre: 'Corrida', summary: 'Corridas futuristas interplanetárias com upgrades, armas e velocidade extrema.' },
  { match: ['TOP GEAR 2'], libretro: 'Top Gear 2 (USA)', title: 'Top Gear 2', year: 1993, dev: 'Gremlin / Kemco', genre: 'Corrida', summary: 'Volta ao mundo em 64 pistas com clima dinâmico e melhorias no carro.' },
  { match: ['TOP GEAR'], libretro: 'Top Gear (USA)', title: 'Top Gear', year: 1992, dev: 'Gremlin / Kemco', genre: 'Corrida', summary: 'O clássico absoluto das locadoras brasileiras com trilha sonora inesquecível e corridas em alta velocidade.' },
  { match: ['F-ZERO', 'FZERO'], libretro: 'F-Zero (USA)', title: 'F-Zero', year: 1990, dev: 'Nintendo EAD', genre: 'Corrida', summary: 'Corridas futuristas a mais de 400 km/h usando todo o poder do Mode 7.' },
  { match: ['STAR FOX', 'STARWING'], libretro: 'Star Fox (USA)', title: 'Star Fox', year: 1993, dev: 'Nintendo / Argonaut', genre: 'Tiro 3D', summary: 'Fox McCloud e sua esquadrilha defendem o sistema Lylat com gráficos poligonais do chip Super FX.' },
  { match: ['CASTLEVANIA 4', 'SUPER CASTLEVANIA'], libretro: 'Super Castlevania IV (USA)', title: 'Super Castlevania IV', year: 1991, dev: 'Konami', genre: 'Ação / Plataforma', summary: 'Simon Belmont empunha seu chicote em 8 direções contra as criaturas do castelo de Drácula.' },
  { match: ['CONTRA 3', 'CONTRA III', 'ALIEN WARS'], libretro: 'Contra III - The Alien Wars (USA)', title: 'Contra III: The Alien Wars', year: 1992, dev: 'Konami', genre: 'Run & Gun', summary: 'Explosões, chefes gigantes e ação cooperativa implacável contra invasores alienígenas.' },
  { match: ['SECRET OF MANA'], libretro: 'Secret of Mana (USA)', title: 'Secret of Mana', year: 1993, dev: 'Square', genre: 'Action RPG', summary: 'Combate em tempo real, magias elementais e trilha sonora encantadora em uma jornada épica.' },
  { match: ['KILLER INSTINCT'], libretro: 'Killer Instinct (USA)', title: 'Killer Instinct', year: 1995, dev: 'Rare', genre: 'Luta', summary: 'Ultra Combos, visuais pré-renderizados e trilha sonora pesada.' },
  { match: ['SUNSET RIDERS'], libretro: 'Sunset Riders (USA)', title: 'Sunset Riders', year: 1993, dev: 'Konami', genre: 'Run & Gun', summary: 'Ação arcade no Velho Oeste caçando fora-da-lei com Steve, Billy, Bob e Cormano.' },
  { match: ['ALADDIN'], libretro: "Disney's Aladdin (USA)", title: "Disney's Aladdin", year: 1993, dev: 'Capcom', genre: 'Plataforma', summary: 'Acrobacias ágeis pelas ruas de Agrabah e pela Caverna das Maravilhas.' },
  { match: ['GOOF TROOP'], libretro: 'Goof Troop (USA)', title: 'Goof Troop', year: 1993, dev: 'Capcom', genre: 'Aventura / Puzzle', summary: 'Pateta e Max resolvem puzzles e enfrentam piratas em uma aventura clássica da Capcom.' },
  { match: ['TURTLES IN TIME', 'TMNT'], libretro: 'Teenage Mutant Ninja Turtles IV - Turtles in Time (USA)', title: 'TMNT IV: Turtles in Time', year: 1992, dev: 'Konami', genre: 'Beat \'em up', summary: 'As Tartarugas Ninja viajam no tempo distribuindo golpes contra o Clã do Pé e Destruidor.' },
  { match: ['SUPER BOMBERMAN'], libretro: 'Super Bomberman (USA)', title: 'Super Bomberman', year: 1993, dev: 'Hudson Soft', genre: 'Ação / Puzzle', summary: 'Labirintos explosivos no modo história e batalhas frenéticas clássicas.' },
  { match: ['SUPER PUNCH-OUT', 'PUNCH OUT'], libretro: 'Super Punch-Out!! (USA)', title: 'Super Punch-Out!!', year: 1994, dev: 'Nintendo IRD', genre: 'Esporte / Boxe', summary: 'Boxe arcade de reflexos rápidos contra adversários excêntricos e memoráveis.' },
  { match: ['KIRBY SUPER STAR', 'KIRBY'], libretro: 'Kirby Super Star (USA)', title: 'Kirby Super Star', year: 1996, dev: 'HAL Laboratory', genre: 'Plataforma', summary: 'Oito aventuras variadas de Kirby com poderes copiáveis e ação colorida.' },
  { match: ['SUPER GHOULS', 'GHOULS'], libretro: "Super Ghouls 'n Ghosts (USA)", title: "Super Ghouls 'n Ghosts", year: 1991, dev: 'Capcom', genre: 'Ação / Plataforma', summary: 'Arthur enfrenta hordas demoníacas em um dos desafios mais lendários do SNES.' },
  { match: ['SUPERSTAR SOCCER DELUXE', 'ISSD', 'RONALDINHO'], libretro: 'International Superstar Soccer Deluxe (USA)', title: 'International Superstar Soccer Deluxe', year: 1995, dev: 'Konami', genre: 'Esporte / Futebol', summary: 'O futebol mais amado da era 16-bit com seleções, dribles e narração clássica.' },
  { match: ['EARTHWORM JIM'], libretro: 'Earthworm Jim (USA)', title: 'Earthworm Jim', year: 1994, dev: 'Shiny Entertainment', genre: 'Plataforma / Ação', summary: 'Uma minhoca em um supertraje espacial em fases surreais e bem-humoradas.' },
  { match: ['ULTIMATE', 'BIKER MICE'], libretro: 'Biker Mice from Mars (USA)', title: 'Biker Mice from Mars', year: 1994, dev: 'Konami', genre: 'Corrida', summary: 'Corridas isométricas de moto com armas, upgrades e ação intensa.' },
  { match: ['ROCK N\' ROLL RACING', 'ROCK N ROLL RACING'], libretro: "Rock n' Roll Racing (USA)", title: "Rock n' Roll Racing", year: 1993, dev: 'Blizzard', genre: 'Corrida / Combate', summary: 'Corridas espaciais com trilha de rock clássico e combate explosivo.' }
];

function cleanFilenameTitle(filename) {
  return filename
    .replace(/\.(sfc|smc|zip|fig|swc)$/i, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toLibretroSafeName(name) {
  return name.replace(/[&*/:`<>?\\|"]/g, '_');
}

async function fetchImageAsDataUrl(url) {
  try {
    const resp = await fetch(url, { mode: 'cors' });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return await new Promise((resolve) => {
      const fr = new FileReader();
      fr.onloadend = () => resolve(fr.result || null);
      fr.onerror = () => resolve(null);
      fr.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function scrapeGameMetadata(romInfo) {
  const hayInternal = (romInfo.internalTitle || '').toUpperCase();
  const hayFile = cleanFilenameTitle(romInfo.filename || '').toUpperCase();

  let matched = null;
  for (const item of CATALOG) {
    if (item.match.some((k) => hayInternal.includes(k) || hayFile.includes(k))) {
      matched = item;
      break;
    }
  }

  const cleanName = matched ? matched.title : (cleanFilenameTitle(romInfo.filename) || romInfo.internalTitle || 'Jogo SNES');
  const libretroName = matched ? matched.libretro : `${cleanName} (USA)`;
  const encoded = encodeURIComponent(toLibretroSafeName(libretroName));

  const boxUrl = `${LIBRETRO_BASE}/Named_Boxarts/${encoded}.png`;
  const snapUrl = `${LIBRETRO_BASE}/Named_Snaps/${encoded}.png`;

  // Try fetching boxart & snap in parallel (cached as dataURLs for offline play)
  let [boxart, snap] = await Promise.all([
    fetchImageAsDataUrl(boxUrl),
    fetchImageAsDataUrl(snapUrl)
  ]);

  // Fallback try without (USA) if custom/European name
  if (!boxart && !matched) {
    const alt = encodeURIComponent(toLibretroSafeName(`${cleanName} (Europe)`));
    boxart = await fetchImageAsDataUrl(`${LIBRETRO_BASE}/Named_Boxarts/${alt}.png`);
  }

  return {
    id: romInfo.id,
    crc: romInfo.crc,
    filename: romInfo.filename,
    internalTitle: romInfo.internalTitle,
    region: romInfo.region,
    sizeKB: romInfo.sizeKB,
    title: cleanName,
    year: matched ? matched.year : '199x',
    developer: matched ? matched.dev : 'Super Nintendo',
    genre: matched ? matched.genre : 'SNES Clássico',
    summary: matched
      ? matched.summary
      : `ROM de Super Nintendo (${romInfo.region}, ${romInfo.sizeKB} KB). Identificação interna: ${romInfo.internalTitle || 'N/A'}.`,
    boxart: boxart || null,
    snap: snap || null,
    addedAt: Date.now()
  };
}
