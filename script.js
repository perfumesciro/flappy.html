/* =========================================
   CHESS SCOUT — CHESS.COM
   Datos obtenidos de la API pública de Chess.com
========================================= */

const MAX_PARTIDAS = 500;

const usuarioInput = document.getElementById("usuario");
const botonAnalizar = document.getElementById("botonAnalizar");
const estado = document.getElementById("estado");
const resultados = document.getElementById("resultados");

const nombreJugador = document.getElementById("nombreJugador");
const perfilJugador = document.getElementById("perfilJugador");
const avatarJugador = document.getElementById("avatarJugador");

const ratingRapid = document.getElementById("ratingRapid");
const ratingBlitz = document.getElementById("ratingBlitz");
const ratingBullet = document.getElementById("ratingBullet");
const totalPartidas = document.getElementById("totalPartidas");

const victoriasElemento = document.getElementById("victorias");
const derrotasElemento = document.getElementById("derrotas");
const empatesElemento = document.getElementById("empates");
const porcentajeVictorias = document.getElementById("porcentajeVictorias");

const aperturasElemento = document.getElementById("aperturas");
const resultadosColorElemento = document.getElementById("resultadosColor");
const historialElemento = document.getElementById("historialPartidas");


/* =========================================
   ANALIZAR JUGADOR
========================================= */

async function analizar() {
    const usuario = usuarioInput.value.trim();

    if (!usuario) {
        mostrarEstado("Escribí un nombre de usuario.", "error");
        return;
    }

    botonAnalizar.disabled = true;
    botonAnalizar.textContent = "ANALIZANDO...";
    resultados.style.display = "none";

    try {
        mostrarEstado("Buscando perfil en Chess.com...", "loading");

        const jugador = await obtenerJugador(usuario);

        mostrarEstado("Buscando partidas públicas...", "loading");

        const partidas = await obtenerPartidas(usuario);

        if (partidas.length === 0) {
            throw new Error("No encontramos partidas públicas para este jugador.");
        }

        mostrarEstado("Analizando " + partidas.length + " partidas...", "loading");

        const analisis = analizarPartidas(partidas, usuario);

        mostrarPerfil(jugador);
        mostrarEstadisticas(jugador, analisis);
        mostrarAperturas(analisis.aperturas);
        mostrarResultadosColor(analisis);
        mostrarHistorial(analisis.historial);

        resultados.style.display = "block";

        mostrarEstado(
            "Análisis terminado. Se analizaron " + analisis.total + " partidas.",
            "success"
        );

    } catch (error) {
        console.error(error);
        mostrarEstado(error.message || "Ocurrió un error al analizar el jugador.", "error");
    } finally {
        botonAnalizar.disabled = false;
        botonAnalizar.textContent = "ANALIZAR";
    }
}


/* =========================================
   PERFIL DE CHESS.COM
========================================= */

async function obtenerJugador(usuario) {
    const url = `https://api.chess.com/pub/player/${encodeURIComponent(usuario)}`;

    const respuesta = await fetch(url);

    if (respuesta.status === 404) {
        throw new Error("No existe ese usuario de Chess.com.");
    }

    if (!respuesta.ok) {
        throw new Error("No se pudo consultar el perfil. Código: " + respuesta.status);
    }

    const perfil = await respuesta.json();

    let estadisticas = {};

    try {
        const respuestaStats = await fetch(url + "/stats");

        if (respuestaStats.ok) {
            estadisticas = await respuestaStats.json();
        }
    } catch (error) {
        console.warn("No se pudieron cargar las estadísticas de rating.", error);
    }

    return {
        username: perfil.username || usuario,
        url: perfil.url || `https://www.chess.com/member/${usuario}`,
        title: perfil.title || "",
        avatar: perfil.avatar || "",
        rapid: estadisticas.chess_rapid?.last?.rating ?? null,
        blitz: estadisticas.chess_blitz?.last?.rating ?? null,
        bullet: estadisticas.chess_bullet?.last?.rating ?? null
    };
}


/* =========================================
   DESCARGAR PARTIDAS
========================================= */

async function obtenerPartidas(usuario) {
    const base = `https://api.chess.com/pub/player/${encodeURIComponent(usuario)}`;

    const respuesta = await fetch(base + "/games/archives");

    if (!respuesta.ok) {
        throw new Error("No se pudo acceder al historial público de partidas.");
    }

    const archivos = await respuesta.json();

    if (!archivos.archives || archivos.archives.length === 0) {
        throw new Error("Este jugador no tiene partidas públicas disponibles.");
    }

    const meses = archivos.archives.slice().reverse();
    const partidas = [];

    for (const mes of meses) {
        if (partidas.length >= MAX_PARTIDAS) break;

        mostrarEstado(
            `Descargando partidas... ${partidas.length} encontradas.`,
            "loading"
        );

        const respuestaMes = await fetch(mes);

        if (respuestaMes.status === 429) {
            throw new Error("Chess.com limitó temporalmente las consultas. Probá más tarde.");
        }

        if (!respuestaMes.ok) continue;

        const datos = await respuestaMes.json();

        for (const partida of (datos.games || []).slice().reverse()) {
            if (partida.rules && partida.rules !== "chess") continue;

            partidas.push(partida);

            if (partidas.length >= MAX_PARTIDAS) break;
        }
    }

    return partidas;
}


/* =========================================
   ANALIZAR PARTIDAS
========================================= */

function analizarPartidas(partidas, usuario) {
    let victorias = 0;
    let derrotas = 0;
    let empates = 0;

    let blancas = {
        total: 0,
        victorias: 0,
        derrotas: 0,
        empates: 0
    };

    let negras = {
        total: 0,
        victorias: 0,
        derrotas: 0,
        empates: 0
    };

    const aperturas = {};
    const historial = [];

    for (const partida of partidas) {
        const blanca = partida.white?.username || "";
        const negra = partida.black?.username || "";

        const esBlancas = blanca.toLowerCase() === usuario.toLowerCase();
        const esNegras = negra.toLowerCase() === usuario.toLowerCase();

        if (!esBlancas && !esNegras) continue;

        const resultadoBlancas = partida.white?.result || "";

        let resultadoJugador = "desconocido";

        if (resultadoBlancas === "win") {
            resultadoJugador = esBlancas ? "victoria" : "derrota";
        } else if (resultadoBlancas === "checkmated" ||
                   resultadoBlancas === "timeout" ||
                   resultadoBlancas === "resigned" ||
                   resultadoBlancas === "abandoned" ||
                   resultadoBlancas === "lose") {
            resultadoJugador = esBlancas ? "derrota" : "victoria";
        } else if (
            resultadoBlancas === "agreed" ||
            resultadoBlancas === "stalemate" ||
            resultadoBlancas === "repetition" ||
            resultadoBlancas === "insufficient" ||
            resultadoBlancas === "50move" ||
            resultadoBlancas === "timevsinsufficient" ||
            resultadoBlancas === "draw"
        ) {
            resultadoJugador = "tablas";
        }

        if (resultadoJugador === "desconocido") continue;

        const color = esBlancas ? "blancas" : "negras";
        const estadisticaColor = esBlancas ? blancas : negras;

        estadisticaColor.total++;

        if (resultadoJugador === "victoria") {
            victorias++;
            estadisticaColor.victorias++;
        } else if (resultadoJugador === "derrota") {
            derrotas++;
            estadisticaColor.derrotas++;
        } else {
            empates++;
            estadisticaColor.empates++;
        }

        const eco = partida.eco || "";
        const apertura = partida.opening || (eco ? "Apertura " + eco : "Apertura no identificada");

        if (!aperturas[apertura]) {
            aperturas[apertura] = {
                nombre: apertura,
                total: 0,
                victorias: 0,
                derrotas: 0,
                empates: 0
            };
        }

        aperturas[apertura].total++;

        if (resultadoJugador === "victoria") {
            aperturas[apertura].victorias++;
        } else if (resultadoJugador === "derrota") {
            aperturas[apertura].derrotas++;
        } else {
            aperturas[apertura].empates++;
        }

        historial.push({
            rival: esBlancas ? negra : blanca,
            resultado: resultadoJugador,
            color,
            fecha: partida.end_time
                ? new Date(partida.end_time * 1000).toLocaleDateString("es-AR")
                : "Fecha desconocida",
            url: partida.url || ""
        });
    }

    const total = victorias + derrotas + empates;

    return {
        total,
        victorias,
        derrotas,
        empates,
        porcentaje: total ? Math.round((victorias / total) * 100) : 0,
        blancas,
        negras,
        aperturas,
        historial
    };
}


/* =========================================
   MOSTRAR PERFIL
========================================= */

function mostrarPerfil(jugador) {
    nombreJugador.textContent = jugador.username;
    perfilJugador.innerHTML = `
        <a href="${escapeHTML(jugador.url)}" target="_blank" rel="noopener noreferrer">
            Ver perfil en Chess.com ↗
        </a>
        ${jugador.title ? " · " + escapeHTML(jugador.title) : ""}
    `;

    avatarJugador.innerHTML = "";

    if (jugador.avatar) {
        const imagen = document.createElement("img");
        imagen.src = jugador.avatar;
        imagen.alt = "Avatar de " + jugador.username;
        imagen.className = "player-avatar";
        avatarJugador.appendChild(imagen);
    }
}


/* =========================================
   MOSTRAR ESTADÍSTICAS
========================================= */

function mostrarEstadisticas(jugador, datos) {
    ratingRapid.textContent = formatoRating(jugador.rapid);
    ratingBlitz.textContent = formatoRating(jugador.blitz);
    ratingBullet.textContent = formatoRating(jugador.bullet);

    totalPartidas.textContent = datos.total;

    victoriasElemento.textContent = datos.victorias;
    derrotasElemento.textContent = datos.derrotas;
    empatesElemento.textContent = datos.empates;

    porcentajeVictorias.textContent = datos.porcentaje + "%";
}


/* =========================================
   MOSTRAR APERTURAS
========================================= */

function mostrarAperturas(aperturas) {
    aperturasElemento.innerHTML = "";

    const lista = Object.values(aperturas)
        .sort((a, b) => b.total - a.total);

    if (!lista.length) {
        aperturasElemento.textContent = "No hay aperturas disponibles.";
        return;
    }

    for (const apertura of lista.slice(0, 15)) {
        const porcentaje = Math.round(
            (apertura.victorias / apertura.total) * 100
        );

        const elemento = document.createElement("div");
        elemento.className = "opening-item";

        elemento.innerHTML = `
            <div class="opening-heading">
                <strong>${escapeHTML(apertura.nombre)}</strong>
                <span>${apertura.total} partidas</span>
            </div>

            <div class="opening-bar">
                <div class="opening-fill" style="width:${porcentaje}%"></div>
            </div>

            <div class="opening-details">
                <span>Victorias: ${apertura.victorias}</span>
                <span>Tablas: ${apertura.empates}</span>
                <span>Derrotas: ${apertura.derrotas}</span>
            </div>
        `;

        aperturasElemento.appendChild(elemento);
    }
}


/* =========================================
   RESULTADOS POR COLOR
========================================= */

function mostrarResultadosColor(datos) {
    resultadosColorElemento.innerHTML = `
        <div class="color-result">
            <h3>♔ Con blancas</h3>
            <p>Partidas: <strong>${datos.blancas.total}</strong></p>
            <p>Victorias: <strong>${datos.blancas.victorias}</strong></p>
            <p>Tablas: <strong>${datos.blancas.empates}</strong></p>
            <p>Derrotas: <strong>${datos.blancas.derrotas}</strong></p>
        </div>

        <div class="color-result">
            <h3>♚ Con negras</h3>
            <p>Partidas: <strong>${datos.negras.total}</strong></p>
            <p>Victorias: <strong>${datos.negras.victorias}</strong></p>
            <p>Tablas: <strong>${datos.negras.empates}</strong></p>
            <p>Derrotas: <strong>${datos.negras.derrotas}</strong></p>
        </div>
    `;
}


/* =========================================
   HISTORIAL DE PARTIDAS
========================================= */

function mostrarHistorial(historial) {
    historialElemento.innerHTML = "";

    if (!historial.length) {
        historialElemento.textContent = "No hay partidas para mostrar.";
        return;
    }

    for (const partida of historial.slice(0, 50)) {
        const elemento = document.createElement("div");
        elemento.className = "history-item";

        let etiqueta = "Tablas";
        if (partida.resultado === "victoria") etiqueta = "Victoria";
        if (partida.resultado === "derrota") etiqueta = "Derrota";

        elemento.innerHTML = `
            <div>
                <strong>${escapeHTML(partida.rival || "Rival desconocido")}</strong>
                <span>${partida.fecha} · ${partida.color}</span>
            </div>
            <strong>${etiqueta}</strong>
            ${
                partida.url
                    ? `<a href="${escapeHTML(partida.url)}" target="_blank" rel="noopener noreferrer">Ver partida ↗</a>`
                    : ""
            }
        `;

        historialElemento.appendChild(elemento);
    }
}


/* =========================================
   ESTADO Y UTILIDADES
========================================= */

function mostrarEstado(mensaje, tipo) {
    estado.textContent = mensaje;
    estado.className = tipo;
}

function formatoRating(valor) {
    return valor === null || valor === undefined ? "Sin datos" : valor;
}

function escapeHTML(texto) {
    return String(texto ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}


/* =========================================
   BUSCAR CON ENTER
========================================= */

usuarioInput.addEventListener("keydown", function(event) {
    if (event.key === "Enter") {
        analizar();
    }
});
