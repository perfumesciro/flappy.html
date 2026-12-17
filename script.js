const MAX_PARTIDAS = 500;
const plataformaActual = "chesscom";

const usuarioInput = document.getElementById("usuario");
const botonAnalizar = document.getElementById("botonAnalizar");
const loading = document.getElementById("loading");
const loadingTitulo = document.getElementById("loadingTitulo");
const loadingTexto = document.getElementById("loadingTexto");
const loadingProgreso = document.getElementById("loadingProgreso");
const error = document.getElementById("error");
const resultado = document.getElementById("resultado");

function mostrarCarga(titulo, texto, progreso) {
    loading.style.display = "block";
    loadingTitulo.textContent = titulo;
    loadingTexto.textContent = texto;
    loadingProgreso.style.width = progreso + "%";
}

function ocultarCarga() {
    loading.style.display = "none";
    loadingProgreso.style.width = "0%";
}

async function analizar() {
    return analizarChessCom();
}

async function analizarChessCom() {
    const usuario = usuarioInput.value.trim().toLowerCase();

    error.textContent = "";
    resultado.style.display = "none";

    if (!usuario) {
        error.textContent = "Escribí un usuario de Chess.com.";
        return;
    }

    botonAnalizar.disabled = true;
    botonAnalizar.textContent = "ANALIZANDO...";

    try {
        mostrarCarga(
            "♟ Buscando jugador en Chess.com...",
            "Consultando los datos públicos.",
            10
        );

        const jugador = await obtenerJugadorChessCom(usuario);

        mostrarCarga(
            "📥 Buscando historial de partidas...",
            "Consultando los archivos mensuales disponibles.",
            25
        );

        const partidasTexto = await descargarPartidasChessCom(usuario);

        mostrarCarga(
            "📚 Preparando partidas...",
            "Organizando las partidas públicas encontradas.",
            60
        );

        const partidas = separarPGN(partidasTexto);

        if (!partidas.length) {
            throw new Error("No encontramos partidas públicas compatibles para este usuario.");
        }

        mostrarCarga(
            "🧠 Analizando aperturas...",
            "Calculando resultados y variantes a partir de los PGN.",
            78
        );

        await esperar();

        const datos = construirAnalisis(partidas, usuario);

        mostrarCarga(
            "📊 Preparando resultados...",
            "Ya casi terminamos.",
            92
        );

        await esperar();

        mostrarResultados(datos, jugador);

        mostrarCarga(
            "✅ Análisis terminado",
            datos.total + " partidas analizadas de Chess.com.",
            100
        );

        await esperar(350);

    } catch (e) {
        console.error(e);
        error.textContent = e.message || "Ocurrió un error al analizar el jugador de Chess.com.";
    } finally {
        ocultarCarga();
        botonAnalizar.disabled = false;
        botonAnalizar.textContent = "ANALIZAR";
    }
}

async function obtenerJugadorChessCom(usuario) {
    const url = "https://api.chess.com/pub/player/" + encodeURIComponent(usuario);
    const respuesta = await fetch(url);

    if (respuesta.status === 404) {
        throw new Error("No se encontró el usuario de Chess.com: " + usuario);
    }

    if (!respuesta.ok) {
        throw new Error("Chess.com no pudo devolver el perfil. Código: " + respuesta.status);
    }

    const perfil = await respuesta.json();

    let stats = {};

    try {
        const respuestaStats = await fetch(
            "https://api.chess.com/pub/player/" + encodeURIComponent(usuario) + "/stats"
        );

        if (respuestaStats.ok) {
            stats = await respuestaStats.json();
        }
    } catch (e) {
        console.warn("No se pudieron cargar las estadísticas de rating de Chess.com.", e);
    }

    return {
        username: perfil.username || usuario,
        title: perfil.title || null,
        url: perfil.url || "",
        perfs: {
            blitz: { rating: stats.chess_blitz?.last?.rating || null },
            rapid: { rating: stats.chess_rapid?.last?.rating || null },
            bullet: { rating: stats.chess_bullet?.last?.rating || null },
            classical: { rating: stats.chess_daily?.last?.rating || null }
        }
    };
}

async function descargarPartidasChessCom(usuario) {
    const base = "https://api.chess.com/pub/player/" + encodeURIComponent(usuario);
    const respuestaArchivos = await fetch(base + "/games/archives");

    if (!respuestaArchivos.ok) {
        throw new Error("No se pudo acceder al historial público de Chess.com. Código: " + respuestaArchivos.status);
    }

    const datosArchivos = await respuestaArchivos.json();
    const archivos = (datosArchivos.archives || []).slice().reverse();

    if (!archivos.length) {
        throw new Error("Este usuario no tiene archivos públicos de partidas en Chess.com.");
    }

    const partidasPGN = [];

    for (let i = 0; i < archivos.length && partidasPGN.length < MAX_PARTIDAS; i++) {
        const respuestaMes = await fetch(archivos[i]);

        if (!respuestaMes.ok) {
            if (respuestaMes.status === 429) {
                throw new Error("Chess.com limitó temporalmente las consultas. Esperá un momento y volvé a intentar.");
            }

            continue;
        }

        const datosMes = await respuestaMes.json();
        const juegos = datosMes.games || [];

        for (const juego of juegos.slice().reverse()) {
            if (!juego.pgn) continue;
            if (juego.rules && juego.rules !== "chess") continue;

            partidasPGN.push(juego.pgn);

            if (partidasPGN.length >= MAX_PARTIDAS) break;
        }

        const progreso = Math.min(55, 25 + Math.round(((i + 1) / archivos.length) * 30));

        mostrarCarga(
            "📥 Descargando partidas de Chess.com...",
            partidasPGN.length + " partidas encontradas.",
            progreso
        );
    }

    return partidasPGN.slice(0, MAX_PARTIDAS).join("\n\n");
}

function esperar(tiempo = 20) {
    return new Promise(resolve => setTimeout(resolve, tiempo));
}

function separarPGN(texto) {
    texto = texto.replace(/\r\n/g, "\n");

    return texto
        .split(/\n(?=\[Event\s)/g)
        .map(partida => partida.trim())
        .filter(Boolean);
}

function obtenerHeader(pgn, nombre) {
    const regex = new RegExp(
        "^\\[" + nombre + "\\s+\"([^\"]*)\"\\]",
        "mi"
    );

    const encontrado = pgn.match(regex);

    return encontrado ? encontrado[1] : "";
}

function construirAnalisis(partidas, usuario) {
    let victorias = 0;
    let tablas = 0;
    let derrotas = 0;

    const aperturas = {};
    const variantes = {};

    for (const partida of partidas) {
        const white = obtenerHeader(partida, "White");
        const black = obtenerHeader(partida, "Black");
        const resultadoPartida = obtenerHeader(partida, "Result");

        let resultadoJugador = "desconocido";

        if (white.toLowerCase() === usuario.toLowerCase()) {
            if (resultadoPartida === "1-0") {
                resultadoJugador = "victoria";
            } else if (resultadoPartida === "0-1") {
                resultadoJugador = "derrota";
            } else if (resultadoPartida === "1/2-1/2") {
                resultadoJugador = "tablas";
            }
        } else if (black.toLowerCase() === usuario.toLowerCase()) {
            if (resultadoPartida === "0-1") {
                resultadoJugador = "victoria";
            } else if (resultadoPartida === "1-0") {
                resultadoJugador = "derrota";
            } else if (resultadoPartida === "1/2-1/2") {
                resultadoJugador = "tablas";
            }
        } else {
            continue;
        }

        if (resultadoJugador === "victoria") victorias++;
        if (resultadoJugador === "derrota") derrotas++;
        if (resultadoJugador === "tablas") tablas++;

        const color = white.toLowerCase() === usuario.toLowerCase()
            ? "blancas"
            : "negras";

        const rival = color === "blancas" ? black : white;

        const apertura = obtenerApertura(partida);
        const linea = obtenerLinea(partida);

        const juego = crearDatosPartida(
            partida,
            rival,
            resultadoJugador,
            color,
            apertura,
            linea
        );

        if (!aperturas[apertura]) {
            aperturas[apertura] = {
                nombre: apertura,
                partidas: 0,
                victorias: 0,
                tablas: 0,
                derrotas: 0,
                juegos: []
            };
        }

        agregarResultado(aperturas[apertura], resultadoJugador);
        aperturas[apertura].juegos.push(juego);

        if (!variantes[linea]) {
            variantes[linea] = {
                linea: linea,
                partidas: 0,
                victorias: 0,
                tablas: 0,
                derrotas: 0,
                juegos: []
            };
        }

        agregarResultado(variantes[linea], resultadoJugador);
        variantes[linea].juegos.push(juego);
    }

    return {
        usuario: usuario,
        total: victorias + tablas + derrotas,
        victorias: victorias,
        tablas: tablas,
        derrotas: derrotas,
        porcentaje: calcularPorcentaje({
            partidas: victorias + tablas + derrotas,
            victorias: victorias,
            tablas: tablas
        }),
        aperturas: Object.values(aperturas).sort((a, b) => b.partidas - a.partidas),
        variantes: Object.values(variantes).sort((a, b) => b.partidas - a.partidas)
    };
}

function agregarResultado(datos, resultadoJugador) {
    datos.partidas++;

    if (resultadoJugador === "victoria") datos.victorias++;
    if (resultadoJugador === "tablas") datos.tablas++;
    if (resultadoJugador === "derrota") datos.derrotas++;
}

function crearDatosPartida(pgn, rival, resultadoJugador, color, apertura, linea) {
    const fecha = obtenerHeader(pgn, "Date");
    const site = obtenerHeader(pgn, "Site");

    return {
        rival: rival,
        resultadoJugador: resultadoJugador,
        color: color,
        apertura: apertura,
        linea: linea,
        fecha: fecha,
        site: site,
        pgn: pgn
    };
}

function obtenerApertura(pgn) {
    const eco = obtenerHeader(pgn, "ECO");
    const nombre = obtenerHeader(pgn, "ECOUrl");
    const apertura = obtenerHeader(pgn, "Opening");

    if (apertura) return apertura;
    if (nombre) {
        try {
            const partes = nombre.split("/");
            return decodeURIComponent(partes[partes.length - 1].replaceAll("_", " "));
        } catch (e) {
            return nombre;
        }
    }

    if (eco) return "Apertura ECO " + eco;

    return "Apertura no identificada";
}

function obtenerLinea(pgn) {
    const movimientos = pgn
        .replace(/\[[^\]]*\]/g, " ")
        .replace(/\{[^}]*\}/g, " ")
        .replace(/\([^)]*\)/g, " ")
        .replace(/\$\d+/g, " ")
        .replace(/\d+\.(\.\.)?/g, " ")
        .replace(/1-0|0-1|1\/2-1\/2|\*/g, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean);

    return movimientos.slice(0, 12).join(" ") || "Línea no disponible";
}

function round(numero) {
    return Math.round(numero * 10) / 10;
}

function mostrarResultados(datos, jugador) {
    document.getElementById("nombreJugador").textContent =
        jugador.username || datos.usuario;

    document.getElementById("datosJugador").innerHTML = `
        <span>Chess.com</span>
        ${jugador.title ? `<span class="player-title">${escapeHTML(jugador.title)}</span>` : ""}
        ${jugador.url ? `<a href="${escapeHTML(jugador.url)}" target="_blank" rel="noopener noreferrer">Ver perfil ↗</a>` : ""}
    `;

    document.getElementById("ratingJugador").innerHTML =
        mostrarRating(jugador);

    document.getElementById("total").textContent = datos.total;
    document.getElementById("victorias").textContent = datos.victorias;
    document.getElementById("tablas").textContent = datos.tablas;
    document.getElementById("derrotas").textContent = datos.derrotas;
    document.getElementById("porcentaje").textContent = datos.porcentaje + "%";

    mostrarCalidad(datos);
    mostrarAperturas(datos.aperturas);
    mostrarVariantes(datos.variantes);

    resultado.style.display = "block";
}

function mostrarRating(jugador) {
    const perfs = jugador.perfs || {};

    const rating = (tipo) => perfs[tipo]?.rating
        ? perfs[tipo].rating
        : "—";

    return `
        <div class="rating-item">
            <span>Blitz</span>
            <strong>${rating("blitz")}</strong>
        </div>
        <div class="rating-item">
            <span>Rapid</span>
            <strong>${rating("rapid")}</strong>
        </div>
        <div class="rating-item">
            <span>Bullet</span>
            <strong>${rating("bullet")}</strong>
        </div>
        <div class="rating-item">
            <span>Diario</span>
            <strong>${rating("classical")}</strong>
        </div>
    `;
}

function mostrarCalidad(datos) {
    const contenedor = document.getElementById("calidadDatos");

    if (!contenedor) return;

    contenedor.innerHTML = `
        <div class="quality-item">
            <span>Partidas revisadas</span>
            <strong>${datos.total}</strong>
        </div>
        <div class="quality-item">
            <span>Fuente</span>
            <strong>Chess.com API</strong>
        </div>
        <div class="quality-item">
            <span>Límite de consulta</span>
            <strong>Hasta ${MAX_PARTIDAS}</strong>
        </div>
    `;
}

function mostrarAperturas(aperturas) {
    const contenedor = document.getElementById("aperturas");

    if (!contenedor) return;

    contenedor.innerHTML = "";

    if (!aperturas.length) {
        contenedor.textContent = "No hay aperturas disponibles.";
        return;
    }

    const fragment = document.createDocumentFragment();

    aperturas.forEach(apertura => {
        const elemento = document.createElement("div");
        elemento.className = "opening";

        const titulo = document.createElement("div");
        titulo.className = "opening-title";
        titulo.textContent = apertura.nombre;

        const barra = document.createElement("div");
        barra.className = "opening-bar";

        const porcentaje = document.createElement("div");
        porcentaje.className = "opening-bar-fill";
        porcentaje.style.width = calcularPorcentaje(apertura) + "%";

        barra.appendChild(porcentaje);

        const info = document.createElement("div");
        info.className = "opening-info";
        info.textContent =
            `${apertura.partidas} partidas · ${apertura.victorias} victorias · ${apertura.tablas} tablas · ${apertura.derrotas} derrotas`;

        const contenido = document.createElement("div");
        contenido.className = "opening-content";
        contenido.style.display = "none";

        let partidasCreadas = false;

        const botonPartidas = document.createElement("button");
        botonPartidas.textContent = "Mostrar partidas";
        botonPartidas.className = "show-games";

        contenido.appendChild(botonPartidas);

        const lista = document.createElement("div");
        lista.className = "opening-games";
        lista.style.display = "none";

        contenido.appendChild(lista);

        botonPartidas.addEventListener("click", () => {
            if (!partidasCreadas) {
                const fragmentGames = document.createDocumentFragment();

                apertura.juegos.forEach(juego => {
                    fragmentGames.appendChild(crearPartida(juego));
                });

                lista.appendChild(fragmentGames);
                partidasCreadas = true;
            }

            const abierta = lista.style.display !== "none";

            lista.style.display = abierta ? "none" : "block";
            botonPartidas.textContent = abierta
                ? "Mostrar partidas"
                : "Ocultar partidas";
        });

        titulo.addEventListener("click", () => {
            const abierta = contenido.style.display !== "none";

            contenido.style.display = abierta ? "none" : "block";
            elemento.classList.toggle("open", !abierta);
        });

        elemento.appendChild(titulo);
        elemento.appendChild(barra);
        elemento.appendChild(info);
        elemento.appendChild(contenido);

        fragment.appendChild(elemento);
    });

    contenedor.appendChild(fragment);
}

function mostrarVariantes(variantes) {
    const contenedor = document.getElementById("variantes");

    if (!contenedor) return;

    contenedor.innerHTML = "";

    if (!variantes.length) {
        contenedor.textContent = "No hay variantes disponibles.";
        return;
    }

    const fragment = document.createDocumentFragment();

    variantes.slice(0, 30).forEach(variante => {
        fragment.appendChild(crearVariante(variante));
    });

    contenedor.appendChild(fragment);
}

function crearVariante(variante) {
    const elemento = document.createElement("div");
    elemento.className = "variant";

    const cabecera = document.createElement("div");
    cabecera.className = "variant-top";

    cabecera.innerHTML = `
        <strong>▸ Variante</strong>
        <strong>${calcularPorcentaje(variante)}%</strong>
    `;

    const movimientos = document.createElement("div");
    movimientos.className = "moves";
    movimientos.textContent = variante.linea;

    const datos = document.createElement("div");
    datos.className = "variant-data";

    datos.innerHTML = `
        ${variante.partidas} partidas
        ·
        ${variante.victorias} victorias
        ·
        ${variante.tablas} tablas
        ·
        ${variante.derrotas} derrotas
    `;

    const contenido = document.createElement("div");
    contenido.style.display = "none";
    contenido.className = "variant-games";

    let creadas = false;

    cabecera.addEventListener("click", () => {
        const abierta = contenido.style.display !== "none";

        if (!creadas && !abierta) {
            const fragment = document.createDocumentFragment();

            variante.juegos.forEach(juego => {
                fragment.appendChild(crearPartida(juego));
            });

            contenido.appendChild(fragment);
            creadas = true;
        }

        contenido.style.display = abierta ? "none" : "block";

        const strong = cabecera.querySelector("strong");

        strong.textContent = abierta
            ? "▸ Variante"
            : "▾ Variante";
    });

    elemento.appendChild(cabecera);
    elemento.appendChild(movimientos);
    elemento.appendChild(datos);
    elemento.appendChild(contenido);

    return elemento;
}

function crearPartida(partida) {
    const elemento = document.createElement("div");
    elemento.className = "game";

    let resultadoTexto = "Desconocido";

    if (partida.resultadoJugador === "victoria") {
        resultadoTexto = "🟢 Victoria";
    } else if (partida.resultadoJugador === "derrota") {
        resultadoTexto = "🔴 Derrota";
    } else if (partida.resultadoJugador === "tablas") {
        resultadoTexto = "🟡 Tablas";
    }

    let enlace = "";

    if (
        partida.site &&
        (
            partida.site.startsWith("https://www.chess.com/") ||
            partida.site.startsWith("https://chess.com/")
        )
    ) {
        enlace = `
            <a
                href="${escapeHTML(partida.site)}"
                target="_blank"
                rel="noopener noreferrer"
            >
                Ver partida en Chess.com →
            </a>
        `;
    }

    elemento.innerHTML = `
        <strong>
            ${escapeHTML(partida.rival || "Rival desconocido")}
        </strong>
        <div class="game-data">
            ${resultadoTexto}
            ·
            ${escapeHTML(partida.fecha || "Fecha desconocida")}
        </div>
        ${enlace}
    `;

    return elemento;
}

function calcularPorcentaje(datos) {
    if (!datos.partidas) {
        return 0;
    }

    return round(
        (
            datos.victorias +
            datos.tablas * 0.5
        ) /
        datos.partidas *
        100
    );
}

function escapeHTML(texto) {
    return String(texto || "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

usuarioInput.addEventListener("keydown", function(event) {
    if (event.key === "Enter") {
        analizar();
    }
});
