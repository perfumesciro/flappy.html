
"use strict";

/* =====================================================
   CHESS SCOUT
   Chess.com Public API
   ===================================================== */

const CONFIG = {
  API: "https://api.chess.com/pub",
  MAX_GAMES: 500,
  GAMES_PER_PAGE: 25,
  REQUEST_TIMEOUT: 25000
};

const $ = id => document.getElementById(id);

let currentUsername = "";
let currentProfile = null;
let currentStats = null;

let allGames = [];
let filteredGames = [];
let currentPage = 1;
let failedArchives = 0;

// =====================================================
// JSONP: conexión compatible con GitHub Pages
// =====================================================

function jsonp(url) {
  return new Promise((resolve, reject) => {
    const callback =
      "chessScout_" +
      Date.now() +
      "_" +
      Math.random().toString(36).slice(2);

    const script = document.createElement("script");

    let finished = false;

    const timer = setTimeout(() => {
      finish();
      reject(new Error("Tiempo de espera agotado al consultar Chess.com."));
    }, CONFIG.REQUEST_TIMEOUT);

    function finish() {
      if (finished) return;

      finished = true;
      clearTimeout(timer);

      script.remove();

      try {
        delete window[callback];
      } catch {
        window[callback] = undefined;
      }
    }

    window[callback] = data => {
      if (finished) return;

      finish();
      resolve(data);
    };

    script.onerror = () => {
      if (finished) return;

      finish();
      reject(new Error("No se pudo acceder a los datos de Chess.com."));
    };

    const separator = url.includes("?") ? "&" : "?";

    script.src =
      url +
      separator +
      "callback=" +
      encodeURIComponent(callback);

    document.head.appendChild(script);
  });
}

// =====================================================
// INTERFAZ
// =====================================================

function showLoading(title, message, progress = 0) {
  $("loading")?.classList.remove("hidden");
  $("error")?.classList.add("hidden");

  if ($("loadingTitle")) {
    $("loadingTitle").textContent = title;
  }

  if ($("loadingText")) {
    $("loadingText").textContent = message;
  }

  updateProgress(progress);
}

function updateProgress(value) {
  const progress = Math.max(0, Math.min(100, value));

  if ($("progressBar")) {
    $("progressBar").style.width = progress + "%";
  }

  if ($("progressText")) {
    $("progressText").textContent = progress + "%";
  }
}

function hideLoading() {
  $("loading")?.classList.add("hidden");
}

function showError(message) {
  hideLoading();

  $("results")?.classList.add("hidden");
  $("error")?.classList.remove("hidden");

  if ($("errorText")) {
    $("errorText").textContent = message;
  }
}

function showResults() {
  $("results")?.classList.remove("hidden");
  $("error")?.classList.add("hidden");
}

// =====================================================
// ANALIZAR JUGADOR
// =====================================================

async function analizarJugador() {
  const input = $("username");

  if (!input) return;

  const username = input.value.trim().toLowerCase();

  if (!username) {
    showError("Ingresá un nombre de usuario.");
    return;
  }

  if (!/^[a-z0-9_-]{1,25}$/i.test(username)) {
    showError("El nombre de usuario no es válido.");
    return;
  }

  currentUsername = username;

  allGames = [];
  filteredGames = [];
  currentPage = 1;
  failedArchives = 0;

  const button = $("analyzeBtn");

  if (button) {
    button.disabled = true;
    button.textContent = "ANALIZANDO...";
  }

  $("results")?.classList.add("hidden");

  try {
    // 1. Perfil

    showLoading(
      "Buscando jugador...",
      "Consultando perfil público de Chess.com.",
      5
    );

    currentProfile = await jsonp(
      `${CONFIG.API}/player/${encodeURIComponent(username)}`
    );

    if (!currentProfile?.username) {
      throw new Error("No se encontró el perfil solicitado.");
    }

    // 2. Estadísticas oficiales

    updateProgress(15);

    $("loadingText").textContent =
      "Obteniendo ratings y récord oficial...";

    currentStats = await jsonp(
      `${CONFIG.API}/player/${encodeURIComponent(username)}/stats`
    );

    if (!currentStats) {
      currentStats = {};
    }

    renderProfile();
    renderRatings();

    // 3. Archivos disponibles

    updateProgress(25);

    $("loadingText").textContent =
      "Buscando archivos de partidas...";

    const archiveData = await jsonp(
      `${CONFIG.API}/player/${encodeURIComponent(username)}/games/archives`
    );

    if (!Array.isArray(archiveData?.archives)) {
      throw new Error("No se pudo obtener la lista de archivos.");
    }

    const archives = [...archiveData.archives].reverse();

    if (!archives.length) {
      throw new Error("Este jugador no tiene partidas archivadas disponibles.");
    }

    // 4. Descargar partidas en serie
    // Evitamos solicitudes simultáneas innecesarias.

    for (let i = 0; i < archives.length; i++) {
      if (allGames.length >= CONFIG.MAX_GAMES) {
        break;
      }

      const progress = Math.min(
        90,
        25 + Math.round(((i + 1) / archives.length) * 65)
      );

      updateProgress(progress);

      $("loadingText").textContent =
        `Descargando partidas: ${allGames.length} encontradas. Archivo ${i + 1}/${archives.length}.`;

      try {
        const archive = await jsonp(archives[i]);

        if (Array.isArray(archive?.games)) {
          for (const game of archive.games) {
            if (allGames.length >= CONFIG.MAX_GAMES) break;

            if (game && game.pgn) {
              allGames.push(game);
            }
          }
        }
      } catch (error) {
        failedArchives++;
        console.warn("Archivo no disponible:", archives[i], error);
      }
    }

    if (!allGames.length) {
      throw new Error(
        "No se pudieron descargar partidas públicas para este usuario."
      );
    }

    // 5. Orden cronológico inverso

    allGames.sort(
      (a, b) => (b.end_time || 0) - (a.end_time || 0)
    );

    // 6. Mostrar resultados

    showResults();

    $("updatedAt").textContent =
      "Última consulta: " +
      new Date().toLocaleString("es-AR");

    if (failedArchives > 0) {
      $("gamesCount").textContent =
        `Se encontraron partidas, pero ${failedArchives} archivos no pudieron consultarse.`;
    }

    updateProgress(100);

    applyFilter();

    hideLoading();

  } catch (error) {
    console.error("Chess Scout:", error);

    showError(error.message || "Error desconocido.");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "ANALIZAR";
    }
  }
}

// =====================================================
// PERFIL
// =====================================================

function renderProfile() {
  const profile = currentProfile;

  $("playerName").textContent =
    profile.username || currentUsername;

  $("playerDetails").textContent =
    profile.name || "Jugador de Chess.com";

  const avatar = $("avatar");

  avatar.src =
    profile.avatar ||
    "https://www.chess.com/bundles/web/images/user-image.007dad08.svg";

  avatar.onerror = () => {
    avatar.src =
      "https://www.chess.com/bundles/web/images/user-image.007dad08.svg";
  };

  $("profileLink").href =
    profile.url ||
    `https://www.chess.com/member/${encodeURIComponent(currentUsername)}`;

  const title = $("playerTitle");

  if (profile.title) {
    title.textContent = profile.title;
    title.classList.remove("hidden");
  } else {
    title.classList.add("hidden");
  }

  $("joined").textContent = profile.joined
    ? "Miembro desde " + formatDate(profile.joined)
    : "";

  $("lastOnline").textContent = profile.last_online
    ? "Última conexión: " + formatDate(profile.last_online)
    : "";

  $("country").textContent =
    profile.location || "";
}

// =====================================================
// RATINGS
// =====================================================

function renderRatings() {
  const modes = {
    Blitz: "chess_blitz",
    Rapid: "chess_rapid",
    Bullet: "chess_bullet",
    Daily: "chess_daily"
  };

  for (const [name, key] of Object.entries(modes)) {
    const data = currentStats[key] || {};

    const rating = data.last?.rating;
    const best = data.best?.rating;

    $("rating" + name).textContent =
      validNumber(rating) ? rating : "—";

    $("best" + name).textContent =
      "Mejor: " + (validNumber(best) ? best : "—");
  }
}

// =====================================================
// RÉCORD OFICIAL
// =====================================================

function renderOfficialRecord(mode) {
  const keys = {
    blitz: "chess_blitz",
    rapid: "chess_rapid",
    bullet: "chess_bullet",
    daily: "chess_daily"
  };

  const key = keys[mode];
  const record = key ? currentStats?.[key]?.record : null;

  if (!record) {
    $("officialWins").textContent = "—";
    $("officialDraws").textContent = "—";
    $("officialLosses").textContent = "—";

    $("officialMode").textContent =
      mode === "all"
        ? "Seleccioná una modalidad para consultar su récord oficial."
        : "Récord oficial no disponible.";

    return;
  }

  $("officialWins").textContent =
    validNumber(record.win) ? record.win : "—";

  $("officialDraws").textContent =
    validNumber(record.draw) ? record.draw : "—";

  $("officialLosses").textContent =
    validNumber(record.loss) ? record.loss : "—";

  $("officialMode").textContent =
    "Récord publicado de " + mode.toUpperCase();
}

// =====================================================
// PROCESAMIENTO PGN
// =====================================================

function parseHeaders(pgn) {
  const headers = {};

  const regex = /^\[([A-Za-z0-9_]+)\s+"(.*)"\]\s*$/gm;

  let match;

  while ((match = regex.exec(pgn)) !== null) {
    headers[match[1]] = match[2];
  }

  return headers;
}

function cleanPgnMoves(pgn) {
  let text = pgn
    .replace(/^\s*\[[^\]]+\]\s*$/gm, " ")
    .replace(/\{[^}]*\}/g, " ")
    .replace(/\$\d+/g, " ")
    .replace(/1-0|0-1|1\/2-1\/2|\*/g, " ");

  // Eliminar variantes entre paréntesis, incluso anidadas.

  let result = "";
  let depth = 0;

  for (const char of text) {
    if (char === "(") {
      depth++;
      continue;
    }

    if (char === ")") {
      depth = Math.max(0, depth - 1);
      continue;
    }

    if (depth === 0) {
      result += char;
    }
  }

  text = result
    .replace(/\d+\.(\.\.)?/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return text;
}

function getOpening(game, headers) {
  const headerName =
    headers.Opening ||
    headers.ECOUrl ||
    "";

  if (headerName && !headerName.startsWith("http")) {
    return {
      name: headerName,
      eco: headers.ECO || ""
    };
  }

  if (headers.ECO) {
    return {
      name: "Apertura ECO " + headers.ECO,
      eco: headers.ECO
    };
  }

  if (game.eco) {
    const slug = game.eco
      .split("/")
      .filter(Boolean)
      .pop()
      .replace(/-/g, " ");

    return {
      name: slug,
      eco: ""
    };
  }

  return {
    name: "Apertura no identificada",
    eco: ""
  };
}

// =====================================================
// RESULTADO DE PARTIDAS
// =====================================================

function getGameResult(game) {
  const white =
    game.white?.username?.toLowerCase();

  const black =
    game.black?.username?.toLowerCase();

  const isWhite = white === currentUsername;
  const isBlack = black === currentUsername;

  if (!isWhite && !isBlack) {
    return "unknown";
  }

  const headers = parseHeaders(game.pgn || "");
  const pgnResult = headers.Result;

  if (pgnResult === "1/2-1/2") return "draw";

  if (pgnResult === "1-0") {
    return isWhite ? "win" : "loss";
  }

  if (pgnResult === "0-1") {
    return isBlack ? "win" : "loss";
  }

  const result = isWhite
    ? game.white?.result
    : game.black?.result;

  if (result === "win") return "win";

  const losses = [
    "checkmated",
    "timeout",
    "resigned",
    "lose",
    "abandoned"
  ];

  if (losses.includes(result)) {
    return "loss";
  }

  const draws = [
    "agreed",
    "repetition",
    "stalemate",
    "insufficient",
    "50move",
    "timevsinsufficient"
  ];

  if (draws.includes(result)) {
    return "draw";
  }

  return "unknown";
}

// =====================================================
// NORMALIZAR PARTIDAS
// =====================================================

function normalizeGame(game) {
  const headers = parseHeaders(game.pgn || "");

  const isWhite =
    game.white?.username?.toLowerCase() === currentUsername;

  const opponent = isWhite
    ? game.black
    : game.white;

  const opening = getOpening(game, headers);

  const moves = cleanPgnMoves(game.pgn || "")
    .split(" ")
    .filter(Boolean)
    .slice(0, 8)
    .join(" ");

  return {
    raw: game,
    date: game.end_time || 0,
    opponent: opponent?.username || "Desconocido",
    opponentRating: opponent?.rating ?? null,
    result: getGameResult(game),
    mode: game.time_class || "unknown",
    color: isWhite ? "Blancas" : "Negras",
    opening: opening.name,
    eco: opening.eco,
    moves,
    url: game.url || ""
  };
}

// =====================================================
// FILTROS
// =====================================================

function applyFilter() {
  const mode = $("timeFilter").value;

  const normalized = allGames.map(normalizeGame);

  filteredGames = mode === "all"
    ? normalized
    : normalized.filter(game => game.mode === mode);

  currentPage = 1;

  renderStatistics();
  renderOfficialRecord(mode);
  renderOpenings();
  renderVariants();
  renderGames();
}

// =====================================================
// ESTADÍSTICAS CALCULADAS
// =====================================================

function renderStatistics() {
  const wins = filteredGames.filter(
    game => game.result === "win"
  ).length;

  const draws = filteredGames.filter(
    game => game.result === "draw"
  ).length;

  const losses = filteredGames.filter(
    game => game.result === "loss"
  ).length;

  const unknown = filteredGames.filter(
    game => game.result === "unknown"
  ).length;

  const total = wins + draws + losses;

  const points = wins + draws * 0.5;

  const score = total
    ? ((points / total) * 100).toFixed(1) + "%"
    : "—";

  $("wins").textContent = wins;
  $("draws").textContent = draws;
  $("losses").textContent = losses;
  $("score").textContent = score;

  $("sampleDescription").textContent =
    `${total} partidas con resultado identificado de ${filteredGames.length} descargadas.`;

  if (unknown > 0) {
    $("sampleDescription").textContent +=
      ` ${unknown} sin resultado identificable.`;
  }
}

// =====================================================
// APERTURAS
// =====================================================

function renderOpenings() {
  const container = $("openingsList");

  container.innerHTML = "";

  const groups = {};

  filteredGames.forEach(game => {
    const name = game.opening;

    if (!groups[name]) {
      groups[name] = {
        name,
        eco: game.eco,
        total: 0,
        wins: 0,
        draws: 0,
        losses: 0
      };
    }

    groups[name].total++;

    if (game.result === "win") {
      groups[name].wins++;
    }

    if (game.result === "draw") {
      groups[name].draws++;
    }

    if (game.result === "loss") {
      groups[name].losses++;
    }
  });

  const openings = Object.values(groups)
    .sort((a, b) => b.total - a.total)
    .slice(0, 15);

  if (!openings.length) {
    container.textContent =
      "No hay aperturas disponibles.";

    return;
  }

  openings.forEach(opening => {
    const item = document.createElement("div");
    item.className = "opening";

    const title = document.createElement("strong");

    title.textContent =
      opening.eco
        ? `${opening.name} · ${opening.eco}`
        : opening.name;

    const details = document.createElement("span");

    details.textContent =
      `${opening.total} partidas · ${opening.wins} victorias · ${opening.draws} tablas · ${opening.losses} derrotas`;

    const bar = document.createElement("div");
    bar.className = "opening-bar";

    const progress = document.createElement("div");
    progress.className = "opening-progress";

    const percentage = opening.total
      ? (opening.wins / opening.total) * 100
      : 0;

    progress.style.width = percentage + "%";

    bar.appendChild(progress);
    item.append(title, details, bar);

    container.appendChild(item);
  });
}

// =====================================================
// SECUENCIAS DE JUGADAS
// =====================================================

function renderVariants() {
  const container = $("variantsList");

  container.innerHTML = "";

  const groups = {};

  filteredGames.forEach(game => {
    if (!game.moves) return;

    const key = game.moves;

    if (!groups[key]) {
      groups[key] = {
        moves: key,
        total: 0
      };
    }

    groups[key].total++;
  });

  const variants = Object.values(groups)
    .sort((a, b) => b.total - a.total)
    .slice(0, 12);

  if (!variants.length) {
    container.textContent =
      "No hay secuencias disponibles.";

    return;
  }

  variants.forEach(variant => {
    const item = document.createElement("div");
    item.className = "variant";

    const moves = document.createElement("span");
    moves.textContent = variant.moves;

    const count = document.createElement("strong");
    count.textContent = variant.total + " partidas";

    item.append(moves, count);

    container.appendChild(item);
  });
}

// =====================================================
// HISTORIAL
// =====================================================

function renderGames() {
  const container = $("gamesList");

  container.innerHTML = "";

  const limit =
    currentPage * CONFIG.GAMES_PER_PAGE;

  const visible = filteredGames.slice(0, limit);

  $("gamesCount").textContent =
    `${filteredGames.length} partidas encontradas.`;

  if (!visible.length) {
    container.textContent =
      "No hay partidas para esta modalidad.";

    $("loadMoreBtn").classList.add("hidden");

    return;
  }

  visible.forEach(game => {
    const item = document.createElement("article");
    item.className = "game";

    const info = document.createElement("div");
    info.className = "game-info";

    const opponent = document.createElement("strong");
    opponent.textContent = "vs. " + game.opponent;

    const details = document.createElement("span");

    details.textContent =
      `${formatDate(game.date)} · ${game.mode.toUpperCase()} · ${game.color}`;

    info.append(opponent, details);

    const result = document.createElement("span");
    result.className = "game-result";

    const labels = {
      win: "Victoria",
      draw: "Tablas",
      loss: "Derrota",
      unknown: "Sin resultado"
    };

    result.textContent = labels[game.result];

    item.append(info, result);

    if (validNumber(game.opponentRating)) {
      const rating = document.createElement("span");
      rating.className = "game-rating";
      rating.textContent = game.opponentRating;

      item.appendChild(rating);
    }

    if (game.url) {
      const link = document.createElement("a");

      link.href = game.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Ver partida ↗";

      item.appendChild(link);
    }

    container.appendChild(item);
  });

  $("loadMoreBtn").classList.toggle(
    "hidden",
    visible.length >= filteredGames.length
  );
}

function mostrarMasPartidas() {
  currentPage++;
  renderGames();
}

// =====================================================
// UTILIDADES
// =====================================================

function validNumber(value) {
  return typeof value === "number" &&
    Number.isFinite(value);
}

function formatDate(timestamp) {
  if (!timestamp) return "Fecha desconocida";

  return new Date(timestamp * 1000)
    .toLocaleDateString("es-AR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric"
    });
}

// =====================================================
// EVENTOS
// =====================================================

document.addEventListener("DOMContentLoaded", () => {
  $("analyzeBtn")?.addEventListener(
    "click",
    analizarJugador
  );

  $("username")?.addEventListener(
    "keydown",
    event => {
      if (event.key === "Enter") {
        analizarJugador();
      }
    }
  );

  $("timeFilter")?.addEventListener(
    "change",
    applyFilter
  );

  $("loadMoreBtn")?.addEventListener(
    "click",
    mostrarMasPartidas
  );
});
