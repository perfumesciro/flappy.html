
const MAX_PARTIDAS = 500;
const plataformaActual = "chesscom";

/* ELEMENTOS */

const usuarioInput = document.getElementById("usuario");
const botonAnalizar = document.getElementById("botonAnalizar");

const loading = document.getElementById("loading");
const loadingTitulo = document.getElementById("loadingTitulo");
const loadingTexto = document.getElementById("loadingTexto");
const loadingProgreso = document.getElementById("loadingProgreso");

const error = document.getElementById("error");
const resultado = document.getElementById("resultado");

/* CARGA */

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

/* ANALIZAR */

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

/* PERFIL CHESS.COM */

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
        const respuestaStats = await fetch(url + "/stats");

        if (respuestaStats.ok) {
            stats = await respuestaStats.json();
        }
    } catch (e) {
        console.warn("No se pudieron cargar las estadísticas de rating.", e);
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

/* DESCARGAR PARTIDAS */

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

/* ESPERA */

function esperar(tiempo = 20) {
    return new Promise(resolve => setTimeout(resolve, tiempo));
}

/* SEPARAR PGN */

function separarPGN(texto) {
    texto = texto.replace(/\r\n/g, "\n");

    return texto
        .split(/\n(?=\[Event\s)/g)
        .map(partida => partida.trim())
        .filter(Boolean);
}

/* LEER ENCABEZADOS PGN */

function obtenerHeader(pgn, nombre) {
    const regex = new RegExp(
        "^\\[" + nombre + "\\s+\"([^\"]*)\"\\]",
        "mi"
    );

    const encontrado = pgn.match(regex);

    return encontrado ? encontrado[1] : "";
}

/* CONSTRUIR ANÁLISIS */

function construirAnalisis(partidas, usuario) {
    let victorias = 0;
    let tablas = 0;
    let derrotas = 0;

    const aperturas = {};
    const variantes = {};

    for (const partida of partidas) {
        const white = obtenerHeader(partida, "White");
        const black = obtenerHeader(partida, "Black");
        const resultado = obtenerHeader(partida, "Result");

        let resultadoJugador = "desconocido";

        if (white.toLowerCase() === usuario.toLowerCase()) {
            if (resultado === "1-0") resultadoJugador = "victoria";
            else if (resultado === "0-1") resultadoJugador = "derrota";
            else if (resultado === "1/2-1/2") resultadoJugador = "tablas";
        } else if (black.toLowerCase() === usuario.toLowerCase()) {
            if (resultado === "0-1") resultadoJugador = "victoria";
            else if (resultado === "1-0") resultadoJugador = "derrota";
            else if (resultado === "1/2-1/2") resultadoJugador = "tablas";
        }

        if (resultadoJugador === "victoria") victorias++;
        else if (resultadoJugador === "tablas") tablas++;
        else if (resultadoJugador === "derrota") derrotas++;

        const apertura = obtenerApertura(partida);

        if (!aperturas[apertura]) {
            aperturas[apertura] = {
                nombre: apertura,
                partidas: 0,
                victorias: 0,
                tablas: 0,
                derrotas: 0,
                juegos: [],
                variantes: {}
            };
        }

        const datosApertura = aperturas[apertura];

        agregarResultado(datosApertura, resultadoJugador);

        const datosPartida = crearDatosPartida(
            partida,
            usuario,
            resultadoJugador
        );

        datosApertura.juegos.push(datosPartida);

        const linea = obtenerLinea(partida);

        if (linea) {
            const clave = apertura + "|||" + linea;

            if (!variantes[clave]) {
                variantes[clave] = {
                    apertura: apertura,
                    linea: linea,
                    partidas: 0,
                    victorias: 0,
                    tablas: 0,
                    derrotas: 0,
                    juegos: []
                };
            }

            const variante = variantes[clave];

            agregarResultado(variante, resultadoJugador);
            variante.juegos.push(datosPartida);

            if (!datosApertura.variantes[linea]) {
                datosApertura.variantes[linea] = variante;
            }
        }
    }

    const total = victorias + tablas + derrotas;

    const score = total > 0
        ? round(((victorias + tablas * 0.5) / total) * 100)
        : 0;

    return {
        usuario,
        total,
        victorias,
        tablas,
        derrotas,
        score,
        aperturas: Object.values(aperturas).sort(
            (a, b) => b.partidas - a.partidas
        ),
        variantes: Object.values(variantes),
        partidas
    };
}

/* AGREGAR RESULTADO */

function agregarResultado(objeto, resultado) {
    if (
        resultado !== "victoria" &&
        resultado !== "tablas" &&
        resultado !== "derrota"
    ) {
        return;
    }

    objeto.partidas++;

    if (resultado === "victoria") objeto.victorias++;
    else if (resultado === "tablas") objeto.tablas++;
    else if (resultado === "derrota") objeto.derrotas++;
}

/* DATOS DE PARTIDA */

function crearDatosPartida(pgn, usuario, resultadoJugador) {
    const white = obtenerHeader(pgn, "White");
    const black = obtenerHeader(pgn, "Black");
    const fecha = obtenerHeader(pgn, "Date");
    const resultado = obtenerHeader(pgn, "Result");
    const site = obtenerHeader(pgn, "Site");

    let rival = "Desconocido";

    if (white.toLowerCase() === usuario.toLowerCase()) {
        rival = black;
    } else {
        rival = white;
    }

    return {
        rival,
        white,
        black,
        fecha,
        resultado,
        resultadoJugador,
        site
    };
}

/* APERTURA */

function obtenerApertura(pgn) {
    const opening = obtenerHeader(pgn, "Opening");

    if (opening) return opening;

    const eco = obtenerHeader(pgn, "ECO");

    if (eco) return "ECO " + eco;

    return "Apertura desconocida";
}

/* LÍNEA INICIAL */

function obtenerLinea(pgn) {
    const separacion = pgn.search(/\n\s*\n/);

    if (separacion === -1) return "";

    let movimientos = pgn.substring(separacion);

    movimientos = movimientos.replace(/\{[^}]*\}/g, "");
    movimientos = movimientos.replace(/\([^()]*\)/g, "");
    movimientos = movimientos.replace(/\d+\.(\.\.)?/g, "");

    movimientos = movimientos.replace(
        /\s*(1-0|0-1|1\/2-1\/2|\*)\s*$/,
        ""
    );

    const tokens = movimientos.split(/\s+/).filter(Boolean);

    return tokens.slice(0, 12).join(" ");
}

/* REDONDEAR */

function round(numero) {
    return Math.round(numero * 10) / 10;
}

/* MOSTRAR RESULTADOS */

function mostrarResultados(data, jugador) {
    resultado.style.display = "block";

    document.getElementById("nombreJugador").textContent =
        jugador.username;

    document.getElementById("datosJugador").textContent =
        jugador.title
            ? jugador.title + " · Chess.com: " + jugador.username
            : "Chess.com: " + jugador.username;

    const rating = obtenerRating(jugador);

    document.getElementById("ratingJugador").textContent =
        rating ? "Rating: " + rating : "Rating no disponible";

    document.getElementById("total").textContent = data.total;
    document.getElementById("victorias").textContent = data.victorias;
    document.getElementById("tablas").textContent = data.tablas;
    document.getElementById("derrotas").textContent = data.derrotas;
    document.getElementById("porcentaje").textContent = data.score + "%";

    mostrarCalidad(data);
    mostrarAperturas(data.aperturas);

    resultado.scrollIntoView({
        behavior: "smooth",
        block: "start"
    });
}

/* RATING */

function obtenerRating(jugador) {
    const ratings = [
        jugador.perfs?.blitz?.rating,
        jugador.perfs?.rapid?.rating,
        jugador.perfs?.classical?.rating,
        jugador.perfs?.bullet?.rating
    ];

    for (const rating of ratings) {
        if (rating) return rating;
    }

    return null;
}

/* CALIDAD DE DATOS */

function mostrarCalidad(data) {
    const contenedor = document.getElementById("calidadDatos");

    if (data.total < 5) {
        contenedor.textContent =
            "🔴 Hay muy pocas partidas (" + data.total +
            "). No conviene sacar conclusiones fuertes todavía.";
    } else if (data.total < 15) {
        contenedor.textContent =
            "🟡 Se encontraron " + data.total +
            " partidas. La muestra todavía es pequeña.";
    } else {
        contenedor.textContent =
            "🟢 Se analizaron " + data.total +
            " partidas públicas de Chess.com. Las estadísticas se calculan a partir de esos PGN reales.";
    }
}

/* MOSTRAR APERTURAS */

function mostrarAperturas(aperturas) {
    const contenedor = document.getElementById("aperturas");

    contenedor.innerHTML = "";

    if (!aperturas.length) {
        contenedor.innerHTML =
            "<p class='info'>No hay datos de aperturas.</p>";
        return;
    }

    const fragment = document.createDocumentFragment();

    aperturas.forEach(apertura => {
        const elemento = document.createElement("div");
        elemento.className = "opening";

        const porcentaje = calcularPorcentaje(apertura);

        const titulo = document.createElement("div");
        titulo.className = "opening-title";

        titulo.innerHTML = `
            <strong>${escapeHTML(apertura.nombre)}</strong>
            <strong>${porcentaje}%</strong>
        `;

        const info = document.createElement("div");
        info.className = "opening-data";

        info.innerHTML = `
            ${apertura.partidas} partidas
            · ${apertura.victorias} victorias
            · ${apertura.tablas} tablas
            · ${apertura.derrotas} derrotas
        `;

        const barra = document.createElement("div");
        barra.className = "bar";

        barra.innerHTML = `
            <div style="width:${Math.min(porcentaje, 100)}%"></div>
        `;

        const contenido = document.createElement("div");
        contenido.className = "opening-content";
        contenido.style.display = "none";

        const variantes = Object.values(apertura.variantes);

        if (variantes.length) {
            variantes
                .sort((a, b) => b.partidas - a.partidas)
                .forEach(variante => {
                    contenido.appendChild(crearVariante(variante));
                });
        }

        if (apertura.juegos.length) {
            const tituloPartidas = document.createElement("div");
            tituloPartidas.className = "variant-data";
            tituloPartidas.style.marginTop = "18px";
            tituloPartidas.innerHTML =
                "<strong>♟ Partidas de esta apertura</strong>";

            contenido.appendChild(tituloPartidas);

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
                    const fragmentGames =
                        document.createDocumentFragment();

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
        }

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

/* CREAR VARIANTE */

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
        · ${variante.victorias} victorias
        · ${variante.tablas} tablas
        · ${variante.derrotas} derrotas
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

/* CREAR PARTIDA */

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
        <strong>${escapeHTML(partida.rival || "Rival desconocido")}</strong>

        <div class="game-data">
            ${resultadoTexto}
            · ${escapeHTML(partida.fecha || "Fecha desconocida")}
        </div>

        ${enlace}
    `;

    return elemento;
}

/* PORCENTAJE */

function calcularPorcentaje(datos) {
    if (!datos.partidas) return 0;

    return round(
        (
            datos.victorias +
            datos.tablas * 0.5
        ) / datos.partidas * 100
    );
}

/* SEGURIDAD HTML */

function escapeHTML(texto) {
    return String(texto || "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

/* BUSCAR CON ENTER */

usuarioInput.addEventListener("keydown", function(event) {
    if (event.key === "Enter") {
        analizar();
    }
});
